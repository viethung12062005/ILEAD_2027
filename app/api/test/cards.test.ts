/* Cards: only people who ask for it are suggested, and never somebody who is blocked, met, gone or OC. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { at } from "../../shared/conference.ts";
import { fit, score, type Card, type MeetBoard } from "../../shared/cards.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `cardtest_site_${tag}`, "public", 2), db: Db = createDb(url, `cardtest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20");
const people: Record<string, { id: string; cookie: string }> = {};
const call = async (method: string, path: string, who = "", body?: unknown) => {
  const r = await fetch(`${base}/api/app${path}`, { method, headers: { "X-Demo-Now": String(T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(who ? { Cookie: people[who].cookie } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, body: (await r.json()) as MeetBoard & { card: Card } };
};
const person = async (name: string, committee = "Danang", kind = "delegate") => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,$3,$4,'ACTIVE',$5,$6) RETURNING id", [name, `${name}@x.test`, committee, kind, `p-${name}`, `hello-token-of-delegate-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const card = (who: string, c: object) => call("PUT", "/cards/mine", who, { role: "tm", seeks: [], helps: [], ...c });
const names = async (who: string) => (await call("GET", "/cards", who)).body.suggested.map((p) => p.name);

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  for (const n of ["anh", "binh", "chi", "dung"]) await person(n);
  await person("em", "Hanoi"); await person("staff", "OC", "oc");
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("the score counts help both ways, and nothing in common is zero", () => {
  const a: Card = { role: "tm", seeks: ["money"], helps: ["video"] }, b: Card = { role: "fl", seeks: ["video"], helps: ["money"] };
  assert.deepEqual(fit(a, b), { give: ["video"], get: ["money"], role: false });
  assert.equal(score(a, b, true), 6); assert.equal(score(a, b, false), 7);
  assert.equal(score(a, { role: "fl", seeks: ["food"], helps: ["sport"] }, false), 0);
});
test("a card takes only known roles and topics", async () => {
  assert.equal((await call("GET", "/cards")).status, 401);
  assert.equal((await card("anh", { role: "toString", helps: ["money"] })).status, 400);
  assert.equal((await card("anh", { seeks: ["constructor"] })).status, 400);
  assert.equal((await card("anh", { seeks: ["money", "video", "food", "sport"] })).status, 400);
  assert.equal((await card("anh", {})).status, 400);
  assert.equal((await call("GET", "/cards", "anh")).body.mine, null);
});
test("suggestions put the best fit first and need a card on both sides", async () => {
  await card("anh", { seeks: ["money"], helps: ["video"] });
  await card("binh", { role: "fl", helps: ["money"] });
  await card("em", { role: "fl", seeks: ["video"], helps: ["money"] });
  await card("staff", { helps: ["money"] });
  await card("dung", { helps: ["money"], listed: false });
  assert.deepEqual(await names("anh"), ["em", "binh"]);
  assert.deepEqual(await names("chi"), []);
  assert.doesNotMatch(JSON.stringify((await call("GET", "/cards", "anh")).body), /@x\.test|token/);
});
test("a person who is met moves to the met list with their card, a blocked one leaves", async () => {
  const met = await call("POST", "/hello", "anh", { code: "IL27H.hello-token-of-delegate-em" });
  assert.equal(met.status, 200); assert.deepEqual(met.body.card.helps, ["money"]);
  const b = (await call("GET", "/cards", "anh")).body;
  assert.deepEqual([b.suggested.map((p) => p.name), b.met.map((p) => p.name)], [["binh"], ["em"]]);
  await db.query("INSERT INTO blocks (blocker, blocked, at) VALUES ($1,$2,$3)", [people.binh.id, people.anh.id, new Date(T)]);
  assert.deepEqual(await names("anh"), []);
  assert.deepEqual(await names("binh"), ["em"]);
});
test("a card can be taken away", async () => {
  assert.equal((await call("DELETE", "/cards/mine", "em")).status, 200);
  assert.equal((await call("GET", "/cards", "em")).body.mine, null);
});
