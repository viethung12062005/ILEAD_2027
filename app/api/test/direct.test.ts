/* Direct chat with any person, against a real PostgreSQL. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { at } from "../../shared/conference.ts";
import { dmId, type ChatBrief, type ChatPage, type Peer } from "../../shared/chat.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `dmtest_site_${tag}`, "public", 2), db: Db = createDb(url, `dmtest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20");
const people: Record<string, { id: string; cookie: string }> = {};
const call = async (method: string, path: string, who = "", body?: unknown) => {
  const r = await fetch(`${base}/api/app${path}`, { method, headers: { "X-Demo-Now": String(T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(who ? { Cookie: people[who].cookie } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, body: await r.json() as any };
};
const person = async (name: string, kind = "delegate", committee = "Danang", state = "ACTIVE") => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7) RETURNING id",
    [name, `${name}@x.test`, committee, kind, state, `p-${name}`, `h-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const open = async (who: string, other: string) => call("POST", `/chats/with/${people[other].id}`, who);
const say = (who: string, group: string, text: string) => call("PUT", `/chats/${group}/${crypto.randomUUID()}`, who, { text });
const page = async (who: string, group: string): Promise<ChatPage> => (await call("GET", `/chats/${group}`, who)).body;
const briefs = async (who: string): Promise<ChatBrief[]> => (await call("GET", "/bootstrap", who)).body.chats;

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  await person("anh"); await person("binh", "delegate", "Hanoi"); await person("chi", "idg", "Hue"); await person("gone", "delegate", "Hanoi", "WITHDRAWN"); await person("desk", "oc");
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("the picker finds people by name or committee and shows nothing private", async () => {
  const found = (await call("GET", "/people/find?q=bi", "anh")).body as Peer[];
  assert.deepEqual(found.map((p) => p.name), ["binh"]);
  assert.deepEqual(Object.keys(found[0]).sort(), ["committee", "id", "name"]);
  assert.deepEqual(((await call("GET", "/people/find?q=han", "anh")).body as Peer[]).map((p) => p.name), ["binh"], "committee");
  for (const q of ["b", "", "gone", "desk", "anh"]) assert.deepEqual((await call("GET", `/people/find?q=${q}`, "anh")).body, [], q);
  assert.equal((await call("GET", "/people/find?q=bi")).status, 401);
});

test("two people always get the same chat, and only they read it", async () => {
  const a = (await open("anh", "binh")).body.group, b = (await open("binh", "anh")).body.group;
  assert.equal(a, b);
  assert.equal(a, dmId(people.anh.id, people.binh.id));
  assert.equal((await db.query("SELECT count(*)::int AS n FROM group_members WHERE group_id=$1", [a])).rows[0].n, 2);
  assert.deepEqual((await briefs("anh")), [], "an empty chat is not listed");
  assert.equal((await say("anh", a, "Hi Binh")).status, 200);
  assert.deepEqual((await page("binh", a)).messages.map((m) => m.text), ["Hi Binh"]);
  assert.equal((await call("GET", `/chats/${a}`, "chi")).status, 404);
  assert.equal((await say("chi", a, "me too")).status, 404);
  const mine = (await briefs("anh"))[0], theirs = (await briefs("binh"))[0];
  assert.deepEqual([mine.peer?.name, theirs.peer?.name, theirs.unread, mine.unread], ["binh", "anh", 1, 0]);
});

test("cannot open a chat with yourself, an unknown person, a withdrawn person or the OC", async () => {
  assert.equal((await open("anh", "anh")).status, 400);
  assert.equal((await open("anh", "gone")).status, 404);
  assert.equal((await open("anh", "desk")).status, 404);
  assert.equal((await call("POST", `/chats/with/${crypto.randomUUID()}`, "anh")).status, 404);
  assert.equal((await call("POST", "/chats/with/nope", "anh")).status, 400);
});

test("a block hides people from each other and drops new messages without telling", async () => {
  const group = (await open("anh", "chi")).body.group;
  assert.equal((await say("chi", group, "before")).status, 200);
  assert.equal((await call("PUT", `/blocks/${people.anh.id}`, "chi")).status, 200);
  assert.equal((await call("PUT", `/blocks/${people.anh.id}`, "chi")).status, 200, "twice is fine");
  const sent = await say("anh", group, "after the block");
  assert.deepEqual([sent.status, sent.body], [200, { ok: true }], "the same answer as a normal send");
  assert.deepEqual((await page("anh", group)).messages.map((m) => m.text), ["before"]);
  assert.deepEqual(((await call("GET", "/people/find?q=chi", "anh")).body), []);
  assert.deepEqual(((await call("GET", "/people/find?q=anh", "chi")).body), []);
  assert.equal((await open("anh", "chi")).status, 403);
  assert.equal((await open("chi", "anh")).status, 403);
  assert.deepEqual(((await call("GET", "/blocks", "chi")).body as Peer[]).map((p) => p.name), ["anh"]);
  assert.deepEqual((await call("GET", "/blocks", "anh")).body, []);
  assert.equal((await call("DELETE", `/blocks/${people.anh.id}`, "chi")).status, 200);
  assert.equal((await say("anh", group, "after the unblock")).status, 200);
  assert.deepEqual((await page("chi", group)).messages.map((m) => m.text), ["before", "after the unblock"]);
});
