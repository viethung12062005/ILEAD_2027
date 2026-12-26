/* Locket: friends by consent, small pictures, limits, against a real PostgreSQL. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { at } from "../../shared/conference.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://rehearsal:rehearsal@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `locktest_site_${tag}`, "public", 2), db: Db = createDb(url, `locktest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20");
const people: Record<string, { id: string; cookie: string }> = {};
const call = async (method: string, path: string, who = "", body?: unknown) => {
  const r = await fetch(`${base}/api/app${path}`, { method, headers: { "X-Demo-Now": String(T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(who ? { Cookie: people[who].cookie } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, body: await r.json() as any };
};
const person = async (name: string) => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,'Danang','delegate','ACTIVE',$3,$4) RETURNING id", [name, `${name}@x.test`, `p-${name}`, `h-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const img = fs.readFileSync(new URL("../scripts/demo-photos/locket.jpg", import.meta.url)).toString("base64"), thumb = fs.readFileSync(new URL("../scripts/demo-photos/locket-s.jpg", import.meta.url)).toString("base64");
const friends = async (a: string, b: string) => { await call("POST", `/locket/friends/${people[b].id}`, a); await call("POST", `/locket/friends/${people[a].id}`, b); };
const put = (who: string, to: string[], caption = "", id: string = crypto.randomUUID()) => call("PUT", `/locket/${id}`, who, { to: to.map((x) => people[x].id), caption, image: img, thumb });

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  for (const n of ["anh", "binh", "chi", "dung"]) await person(n);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("a request needs the other person to accept, and only then is there a friendship", async () => {
  assert.equal((await call("POST", `/locket/friends/${people.anh.id}`, "anh")).status, 400);
  assert.equal((await call("POST", `/locket/friends/${people.binh.id}`, "anh")).body.state, "sent");
  assert.equal((await call("POST", `/locket/friends/${people.binh.id}`, "anh")).body.state, "sent");
  assert.equal((await put("anh", ["binh"])).status, 403);
  const b = (await call("GET", "/locket", "binh")).body;
  assert.deepEqual(b.friends.map((f: any) => [f.name, f.state]), [["anh", "asked"]]);
  assert.equal((await call("POST", `/locket/friends/${people.anh.id}`, "binh")).body.state, "friends");
  assert.deepEqual((await call("GET", "/locket", "anh")).body.friends.map((f: any) => f.state), ["friends"]);
});
test("a Locket goes only to chosen friends, once for a retry, and the picture is private to them", async () => {
  await friends("anh", "chi");
  const id = crypto.randomUUID();
  assert.equal((await put("anh", ["binh"], "  Hello   there ", id)).status, 200);
  assert.equal((await put("anh", ["binh"], "Hello there", id)).status, 200);
  assert.equal(Number((await db.query("SELECT count(*) FROM lockets WHERE id=$1", [id])).rows[0].count), 1);
  assert.equal((await put("anh", ["dung"])).status, 403);
  assert.equal((await put("anh", ["binh", "dung"])).status, 403);
  const board = (await call("GET", "/locket", "binh")).body;
  assert.equal(board.unseen, 1); assert.equal(board.friends[0].latest.caption, "Hello there");
  assert.equal((await call("GET", "/locket", "chi")).body.friends[0].latest, null);
  const get = (who: string, p: string) => fetch(`${base}/api/app${p}`, { headers: { "X-Demo-Now": String(T), Cookie: people[who].cookie } });
  const ok = await get("binh", `/locket/${id}/thumb`);
  assert.deepEqual([ok.status, ok.headers.get("content-type")], [200, "image/jpeg"]); assert.match(ok.headers.get("cache-control")!, /max-age=31536000/);
  assert.equal((await get("chi", `/locket/${id}/image`)).status, 404);
  assert.equal((await get("anh", `/locket/${id}/image`)).status, 200);
  await call("POST", `/locket/${id}/seen`, "binh");
  assert.equal((await call("GET", "/locket", "binh")).body.unseen, 0);
  assert.deepEqual((await call("GET", `/locket/with/${people.anh.id}`, "binh")).body.map((x: any) => [x.mine, x.seen]), [[false, true]]);
  assert.equal((await call("GET", `/locket/with/${people.dung.id}`, "binh")).status, 403);
});
test("bad pictures, too many friends and limits are refused", async () => {
  assert.equal((await call("PUT", `/locket/${crypto.randomUUID()}`, "anh", { to: [people.binh.id], image: "AAAA", thumb })).status, 400);
  assert.equal((await call("PUT", `/locket/${crypto.randomUUID()}`, "anh", { to: [], image: img, thumb })).status, 400);
  await db.query("DELETE FROM lockets WHERE sender=$1", [people.anh.id]);
  for (let i = 0; i < 12; i++) assert.equal((await put("anh", ["binh"])).status, 200, String(i));
  assert.equal((await put("anh", ["binh"])).status, 409);
});
test("a block ends the friendship, and the owner can delete a Locket", async () => {
  const id = crypto.randomUUID();
  await db.query("DELETE FROM lockets"); await put("chi", ["anh"], "", id);
  assert.equal((await call("DELETE", `/locket/${id}`, "binh")).status, 200);
  assert.equal(Number((await db.query("SELECT count(*) FROM lockets")).rows[0].count), 1);
  assert.equal((await call("DELETE", `/locket/${id}`, "chi")).status, 200);
  assert.equal(Number((await db.query("SELECT count(*) FROM lockets")).rows[0].count), 0);
  await call("PUT", `/blocks/${people.chi.id}`, "anh");
  assert.deepEqual((await call("GET", "/locket", "anh")).body.friends.map((f: any) => f.name), ["binh"]);
  assert.equal((await call("POST", `/locket/friends/${people.anh.id}`, "chi")).status, 403);
});
