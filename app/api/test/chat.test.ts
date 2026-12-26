/* Chat of a room and a tribe, against a real PostgreSQL. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { createServer, frame, route } from "../src/platform/http.ts";
import { createStreams } from "../src/platform/streams.ts";
import { chatRoutes, deleteOldChat } from "../src/modules/chat.ts";
import { at, dateLabel, dayOf, PHOTOS_DELETED, timeOf } from "../../shared/conference.ts";
import { packMsg, unpackEvent, type ChatBatchEvent, type ChatBrief, type ChatEvent, type ChatMessage, type ChatPage, type ChatStreamEvent, type ParsedChatEvent } from "../../shared/chat.ts";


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
  const run = async (as: string, method: string, path: string, params: string[], body: object, now = T) => { who = as; const res = await routes.find((r: any) => r.method === method && r.pattern === `/api/app${path}`)!.run({ params, body, now, query: new URLSearchParams() } as any) as { after?: () => Promise<unknown> }; await res.after?.(); };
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
  assert.equal(list.length, 1); assert.deepEqual(list[0].chat, { id: m.id, there: true }); assert.match(list[0].body, /Not nice/); assert.equal(list[0].team, "safety");
  assert.ok(!JSON.stringify(list).includes("Private"));
  assert.equal((await call("DELETE", `/oc/help/${list[0].id}/chat-message`, "desk")).status, 403);
  assert.equal((await call("DELETE", `/oc/help/${other.id}/chat-message`, "care")).status, 404);
  assert.equal((await call("DELETE", `/oc/help/${list[0].id}/chat-message`, "care")).status, 200);
  const after = (await read("one", "tribe-a")).messages;
  assert.equal(after.find((x) => x.id === m.id)!.text, null); assert.equal(after.find((x) => x.id === other.id)!.text, "Private");
  assert.equal((await db.query("SELECT count(*) AS n FROM audit WHERE action='chat_remove'")).rows[0].n, 1);
});

/* The open line of one phone (v1 by default, or v2 with query e.g. "?v=2&at=tribe-a"). */
async function line(who: string, query = "") {
  const stop = new AbortController(), r = await fetch(`${base}/api/app/stream${query}`, { headers: who ? { Cookie: people[who].cookie } : {}, signal: stop.signal });
  const got: ChatEvent[] = [], parsed: ParsedChatEvent[] = [], raw: ChatStreamEvent[] = [];
  let ready = () => {}, id = "";
  const isReady = new Promise<void>((ok) => { ready = ok; }), ended = (async () => {
    let text = "";
    try {
      for await (const part of r.body!.pipeThrough(new TextDecoderStream())) {
        text += part;
        for (let cut = text.indexOf("\n\n"); cut >= 0; cut = text.indexOf("\n\n")) {
          const one = text.slice(0, cut), event = /^event: (.*)$/m.exec(one)?.[1]; text = text.slice(cut + 2);
          if (event === "ready") { id = JSON.parse(/^data: (.*)$/m.exec(one)![1]).line; ready(); }
          if (event === "chat") {
            const ev = JSON.parse(/^data: (.*)$/m.exec(one)![1]) as ChatStreamEvent;
            raw.push(ev);
            if ("message" in ev) got.push(ev);
            parsed.push(unpackEvent(ev));
          }
        }
      }
    } catch { /* closed by the test */ }
    ready();
  })();
  await isReady;
  const messages = (): ChatMessage[] => parsed.flatMap((e) => (e.kind === "full" ? e.messages : []));
  return { status: r.status, id, got, parsed, raw, messages, ended, close: () => stop.abort() };
}
const until = async (ok: () => boolean, what: string, ms = 3000) => { for (let i = 0; i < ms / 10; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(what); };

test("over the open line a message goes to the people who may read it and to nobody else", async () => {
  assert.equal((await line("")).status, 401);
  const [ann, one, two, out] = await Promise.all(["ann", "one", "two", "out"].map((w) => line(w)));
  const m = await say("one", "room-1", "First half\nsecond line");
  await until(() => ann.got.length === 1 && one.got.length === 1, "ann and one get it");
  assert.deepEqual([ann.got[0].group, ann.got[0].message.text, ann.got[0].message.mine, one.got[0].message.mine], ["room-1", "First half\nsecond line", false, true]);
  assert.ok(!JSON.stringify(ann.got).includes(people.one.id), "no ids of people");
  assert.equal((await call("DELETE", `/chats/room-1/${m.id}`, "one")).status, 200);
  await until(() => ann.got.length === 2, "the deletion arrives"); assert.equal(ann.got[1].message.text, null);
  assert.deepEqual((await read("ann", "room-1", `?after=${ann.got[1].rev}`)).messages, [], "the line and the question count in the same way");
  /* Membership is decided when the message comes, not when the phone connected. */
  await db.query("DELETE FROM group_members WHERE group_id='tribe-a' AND participant_id=$1", [people.one.id]);
  await say("ann", "tribe-a", "Without one"); await until(() => ann.got.length === 3 && two.got.length === 1, "the others have it");
  assert.deepEqual([one.got.length, out.got.length, two.got[0].message.text], [2, 0, "Without one"], "not the second half of the room, not a former member, not a stranger");
  await db.query("INSERT INTO group_members (group_id, participant_id, leader) VALUES ('tribe-a',$1,false)", [people.one.id]);
  for (const l of [ann, one, two, out]) l.close();
});

test("messages sent at once are all stored, each with its own number", async () => {
  const sent = await Promise.all(Array.from({ length: 8 }, (_, i) => say("ann", "room-2", `together ${i}`)));
  assert.deepEqual(sent.map((s) => s.status), Array(8).fill(200));
  const rows = (await db.query("SELECT n, rev FROM chat_messages WHERE id = ANY($1::uuid[])", [sent.map((s) => s.id)])).rows;
  assert.equal(rows.length, 8);
  assert.ok(rows.every((r) => Number(r.n) === Number(r.rev)), "n equals rev");
  assert.equal(new Set(rows.map((r) => Number(r.n))).size, 8);
});

test("only the owner of a line can say which chat is on it", async () => {
  const now = T + 3600_000;
  const forget = () => db.query("DELETE FROM chat_seen WHERE group_id='tribe-a' AND participant_id = ANY($1::uuid[])", [[people.one.id, people.two.id]]);
  const toldAt = async (who: string) => (await db.query("SELECT told_at FROM chat_seen WHERE group_id='tribe-a' AND participant_id=$1", [people[who].id])).rows[0]?.told_at ?? null;
  /* The notice is written after the answer. */
  const told = async (who: string) => { for (let i = 0; i < 300; i++) { const t = await toldAt(who); if (t !== null) return +t; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`no notice for ${who}`); };
  const one = await line("one");
  try {
    await forget();
    assert.equal((await call("PUT", "/stream/at", "two", { line: one.id, at: "tribe-a" })).status, 200);
    await say("ann", "tribe-a", "Still told", undefined, now);
    assert.equal(await told("one"), now);
    await until(() => one.got.length === 1, "the message is on the line");

    await forget();
    assert.equal((await call("PUT", "/stream/at", "one", { line: one.id, at: "tribe-a" })).status, 200);
    await say("ann", "tribe-a", "On screen", undefined, now);
    await until(() => one.got.length === 2, "the message is on the line");
    /* All notices of one message are written together: when "two" has it, "one" would have it too. */
    assert.equal(await told("two"), now);
    assert.equal(await toldAt("one"), null);

    assert.equal((await call("PUT", "/stream/at", "one", { line: "not-a-line", at: "tribe-a" })).status, 400);
  } finally { one.close(); }
});

test("shared rows are read once, dropped by a write, and a failed load is not kept", async () => {
  let loads = 0;
  const load = () => db.shared("test rows", ["groups"], async () => ++loads);
  assert.deepEqual(await Promise.all([load(), load()]), [1, 1]);
  await db.query("UPDATE groups SET name=name WHERE false");
  assert.equal(await load(), 2, "after a write");
  await db.tx((q) => q.query("UPDATE groups SET name=name WHERE false"));
  assert.equal(await load(), 3, "after a write in a transaction");
  assert.equal(await load(), 3, "kept when nothing is written");
  await assert.rejects(db.shared("test failure", ["groups"], async () => { throw new Error("no"); }), /no/);
  assert.equal(await db.shared("test failure", ["groups"], async () => "yes"), "yes");
});

test("the day, time and date at the venue are the same as Intl gives", () => {
  const timeZone = "Asia/Ho_Chi_Minh";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  const label = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" });
  const start = Date.UTC(2026, 0, 1), step = Math.floor((Date.UTC(2029, 0, 1) - start) / 2000);
  /* The second part moves the time of day. */
  const moments = Array.from({ length: 2000 }, (_, i) => start + i * step + (i * 7_919_003) % step);
  for (let d = 0; d <= 31; d++) { const midnight = at("2027-01-01", "00:00") + d * 86_400_000; moments.push(midnight - 1, midnight); }
  for (const ms of moments) assert.deepEqual([dayOf(ms), timeOf(ms), dateLabel(ms)], [day.format(ms), time.format(ms), label.format(ms).replace(",", "")], new Date(ms).toISOString());
});

test("a wrong method or address is refused, and a fixed address wins over one with a part", async () => {
  assert.equal((await call("POST", "/bootstrap", "ann")).status, 405);
  assert.equal((await call("GET", "/stream/at", "ann")).status, 405);
  assert.equal((await call("GET", "/nothing", "ann")).status, 404);
  /* "/oc/people/find" also fits "/oc/people/:id", which would complain about the id. */
  const found = await call("GET", "/oc/people/find", "desk");
  assert.equal(found.status, 400);
  assert.match(found.body.message, /"pass"/);
});

test("a member who withdrew gets no more messages on an open line", async () => {
  const one = await line("one"), two = await line("two");
  try {
    await db.query("UPDATE participants SET state='WITHDRAWN' WHERE id=$1", [people.two.id]);
    await say("ann", "tribe-a", "Without the withdrawn");
    await until(() => one.got.length === 1, "one gets it");
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(two.got.length, 0);
    await db.query("UPDATE participants SET state='ACTIVE' WHERE id=$1", [people.two.id]);
    await say("ann", "tribe-a", "Back again");
    await until(() => two.got.length === 1, "the line was open all the time");
    assert.equal(two.got[0].message.text, "Back again");
  } finally {
    await db.query("UPDATE participants SET state='ACTIVE' WHERE id=$1", [people.two.id]);
    one.close(); two.close();
  }
});

test("a fifth line of one person closes the first", async () => {
  const five: Awaited<ReturnType<typeof line>>[] = []; for (let i = 0; i < 5; i++) five.push(await line("ann"));
  await five[0].ended; await say("ann", "room-2", "Still here"); await until(() => five.slice(1).every((l) => l.got.length === 1), "the other four stay");
  five.forEach((l) => l.close());
});

test("one message costs one question however many read, and a broken database line sends the phones to connect again", async () => {
  let asked = 0, listens = 0, heard = (_: string) => {}, lost = () => {};
  const fake = { query: async () => { asked++; return { rows: [] }; }, listen: async (_: string, h: typeof heard, l: typeof lost) => { listens++; heard = h; lost = l; } } as unknown as Db;
  let who = "";
  const open = chatRoutes(fake, { participant: async () => who } as any, {} as any).find((r: any) => r.pattern === "/api/app/stream")!;
  let ends = 0;
  const connect = async (id: string) => { who = id; const res = await open.run({ cookie: `c-${id}`, params: [], query: new URLSearchParams() } as any) as any; let gone = () => {}; res.stream({ write() {}, end() { ends++; gone(); }, onEnd(f: () => void) { gone = f; } }); };
  for (let i = 0; i < 25; i++) await connect(`p${i}`);
  assert.equal(listens, 1, "one database line for all phones");
  heard("tribe-a 7"); await until(() => asked > 0, "asked"); await new Promise((r) => setTimeout(r, 20)); assert.equal(asked, 1);
  lost(); assert.equal(ends, 25); await connect("p1"); assert.equal(listens, 2, "it listens again");
  lost();
});

test("already-sent revs are skipped, newer revs read from doneTo+1, and a failed read retries the same rev", async () => {
  const asks: number[] = [];
  let heard = (_: string) => {}, lost = () => {}, failOnce = false, writes = 0;
  const row = (rev: number) => ({ id: `00000000-0000-0000-0000-00000000000${rev}`, n: rev, rev, at: new Date(T), body: `m${rev}`, deleted_at: null, name: "ann", committee: "Danang", leader: false, writer: "p2", readers: ["p1"] });
  const fake = {
    query: async (_sql: string, params: unknown[]) => {
      const from = Number(params[1]);
      asks.push(from);
      if (failOnce) { failOnce = false; throw new Error("db blip"); }
      if (from === 5) return { rows: [row(5), row(6), row(7)] };
      return { rows: [row(from)] };
    },
    listen: async (_: string, h: typeof heard, l: typeof lost) => { heard = h; lost = l; }
  } as unknown as Db;
  const open = chatRoutes(fake, { participant: async () => "p1" } as any, {} as any).find((r: any) => r.pattern === "/api/app/stream")!;
  const res = await open.run({ cookie: "c-p1", params: [], query: new URLSearchParams() } as any) as any;
  let gone = () => {};
  res.stream({ write() { writes++; }, end() { gone(); }, onEnd(f: () => void) { gone = f; } });
  try {
    heard("tribe-a 5");
    await until(() => writes >= 4, "ready + revs 5..7 sent");
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(asks, [5]);

    /* Notices 6 and 7 are already covered by doneTo=7 -> no second read. */
    heard("tribe-a 6"); heard("tribe-a 7");
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(asks, [5]);

    /* Notice 8 reads from 8. */
    heard("tribe-a 8");
    await until(() => writes >= 5, "rev 8 sent");
    assert.deepEqual(asks, [5, 8]);

    /* A failing read does not advance doneTo and is retried from the same rev. */
    failOnce = true;
    heard("tribe-a 9");
    await until(() => asks.length >= 4 && writes >= 6, "rev 9 retried and sent");
    assert.deepEqual(asks, [5, 8, 9, 9]);
  } finally { lost(); }
});

test("too many messages in a minute wait, and the date ends the chat", async () => {
  let last = 200;
  for (let i = 0; i < 40 && last === 200; i++) last = (await say("two", "tribe-a", `n${i}`)).status;
  assert.equal(last, 429);
  await deleteOldChat(db, PHOTOS_DELETED - 1); assert.notEqual((await db.query("SELECT count(*) AS n FROM chat_messages")).rows[0].n, 0);
  await deleteOldChat(db, PHOTOS_DELETED); assert.equal((await db.query("SELECT count(*) AS n FROM chat_messages")).rows[0].n, 0);
});

test("v2 coalescing: quiet chat has no added delay, burst of 100 from several writers arrives complete and in order, deletion and v1 work alongside", async () => {
  const writers = ["b1", "b2", "b3", "b4", "b5"];
  for (const w of writers) await person(w);
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('tribe-burst','tribe','Tribe Burst')");
  for (const w of writers) await db.query("INSERT INTO group_members (group_id, participant_id, leader) VALUES ('tribe-burst',$1,false)", [people[w].id]);

  const v2Look = await line("b1", "?v=2&at=tribe-burst"), v2Away = await line("b2", "?v=2"), v1Old = await line("b3");
  try {
    /* Quiet chat: first message arrives at once (well under the 250 ms coalesce window). */
    const first = await say("b1", "tribe-burst", "quiet hello");
    const t0 = performance.now();
    await until(() => v2Look.messages().length === 1, "quiet message arrives");
    assert.ok(performance.now() - t0 < 200, "quiet chat has no 250 ms delay");
    assert.equal(v2Look.messages()[0].mine, true);

    /* Record b2's rev before the burst (after quiet hello). */
    const beforeBurst = await read("b2", "tribe-burst");
    let awayRev = beforeBurst.rev;

    /* Burst of 100 messages from 5 writers + 1 deletion inside the burst. */
    const sentIds: string[] = [first.id];
    const delTarget = await say("b2", "tribe-burst", "will be deleted");
    sentIds.push(delTarget.id);
    const batch = [];
    for (let i = 0; i < 99; i++) batch.push(say(writers[i % writers.length], "tribe-burst", `burst-${i}`));
    const results = await Promise.all(batch);
    assert.ok(results.every((r) => r.status === 200));
    for (const r of results) sentIds.push(r.id);
    assert.equal((await call("DELETE", `/chats/tribe-burst/${delTarget.id}`, "b2")).status, 200);

    await until(() => {
      const ms = v2Look.messages();
      const ids = new Set(ms.map((m) => m.id));
      return sentIds.every((id) => ids.has(id)) && ms.some((m) => m.id === delTarget.id && m.text === null);
    }, "v2 looking phone gets all 101 messages and the deletion");

    /* Coalesced into far fewer frames than 100, and each frame's messages are strictly ordered by rev with no duplicates. */
    assert.ok(v2Look.raw.length < 40, `expected coalescing, got ${v2Look.raw.length} frames`);
    const revs = v2Look.messages().map((m) => m.rev);
    for (let i = 1; i < revs.length; i++) assert.ok(revs[i] > revs[i - 1], "messages arrive in rev order");
    const v2Pairs = v2Look.messages().map((m) => `${m.id}:${m.rev}`);
    assert.equal(new Set(v2Pairs).size, v2Pairs.length, "no (id, rev) arrives twice on v2");

    /* Old v1 phone still receives every message in the old format, with no duplicates. */
    await until(() => {
      const ids = new Set(v1Old.got.map((e) => e.message.id));
      return sentIds.every((id) => ids.has(id)) && v1Old.got.some((e) => e.message.id === delTarget.id && e.message.text === null);
    }, "v1 phone still works");
    const v1Pairs = v1Old.got.map((e) => `${e.message.id}:${e.rev}`);
    assert.equal(new Set(v1Pairs).size, v1Pairs.length, "no (id, rev) arrives twice on v1");

    /* Phone not looking gets only brief events (at most 1-2 in the burst), never full messages, and add sums to others' messages. */
    const expectedOthers = 1 + Array.from({ length: 99 }, (_, i) => writers[i % writers.length]).filter((w) => w !== "b2").length;
    const briefSum = () => v2Away.parsed.reduce((s, e) => s + (e.kind === "brief" ? e.add : 0), 0);
    await until(() => briefSum() >= expectedOthers, "away phone receives final brief", 4000);
    assert.ok(v2Away.parsed.length >= 1 && v2Away.parsed.every((e) => e.kind === "brief"), "non-looking gets only briefs");
    assert.ok(v2Away.parsed.length <= 2, `expected throttled briefs, got ${v2Away.parsed.length}`);
    assert.equal(briefSum(), expectedOthers, "brief add sum equals messages of others");

    /* Opening the chat switches at and catches up every single message from awayRev. */
    assert.equal((await call("PUT", "/stream/at", "b2", { line: v2Away.id, at: "tribe-burst" })).status, 200);
    const caught: ChatMessage[] = [];
    for (let more = true; more; ) {
      const p = await read("b2", "tribe-burst", `?after=${awayRev}`);
      caught.push(...p.messages); awayRev = p.rev; more = p.more;
    }
    const caughtIds = new Set(caught.map((m) => m.id));
    for (const id of sentIds.slice(1)) assert.ok(caughtIds.has(id), `missing ${id} after catch-up`);
    assert.equal(caught.find((m) => m.id === delTarget.id)?.text, null);
  } finally {
    v2Look.close(); v2Away.close(); v1Old.close();
  }
});

test("v2 burst: removed member gets nothing more and two halves of a room do not see each other", async () => {
  await person("r1", "delegate", "half1"); await person("r2", "delegate", "half2"); await person("rm", "delegate", "half1");
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('room-burst','room','Room Burst')");
  for (const w of ["r1", "r2", "rm"]) await db.query("INSERT INTO group_members (group_id, participant_id, leader) VALUES ('room-burst',$1,false)", [people[w].id]);

  const l1 = await line("r1", "?v=2&at=room-burst"), l2 = await line("r2", "?v=2&at=room-burst"), lm = await line("rm", "?v=2&at=room-burst");
  try {
    await say("r1", "room-burst", "before-remove");
    await until(() => lm.messages().length === 1 && l1.messages().length === 1, "rm gets before-remove");

    await db.query("DELETE FROM group_members WHERE group_id='room-burst' AND participant_id=$1", [people.rm.id]);
    await Promise.all([
      say("r1", "room-burst", "half1-a"), say("r1", "room-burst", "half1-b"),
      say("r2", "room-burst", "half2-a"), say("r2", "room-burst", "half2-b")
    ]);
    await until(() => l1.messages().length === 3 && l2.messages().length === 2, "each half sees only its own");
    await new Promise((r) => setTimeout(r, 350));

    assert.deepEqual(l1.messages().map((m) => m.text).sort(), ["before-remove", "half1-a", "half1-b"]);
    assert.deepEqual(l2.messages().map((m) => m.text).sort(), ["half2-a", "half2-b"]);
    assert.deepEqual(lm.messages().map((m) => m.text), ["before-remove"], "removed member gets nothing more");
  } finally {
    l1.close(); l2.close(); lm.close();
  }
});

test("stream wire bytes and gzip sync-flush over a real local HTTP stream", async () => {
  const streams = createStreams();
  const sample = (i: number): ChatMessage => ({
    id: `550e8400-e29b-41d4-a716-44665544${String(i).padStart(4, "0")}`,
    n: i + 1, rev: i + 1, at: 1798174140459 + i * 50,
    name: ["Nguyen Minh Anh", "Tran Quoc Bao", "Le Thu Ha", "Pham Gia Huy", "Emma Nguyen"][i % 5],
    committee: "Danang", leader: false, mine: false,
    text: ["Where do we meet after dinner? At the back door.", "Mọi người tập trung ở sảnh chính nhé!", "Anyone has a spare USB-C charger in room 204?", "Nhớ mang áo khoác vì hội trường lạnh lắm!", "Heading down to the lobby in 5 minutes."][i % 5]
  });
  async function measure(streamGzip: boolean, path: string, send: () => void, expectFrames: number) {
    const srv = createServer([route("GET", "/stream", async (r) => streams.open("p1", "s1", r.query.get("at"), r.query.get("v") === "2" ? 2 : 1))], { demoClock: false, trustProxy: false, streamGzip });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const port = (srv.address() as AddressInfo).port;
    try {
      return await new Promise<{ total: number; frames: number; encoding: string | undefined; count: number }>((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path: `/api/app${path}`, headers: streamGzip ? { "accept-encoding": "gzip" } : {} }, (res) => {
          /* socket.bytesRead updates before the HTTP parser emits data, so the last chunk is always counted. */
          const sock = res.socket;
          let atReady = 0, buf = "", got = 0, count = 0;
          const body = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
          body.setEncoding("utf8"); body.on("error", reject);
          body.on("data", (chunk) => {
            buf += chunk;
            for (let cut; (cut = buf.indexOf("\n\n")) >= 0; ) {
              const part = buf.slice(0, cut); buf = buf.slice(cut + 2);
              const [, type, data] = /^event: (\w+)\ndata: (.*)$/.exec(part) ?? [];
              if (type === "ready") { atReady = sock.bytesRead; send(); }
              else if (type === "chat") {
                const e = unpackEvent(JSON.parse(data));
                if (e.kind === "full") count += e.messages.length;
                if (++got === expectFrames) {
                  const total = sock.bytesRead, frames = total - atReady;
                  req.destroy();
                  resolve({ total, frames, encoding: res.headers["content-encoding"], count });
                }
              }
            }
          });
        });
        req.on("error", () => {}); req.end();
      });
    } finally { streams.endAll(); await new Promise((ok) => srv.close(ok)); }
  }
  const msgs = Array.from({ length: 20 }, (_, i) => sample(i));
  const v1 = await measure(false, "/stream?at=tribe-a", () => { for (const m of msgs) streams.write("p1", frame("chat", { group: "tribe-a", rev: m.rev, message: m } satisfies ChatEvent)); }, 20);
  const v2 = await measure(false, "/stream?v=2&at=tribe-a", () => { for (let i = 0; i < 20; i += 5) { const b = msgs.slice(i, i + 5); streams.write("p1", frame("chat", { g: "tribe-a", r: b.at(-1)!.rev, m: b.map(packMsg) } satisfies ChatBatchEvent)); } }, 4);
  const v2gz = await measure(true, "/stream?v=2&at=tribe-a", () => { for (let i = 0; i < 20; i += 5) { const b = msgs.slice(i, i + 5); streams.write("p1", frame("chat", { g: "tribe-a", r: b.at(-1)!.rev, m: b.map(packMsg) } satisfies ChatBatchEvent)); } }, 4);
  assert.equal(v1.encoding, undefined); assert.equal(v2.encoding, undefined); assert.equal(v2gz.encoding, "gzip");
  assert.equal(v2.count, 20); assert.equal(v2gz.count, 20);
  assert.ok(v2.frames < v1.frames * 0.65); assert.ok(v2gz.frames < v2.frames * 0.75);
});

test("PUT /stream/at ignores lower n, keeps working without n, and rejects bad n", async () => {
  const one = await line("one", "?v=2");
  try {
    assert.equal((await call("PUT", "/stream/at", "one", { line: one.id, at: "tribe-a", n: 2 })).status, 200);
    /* Older out-of-order PUT (n=1) must not overwrite tribe-a with room-1. */
    assert.equal((await call("PUT", "/stream/at", "one", { line: one.id, at: "room-1", n: 1 })).status, 200);
    await say("ann", "tribe-a", "stays full");
    await until(() => one.messages().some((m) => m.text === "stays full"), "tribe-a stays on screen");
    assert.equal(one.parsed.at(-1)?.kind, "full");

    /* Old clients omit n and still switch screens. */
    assert.equal((await call("PUT", "/stream/at", "one", { line: one.id, at: "room-1" })).status, 200);
    await say("ann", "room-1", "switched without n");
    await until(() => one.messages().some((m) => m.text === "switched without n"), "room-1 is now on screen");

    for (const badN of [-1, 1.5, "2", null])
      assert.equal((await call("PUT", "/stream/at", "one", { line: one.id, at: "room-1", n: badN })).status, 400);
  } finally { one.close(); }
});

test("merged briefs carry the lowest counted n as f", async () => {
  const streams = createStreams(), frames: string[] = [];
  let ended = () => {};
  streams.open("p1", "s1", null, 2).stream!({ write(b) { frames.push(b.toString("utf8")); }, end() { ended(); }, onEnd(fn) { ended = fn; } });
  const last = (n: number) => ({ n, name: "An", mine: false, text: `m${n}`, at: 1000 + n });
  /* First brief flushes immediately, starting the 3 s throttle window. */
  streams.deliver("p1", (o) => o.brief("tribe-a", 1, 5, last(5), false));
  /* Subsequent briefs within the window merge and must keep the lowest counted n (10, not 12). */
  streams.deliver("p1", (o) => o.brief("tribe-a", 2, 12, last(13), false));
  streams.deliver("p1", (o) => o.brief("tribe-a", 1, 10, last(14), false));
  const chats = () => frames.filter((f) => f.startsWith("event: chat\n")).map((f) => JSON.parse(/^data: (.*)$/m.exec(f)![1]) as ChatStreamEvent);
  for (let i = 0; i < 300 && chats().length < 2; i++) await new Promise((r) => setTimeout(r, 15));
  assert.equal(chats().length, 2, "merged brief flushes");
  streams.endAll();
  const [firstEv, mergedEv] = chats();
  assert.deepEqual(unpackEvent(firstEv), { kind: "brief", group: "tribe-a", add: 1, first: 5, last: last(5), deleted: false });
  assert.deepEqual(unpackEvent(mergedEv), { kind: "brief", group: "tribe-a", add: 3, first: 10, last: last(14), deleted: false });
});
