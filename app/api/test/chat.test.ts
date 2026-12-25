/* Chat of a room and a tribe, against a real PostgreSQL. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { chatRoutes, deleteOldChat } from "../src/modules/chat.ts";
import { at, PHOTOS_DELETED } from "../../shared/conference.ts";
import type { ChatBrief, ChatPage } from "../../shared/chat.ts";


const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `chattest_site_${tag}`, "public", 2), db: Db = createDb(url, `chattest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20");
const call = async (method: string, path: string, who = "", body?: unknown, now = T) => {
  const r = await fetch(`${base}/api/app${path}`, { method, headers: { "X-Demo-Now": String(now), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(who ? { Cookie: people[who].cookie } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, body: await r.json() as any };  
};
const people: Record<string, { id: string; cookie: string }> = {};
const person = async (name: string, kind = "delegate", half: string | null = null, duties: string[] = []) => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, half, duties, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,'Danang',$3,$4,$5,'ACTIVE',$6,$7) RETURNING id",
    [name, `${name}@x.test`, kind, half, duties, `p-${name}`, `h-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const say = async (who: string, group: string, text: unknown = "Hello", id: string = crypto.randomUUID(), now = T) => ({ id, ...await call("PUT", `/chats/${group}/${id}`, who, { text }, now) });
const read = async (who: string, group: string, q = ""): Promise<ChatPage> => (await call("GET", `/chats/${group}${q}`, who)).body;
const texts = async (who: string, group: string) => (await read(who, group)).messages.map((m) => m.text);
const brief = async (who: string, group: string): Promise<ChatBrief> => (await call("GET", "/bootstrap", who)).body.chats.find((c: ChatBrief) => c.group === group);

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  await person("ann"); await person("one", "delegate", "half1"); await person("two", "delegate", "half2"); await person("night", "night"); await person("out"); await person("care", "oc", null, ["care"]); await person("desk", "oc", null, ["people", "messages"]);
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('room-1','room','Room 1'),('tribe-a','tribe','Tribe A'),('bus-1','bus_out','Bus 1'),('room-2','room','Room 2')");
  for (const [g, names] of [["room-1", ["ann", "one", "two", "night"]], ["tribe-a", ["ann", "one", "two"]], ["bus-1", ["ann"]], ["room-2", ["ann"]]] as const)
    for (const n of names) await db.query("INSERT INTO group_members (group_id, participant_id, leader) VALUES ($1,$2,$3)", [g, people[n].id, n === "ann"]);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("only members of a room or tribe read and write", async () => {
  const m = await say("ann", "tribe-a", "Welcome");
  assert.equal(m.status, 200);
  for (const [who, group, status] of [["out", "tribe-a", 404], ["care", "tribe-a", 404], ["ann", "bus-1", 404], ["ann", "nothing", 404], ["", "tribe-a", 401]] as const) {
    assert.equal((await call("GET", `/chats/${group}`, who)).status, status, `${who} ${group}`);
    assert.equal((await say(who, group)).status, status);
    assert.equal((await call("DELETE", `/chats/${group}/${m.id}`, who)).status, status);
    assert.equal((await call("POST", `/chats/${group}/${m.id}/report`, who)).status, status);
  }
  const page = await read("one", "tribe-a"), got = page.messages[0];
  assert.deepEqual([got.text, got.name, got.leader, got.mine, page.more, page.muted], ["Welcome", "ann", true, false, false, false]);
  assert.ok(!JSON.stringify(page).includes(people.ann.id), "no ids of people");
  assert.equal((await call("DELETE", `/chats/room-2/${m.id}`, "ann")).status, 200);
  assert.deepEqual(await texts("one", "tribe-a"), ["Welcome"], "the group in the address counts");
});

test("people who use the room one after the other do not meet in its chat", async () => {
  await say("ann", "room-1", "from ann"); await say("one", "room-1", "from one"); await say("two", "room-1", "from two"); const n = await say("night", "room-1", "from night");
  assert.deepEqual(await texts("ann", "room-1"), ["from ann", "from one", "from two"]);
  assert.deepEqual(await texts("one", "room-1"), ["from ann", "from one"]);
  assert.deepEqual(await texts("two", "room-1"), ["from ann", "from two"]);
  assert.deepEqual(await texts("night", "room-1"), ["from night"]);
  assert.equal((await brief("one", "room-1")).last!.name, "one");
  assert.equal((await brief("one", "room-1")).unread, 1);
  assert.equal((await call("POST", `/chats/room-1/${n.id}/report`, "one")).status, 404);
  assert.deepEqual((await read("one", "room-1", "?after=0")).messages.map((m) => m.text), ["from ann", "from one"]);
});

test("sending twice writes once, and an id belongs to one person and one chat", async () => {
  const a = await say("ann", "room-2", "Once");
  assert.equal((await say("ann", "room-2", "Once", a.id)).status, 200);
  assert.deepEqual(await texts("ann", "room-2"), ["Once"]);
  assert.equal((await say("ann", "tribe-a", "Once", a.id)).status, 400);
  assert.equal((await say("one", "tribe-a", "Once", a.id)).status, 400);
  for (const bad of ["", "   ", "x".repeat(501), 5, null]) assert.equal((await say("ann", "room-2", bad)).status, 400);
});

test("a phone asks only for what changed, deletions included", async () => {
  const x = await say("ann", "tribe-a", "Secret"), start = await read("one", "tribe-a");
  assert.deepEqual((await read("one", "tribe-a", `?after=${start.rev}`)).messages, []);
  await say("two", "tribe-a", "Next");
  assert.equal((await call("DELETE", `/chats/tribe-a/${x.id}`, "one")).status, 403);
  assert.equal((await call("DELETE", `/chats/tribe-a/${x.id}`, "ann")).status, 200);
  const next = await read("one", "tribe-a", `?after=${start.rev}`);
  assert.deepEqual(next.messages.map((m) => m.text), ["Next", null]);
  assert.equal((await say("ann", "tribe-a", "Secret", x.id)).status, 200, "a late copy is accepted");
  assert.equal((await read("one", "tribe-a")).messages.find((m) => m.id === x.id)!.text, null, "and stays deleted");
  assert.equal((await db.query("SELECT body FROM chat_messages WHERE id=$1", [x.id])).rows[0].body, "");
  for (const q of ["?after=x", "?after=-1", "?before=1.5", "?after=1&before=2"]) assert.equal((await call("GET", `/chats/tribe-a${q}`, "one")).status, 400, q);
});

test("older pages and long gaps lose nothing", async () => {
  await db.query("INSERT INTO chat_messages (id, group_id, participant_id, n, rev, body, at) SELECT gen_random_uuid(),'room-2',$1,v,v,'m' || i,$2 FROM (SELECT i, nextval('chat_rev') v FROM generate_series(1,230) i) s", [people.ann.id, new Date(T)]);
  let page = await read("ann", "room-2"), all = page.messages;
  assert.equal(page.messages.length, 50); assert.equal(page.messages.at(-1)!.text, "m230");
  while (page.more) { page = await read("ann", "room-2", `?before=${all[0].n}`); all = [...page.messages, ...all]; }
  assert.equal(all.length, 231); assert.equal(new Set(all.map((m) => m.id)).size, 231);
  let rev = 0, seen = 0, more = true;
  while (more) { const p: ChatPage = await read("ann", "room-2", `?after=${rev}`); seen += p.messages.length; ({ rev, more } = p); }
  assert.equal(seen, 231);
});

test("unread counts what others wrote since the chat was open", async () => {
  await call("POST", "/chats/tribe-a/seen", "one", { n: 9e15 });
  assert.equal((await brief("one", "tribe-a")).unread, 0);
  await say("two", "tribe-a", "New"); await say("one", "tribe-a", "Mine"); const d = await say("two", "tribe-a", "Gone"); await call("DELETE", `/chats/tribe-a/${d.id}`, "two");
  const b = await brief("one", "tribe-a");
  assert.deepEqual([b.unread, b.last!.text, b.last!.mine], [1, "Mine", true]);
  await call("POST", "/chats/tribe-a/seen", "one", { n: 1 });
  assert.equal((await brief("one", "tribe-a")).unread, 1, "reading never goes back");
  assert.deepEqual((await call("GET", "/bootstrap", "ann")).body.chats.map((c: ChatBrief) => c.group), ["room-1", "room-2", "tribe-a"]);
});

test("one notice until the chat is opened, none when muted, looking or at night in a tribe", async () => {
  const sent: { audience: string[]; title: string; body: string }[] = [], push = { send: (n: any) => sent.push(n) } as any;  
  await db.query("TRUNCATE chat_seen");
  let who = "ann";
  const routes = chatRoutes(db, { participant: async () => people[who].id } as any, push);  
  const run = async (as: string, method: string, path: string, params: string[], body: object, now = T) => { who = as; await routes.find((r: any) => r.method === method && r.pattern === `/api/app${path}`)!.run({ params, body, now, query: new URLSearchParams() } as any); };  
  const write = (as: string, group: string, now = T) => run(as, "PUT", "/chats/:group/:id", [group, crypto.randomUUID()], { text: "Hi" }, now), told = () => sent.splice(0).flatMap((s) => s.audience).sort(), ids = (...n: string[]) => n.map((x) => `person:${people[x].id}`).sort();
  await write("ann", "tribe-a"); assert.deepEqual(told(), ids("one", "two"));
  await write("ann", "tribe-a", T + 1000); assert.deepEqual(told(), [], "no second notice");
  await run("one", "POST", "/chats/:group/seen", ["tribe-a"], { n: 1 }); await run("two", "PUT", "/chats/:group/muted", ["tribe-a"], { muted: true });
  await write("ann", "tribe-a", T + 2000); assert.deepEqual(told(), ids("one"));
  await write("ann", "tribe-a", T + 4 * 3600_000); assert.deepEqual(told(), ids("one"), "again after three hours, never for the muted");
  await run("one", "POST", "/chats/:group/seen", ["tribe-a"], { n: 1 }); await run("one", "GET", "/chats/:group", ["tribe-a"], {}, T + 5000);
  await write("ann", "tribe-a", T + 6000); assert.deepEqual(told(), [], "the chat is on the screen");
  await write("ann", "tribe-a", at("2027-01-28", "23:00")); assert.deepEqual(told(), [], "a tribe is quiet at night");
  await write("one", "room-1", at("2027-01-28", "23:00")); assert.deepEqual(told(), ids("ann"), "a room is not, and only people who meet");
});

test("the OC reads and removes only a message that a member showed", async () => {
  const m = await say("two", "tribe-a", "Not nice"), other = await say("two", "tribe-a", "Private");
  assert.equal((await call("POST", `/chats/tribe-a/${m.id}/report`, "two")).status, 404, "not my own");
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", `/chats/tribe-a/${m.id}/report`, "one")).status, 200);
  const list = (await call("GET", "/oc/help", "care")).body.requests.filter((h: { chat: unknown }) => h.chat);
  assert.equal(list.length, 1); assert.deepEqual(list[0].chat, { id: m.id, there: true }); assert.match(list[0].body, /Not nice/); assert.equal(list[0].team, "Safety");
  assert.ok(!JSON.stringify(list).includes("Private"));
  assert.equal((await call("DELETE", `/oc/help/${list[0].id}/chat-message`, "desk")).status, 403);
  assert.equal((await call("DELETE", `/oc/help/${other.id}/chat-message`, "care")).status, 404);
  assert.equal((await call("DELETE", `/oc/help/${list[0].id}/chat-message`, "care")).status, 200);
  const after = (await read("one", "tribe-a")).messages;
  assert.equal(after.find((x) => x.id === m.id)!.text, null); assert.equal(after.find((x) => x.id === other.id)!.text, "Private");
  assert.equal((await db.query("SELECT count(*) AS n FROM audit WHERE action='chat_remove'")).rows[0].n, 1);
});

test("too many messages in a minute wait, and the date ends the chat", async () => {
  let last = 200;
  for (let i = 0; i < 40 && last === 200; i++) last = (await say("two", "tribe-a", `n${i}`)).status;
  assert.equal(last, 429);
  await deleteOldChat(db, PHOTOS_DELETED - 1); assert.notEqual((await db.query("SELECT count(*) AS n FROM chat_messages")).rows[0].n, 0);
  await deleteOldChat(db, PHOTOS_DELETED); assert.equal((await db.query("SELECT count(*) AS n FROM chat_messages")).rows[0].n, 0);
});
