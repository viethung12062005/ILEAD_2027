/* Runs against a real PostgreSQL. The website's own migrations are applied from disk, so a change there that breaks the contract fails here. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { syncParticipants } from "../src/modules/participants.ts";
import { at } from "../../shared/conference.ts";
import type { Bootstrap, Roster } from "../../shared/types.ts";
import { codeValue, passHash, PASS_PREFIX } from "../../shared/verdict.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `apptest_site_${tag}`, "public", 2), db: Db = createDb(url, `apptest_${tag}`, site.schema);
const codes = new Map<string, string>();
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20");

const call = async (method: string, path: string, o: { cookie?: string; body?: unknown; now?: number; etag?: string } = {}) => {
  const res = await fetch(`${base}/api/app${path}`, {
    method, headers: { "X-Demo-Now": String(o.now ?? T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.etag ? { "If-None-Match": o.etag } : {}) },
    body: method === "GET" ? undefined : JSON.stringify(o.body ?? {})
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", etag: res.headers.get("etag") ?? "" };
};
const signIn = async (email: string) => {
  await call("POST", "/auth/code", { body: { email } });
  for (let i = 0; i < 50 && !codes.has(email); i++) await new Promise((r) => setTimeout(r, 5));
  const r = await call("POST", "/auth/verify", { body: { email, code: codes.get(email) } });
  codes.delete(email);
  assert.equal(r.status, 200);
  return r.cookie;
};
const boot = async (cookie: string, now?: number): Promise<Bootstrap> => (await call("GET", "/bootstrap", { cookie, now })).body;
const register = async (code: string, email: string, o: { pkg?: string; half?: string; status?: string; members?: string[] } = {}) => {
  const { pkg = "full", half = null, status = "PAID", members = [] } = o;
  await site.query(`INSERT INTO registrations (code,email,name,phone,items_json,amount,status,created_at,expires_at,package_id,half_choice) VALUES ($1,$2,$3,'0900000000','[]',1,$4,now(),now(),$5,$6)`, [code, email, `Name ${code}`, status, pkg, half]);
  const person = (n: string, e: string) => ({ full_name: n, email: e, entity: "Danang", medical: "SECRET-HEALTH", phone: "0900000000", id_number: "SECRET-ID", food_preference: "Vegetarian" });
  await site.query("INSERT INTO registration_forms (registration_code,email,data_json,created_at) VALUES ($1,$2,$3,now())", [code, email, JSON.stringify({ ...person(`Lead ${code}`, email), members: members.map((m, i) => person(`Member ${i + 2}`, m)) })]);
  for (const [i, m] of members.entries()) await site.query("INSERT INTO registration_members VALUES ($1,$2,$3,$4)", [code, i + 2, m, `k${i}`]);
};
const pay = (code: string, position: number, paid: boolean) => site.query("INSERT INTO registration_member_payments (registration_code,position,amount,transfer_content,confirmed_at) VALUES ($1,$2,1,$3,$4)", [code, position, `${code}${position}`, paid ? new Date() : null]);
const item = (id: string, start: number, mins: number, audience: string[], late: number | null = 5) =>
  db.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,place,kind,audience,late_after_min) VALUES ($1,$2,$3,$4,$5,'plenary',$6,$7)", [id, new Date(start), new Date(start + mins * 60_000), `Title ${id}`, `Place ${id}`, audience, late]);

let full = "", half1 = "", night = "", oc = "", owner = "";
before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  await register("ILDFULL", "full@x.test"); await register("ILDHALF", "half@x.test", { pkg: "half", half: "half1" }); await register("ILDNIGHT", "night@x.test", { pkg: "night" });
  await register("ILDWAIT", "wait@x.test", { status: "AWAITING_PAYMENT" });
  await register("ILDCOMBO", "c1@x.test", { pkg: "group3", status: "AWAITING_PAYMENT", members: ["c2@x.test", "c3@x.test"] });
  await pay("ILDCOMBO", 1, true); await pay("ILDCOMBO", 2, true); await pay("ILDCOMBO", 3, false);
  await syncParticipants(db);
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('track-a','track','A'),('track-b','track','B')");
  await db.query("INSERT INTO group_members SELECT 'track-a', id FROM participants WHERE email IN ('full@x.test','half@x.test')");
  const D = "2027-01-28";
  await item("open", at(D, "08:30"), 45, ["all"]); await item("trk-a", at(D, "09:15"), 60, ["track-a"]); await item("trk-b", at(D, "09:15"), 60, ["track-b"]);
  await item("lunch", at(D, "12:00"), 60, ["all"], null); await item("late3", at("2027-01-29", "20:00"), 60, ["all"], null); await item("cn", at("2027-01-30", "19:15"), 120, ["all", "night"], 60);
  await db.query("INSERT INTO breakfast_days VALUES ('2027-01-29',$1,$2,'{Pho}'),('2027-01-30',$3,$4,'{Pho}')", [new Date(at(D, "08:00")), new Date(at(D, "12:00")), new Date(at("2027-01-29", "08:00")), new Date(at("2027-01-29", "12:00"))]);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async (e, c) => void codes.set(e, c), checkOc: async (u, p) => (p !== "right" ? null : { name: u, role: u === "promo" ? "promo" : u === "owner" ? "owner" : "dele" }) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  [full, half1, night] = [await signIn("full@x.test"), await signIn("half@x.test"), await signIn("night@x.test")];
  oc = (await call("POST", "/auth/oc", { body: { user: "dele", password: "right" } })).cookie;
  owner = (await call("POST", "/auth/oc", { body: { user: "owner", password: "right" } })).cookie;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("sync: one participant per paid person, Combo 3 members separately (US-6)", async () => {
  const rows = (await db.query("SELECT email, pass_token, name FROM participants WHERE state<>'WITHDRAWN' AND kind<>'oc' ORDER BY email")).rows;
  assert.deepEqual(rows.map((r) => r.email), ["c1@x.test", "c2@x.test", "full@x.test", "half@x.test", "night@x.test"]);
  assert.equal(new Set(rows.map((r) => r.pass_token)).size, 5);
  assert.equal(rows[1].name, "Member 2");
  assert.deepEqual(await syncParticipants(db), { added: 0, updated: 0, withdrawn: 0, pending: 0 });
});
test("sync: a substitution gets new codes and ends the old session; a cancellation withdraws", async () => {
  await register("ILDSUB", "old@x.test"); await syncParticipants(db);
  const old = await signIn("old@x.test"), before = await boot(old);
  await site.query("UPDATE registrations SET email='new@x.test' WHERE code='ILDSUB'"); await syncParticipants(db);
  const dec = (await call("GET", "/oc/sync/decisions", { cookie: oc })).body.decisions.find((d: any) => d.sourceCode === "ILDSUB");
  assert.ok(dec);
  assert.equal((await call("POST", `/oc/sync/decisions/${dec.id}`, { cookie: oc, body: { decision: "substitute" } })).status, 200);
  assert.equal((await call("GET", "/bootstrap", { cookie: old })).status, 401);
  const next = await signIn("new@x.test");
  assert.notEqual((await boot(next)).passCode, before.passCode);
  await site.query("UPDATE registrations SET status='CANCELLED' WHERE code='ILDSUB'"); await syncParticipants(db);
  assert.equal((await call("GET", "/bootstrap", { cookie: next })).status, 401);
});
test("sign-in: unknown e-mail looks the same, wrong codes stop working after five tries", async () => {
  const a = await call("POST", "/auth/code", { body: { email: "nobody@x.test" } }), b = await call("POST", "/auth/code", { body: { email: "c1@x.test" } });
  assert.deepEqual([a.status, a.body], [b.status, b.body]);
  await new Promise((r) => setTimeout(r, 50));
  const code = codes.get("c1@x.test")!, wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/auth/verify", { body: { email: "c1@x.test", code: wrong } })).status, 401);
  assert.equal((await call("POST", "/auth/verify", { body: { email: "c1@x.test", code } })).status, 401);
});
test("activation code works once", async () => {
  const personId = (await db.query("SELECT id FROM participants WHERE email='c2@x.test'")).rows[0].id;
  const { code } = (await call("POST", "/oc/activation", { cookie: oc, body: { personId } })).body;
  assert.equal((await call("POST", "/auth/activate", { body: { code } })).status, 200);
  assert.equal((await call("POST", "/auth/activate", { body: { code } })).status, 401);
});
test("privacy: nobody else's contact, health or code reaches a delegate (US-8)", async () => {
  const text = JSON.stringify(await boot(full));
  for (const s of ["half@x.test", "SECRET", "0900000000"]) assert.ok(!text.includes(s), s);
  const cols = (await site.query("SELECT * FROM app_participant_source LIMIT 1")).rows[0];
  assert.deepEqual(Object.keys(cols).filter((k) => /phone|medical|amount|id_number|emergency/.test(k)), []);
});
test("agenda is personal by track, half and night package", async () => {
  const mine = async (c: string) => (await boot(c)).items.filter((i) => i.mine).map((i) => i.id);
  assert.deepEqual(await mine(full), ["open", "trk-a", "lunch", "late3", "cn"]);
  assert.deepEqual(await mine(half1), ["open", "trk-a", "lunch"]);
  assert.deepEqual(await mine(night), ["cn"]);
});
test("bootstrap answers 304 when nothing changed", async () => {
  const a = await call("GET", "/bootstrap", { cookie: full });
  assert.equal((await call("GET", "/bootstrap", { cookie: full, etag: a.etag })).status, 304);
});
test("breakfast: eligibility, cutoff and the 10-minute grace (US-4, BR-21)", async () => {
  const put = (cookie: string, day: string, now: number, body = {}) => call("PUT", `/breakfast/${day}`, { cookie, now, body: { choice: "Pho", ...body } });
  const cut = at("2027-01-28", "12:00");
  assert.equal((await put(full, "2027-01-29", T)).status, 200);
  assert.equal((await put(half1, "2027-01-30", at("2027-01-29", "09:00"))).body.error, "not_eligible");
  assert.equal((await put(night, "2027-01-29", T)).body.error, "not_eligible");
  assert.equal((await put(full, "2027-01-29", cut + 1000)).body.error, "closed");
  assert.equal((await put(full, "2027-01-29", cut + 5 * 60_000, { answeredAt: cut - 1000 })).status, 200);
  assert.equal((await put(full, "2027-01-29", cut + 11 * 60_000, { answeredAt: cut - 1000 })).status, 409);
  assert.equal((await put(full, "2027-01-29", T, { choice: "Steak" })).status, 400);
});
test("access: delegates cannot use OC routes, promo has no onsite duty", async () => {
  for (const [m, p] of [["GET", "/oc/overview"], ["GET", "/oc/roster/arrival"], ["POST", "/oc/scans"], ["POST", "/oc/agenda/publish"], ["POST", "/oc/messages"]]) assert.equal((await call(m, p, { cookie: full })).status, 403, p);
  assert.equal((await call("GET", "/oc/overview")).status, 401);
  assert.equal((await call("POST", "/auth/oc", { body: { user: "promo", password: "right" } })).status, 403);
  assert.equal((await call("POST", "/auth/oc", { body: { user: "dele", password: "no" } })).status, 401);
});
test("scan: roster has hashes only; repeats are stored once; the earliest time wins (US-3)", async () => {
  const r = (await call("GET", "/oc/roster/session:open", { cookie: oc })).body as Roster, me = await boot(full);
  /* Read the code the way the scanner does, not with the hash of the server. */
  const read = await passHash(codeValue(me.passCode, PASS_PREFIX)!), p = r.people.find((x) => x.passHash === read)!;
  assert.equal(p.expected, true);
  assert.ok(!JSON.stringify(r).includes(me.passCode.split(".")[1]));
  const send = (id: string, when: number, extra = {}) => call("POST", "/oc/scans", { cookie: oc, now: at("2027-01-28", "09:00"), body: { scans: [{ id, checkpoint: "session:open", personId: p.id, at: when, device: "A", ...extra }] } });
  const id = crypto.randomUUID();
  assert.equal((await send(id, at("2027-01-28", "08:40"))).body.results[0].status, "stored");
  await send(id, at("2027-01-28", "08:40")); await send(crypto.randomUUID(), at("2027-01-28", "08:25"));
  const c = (await db.query("SELECT at, late FROM checkins WHERE checkpoint='session:open' AND participant_id=$1", [p.id])).rows;
  assert.equal(c.length, 1); assert.equal(+c[0].at, at("2027-01-28", "08:25")); assert.equal(c[0].late, false);
  const a = (await call("GET", "/oc/attendance/session:open", { cookie: oc })).body;
  assert.equal(a.onTime, 1); assert.equal(a.missing.length, a.expected - 1); assert.ok(!JSON.stringify(a.missing).includes("@"));
  const b = (await call("GET", "/oc/roster/session:trk-b", { cookie: oc })).body as Roster;
  assert.match(b.people.find((x) => x.id === p.id)!.note!, /Goes to Place trk-a/);
});
test("breakfast picked up on two offline phones is reported as a conflict", async () => {
  const personId = (await boot(full)).person.id, now = at("2027-01-29", "07:30");
  assert.equal((await call("GET", "/oc/overview", { cookie: oc, now })).status, 401, "an OC session ends before the next day");
  const oc2 = (await call("POST", "/auth/oc", { now, body: { user: "dele2", password: "right" } })).cookie;
  const scan = async (device: string, min: string) => (await call("POST", "/oc/scans", { cookie: oc2, now, body: { scans: [{ id: crypto.randomUUID(), checkpoint: "breakfast:2027-01-29", personId, at: at("2027-01-29", min), device }] } })).body.results[0].status;
  assert.equal(await scan("A", "07:10"), "stored"); assert.equal(await scan("B", "07:05"), "conflict");
  assert.equal((await call("GET", "/oc/overview", { cookie: oc })).body.conflicts.length, 1);
  assert.equal((await boot(full, now)).breakfast[0].state, "collected");
});
test("hello: only the hello code works, both people get the thread once", async () => {
  const other = await boot(half1), me = await boot(full);
  assert.equal((await call("POST", "/hello", { cookie: full, body: { code: other.passCode } })).status, 404);
  assert.equal((await call("POST", "/hello", { cookie: full, body: { code: me.helloCode } })).status, 409);
  assert.equal((await call("POST", "/hello", { cookie: full, body: { code: other.helloCode } })).body.already, false);
  assert.equal((await call("POST", "/hello", { cookie: half1, body: { code: me.helloCode } })).body.already, true);
  for (const c of [full, half1]) assert.equal((await boot(c)).threads.filter((t) => t.kind === "person").length, 1);
});
test("notes and requests belong to their author", async () => {
  const id = crypto.randomUUID();
  await call("PUT", `/notes/${id}`, { cookie: full, body: { kind: "commitment", text: "Call one new member every week" } });
  await call("DELETE", `/notes/${id}`, { cookie: half1 });
  assert.equal((await boot(full)).threads.filter((t) => t.kind === "commitment").length, 1);
  assert.equal((await boot(half1)).threads.filter((t) => t.kind === "commitment").length, 0);
});
test("agenda: preview, publish, stale version, message and undo (US-2)", async () => {
  const body = { itemId: "open", minutes: 15, following: true, reason: "The bus is late", version: 0 };
  const p = (await call("POST", "/oc/agenda/preview", { cookie: oc, body })).body;
  assert.deepEqual(p.items.map((i: any) => i.id), ["open", "trk-a", "trk-b", "lunch"]); assert.ok(p.affected >= 3);
  const alone = (await call("POST", "/oc/agenda/preview", { cookie: oc, body: { ...body, following: false, minutes: 60 } })).body;
  assert.ok(alone.warnings.some((w: string) => /overlaps Title trk-a/.test(w)));
  assert.equal((await call("POST", "/oc/agenda/publish", { cookie: oc, body })).status, 200);
  assert.equal((await call("POST", "/oc/agenda/publish", { cookie: oc, body })).status, 409);
  const b = await boot(full), i = b.items.find((x) => x.id === "open")!;
  assert.equal(i.startsAt, at("2027-01-28", "08:45")); assert.equal(i.change!.startsAt, at("2027-01-28", "08:30")); assert.match(b.messages[0].body, /08:45.*bus is late/);
  assert.equal((await call("GET", "/oc/roster/session:open", { cookie: oc })).body.checkpoint.lateAt, at("2027-01-28", "08:50"));
  assert.equal((await boot(night)).messages.length, 0);
  assert.equal((await call("POST", "/oc/agenda/rollback", { cookie: oc, body: { version: 1, current: 1 } })).body.version, 2);
  assert.equal((await boot(full)).items.find((x) => x.id === "open")!.startsAt, at("2027-01-28", "08:30"));
});
test("messages reach only their audience, and unknown groups are refused", async () => {
  assert.equal((await call("POST", "/oc/messages", { cookie: oc, body: { audience: ["half1"], preview: true } })).body.count, 1);
  await call("POST", "/oc/messages", { cookie: oc, body: { audience: ["half1"], title: "Keys", body: "Return your key." } });
  assert.ok((await boot(half1)).messages.some((m) => m.title === "Keys")); assert.ok(!(await boot(full)).messages.some((m) => m.title === "Keys"));
  assert.equal((await call("POST", "/oc/messages", { cookie: oc, body: { audience: ["track-zzz"], preview: true } })).status, 400);
});
test("feedback: once per day, never for a day that has not come", async () => {
  const put = (day: string) => call("PUT", `/feedback/${day}`, { cookie: full, body: { energy: 4, clarity: 5, value: 5 } });
  assert.equal((await put("2027-01-28")).body.already, false); assert.equal((await put("2027-01-28")).body.already, true);
  assert.equal((await put("2027-01-30")).status, 409);
});
test("session ratings: a second answer replaces the first, and the OC sees no names", async () => {
  const items = (await boot(full)).items, item = items.find((x) => x.id === "open")!, rate = (id: string, body: object) => call("PUT", `/feedback/session/${id}`, { cookie: full, now: at("2027-01-28", "12:00"), body });
  assert.equal((await rate(item.id, { stars: 2, comment: "Too long" })).status, 200);
  assert.equal((await rate(item.id, { stars: 4, comment: "Better at the end", anonymous: true })).status, 200);
  assert.equal((await rate(item.id, { stars: 6 })).status, 400); assert.equal((await rate("nothing", { stars: 3 })).status, 404);
  const later = items.find((x) => x.startsAt >= at("2027-01-30", "00:00")); if (later) assert.equal((await rate(later.id, { stars: 3 })).status, 409);
  assert.deepEqual((await call("GET", "/feedback/mine", { cookie: full })).body, { rated: [{ item: "open", stars: 4, comment: "Better at the end", anonymous: true }], closing: false });
  assert.equal((await call("GET", "/oc/feedback", { cookie: full })).status, 403);
  const seen = (await call("GET", "/oc/feedback", { cookie: oc })).body;
  assert.equal(seen.sessions[0].n, 1); assert.deepEqual(seen.sessions[0].comments, [{ stars: 4, text: "Better at the end", by: "Anonymous" }]);
});
test("closing feedback: opens on the person's last day, once", async () => {
  const last = at("2027-01-31", "10:00"), body = { overall: 5, recommend: 9, best: "The people" }, put = (now?: number) => call("PUT", "/feedback/closing", { cookie: full, body, ...(now ? { now } : {}) });
  assert.equal((await put()).status, 409);
  assert.equal((await put(last)).body.already, false); assert.equal((await put(last)).body.already, true);
  const c = (await call("GET", "/oc/feedback", { cookie: oc })).body.closing;
  assert.equal(c.n, 1); assert.equal(c.score, 100); assert.equal(c.notes[0].best, "The people");
});
test("signing out ends the session", async () => {
  assert.equal((await call("POST", "/auth/out", { cookie: night })).status, 200);
  assert.equal((await call("GET", "/bootstrap", { cookie: night })).status, 401);
});
test("live: one vote per person, results only when the OC shows them, questions without names", async () => {
  const make = async (body: object) => (await call("POST", "/oc/live", { cookie: oc, body })).body.id as number;
  const id = await make({ kind: "poll", title: "Best pyjamas?", options: ["Danang", "Hanoi"], audience: ["all"] });
  assert.deepEqual((await call("GET", "/live", { cookie: full })).body.live, []);
  await call("POST", `/oc/live/${id}`, { cookie: oc, body: { state: "live" } });
  assert.equal((await boot(full)).live!.id, id);
  assert.equal((await call("PUT", `/live/${id}/vote`, { cookie: full, body: { option: 0 } })).status, 200);
  await call("PUT", `/live/${id}/vote`, { cookie: full, body: { option: 1 } });
  assert.equal((await call("PUT", `/live/${id}/vote`, { cookie: full, body: { option: 7 } })).status, 400);
  let l = (await call("GET", "/live", { cookie: full })).body.live[0]; assert.equal(l.results, null); assert.equal(l.myVote, 1);
  await call("POST", `/oc/live/${id}`, { cookie: oc, body: { showResults: true } });
  l = (await call("GET", "/live", { cookie: full })).body.live[0]; assert.deepEqual(l.results, [0, 1]);
  const q = await make({ kind: "questions", title: "Ask", options: [], audience: ["all"] });
  await call("POST", `/oc/live/${q}`, { cookie: oc, body: { state: "live" } });
  assert.equal((await call("PUT", `/live/${id}/vote`, { cookie: full, body: { option: 0 } })).status, 409, "starting one moment closes the other");
  const mine = crypto.randomUUID();
  await call("PUT", `/live/${q}/questions/${mine}`, { cookie: full, body: { text: "What changed your mind?" } });
  await call("PUT", `/live/like/${mine}`, { cookie: half1, body: { on: true } });
  const seen = await call("GET", "/live", { cookie: half1 }); assert.equal(seen.body.live[0].questions[0].likes, 1); assert.ok(!JSON.stringify(seen.body).includes("Lead ILDFULL"));
  await call("POST", `/oc/live/question/${mine}`, { cookie: oc, body: { state: "hidden" } });
  assert.equal((await call("GET", "/live", { cookie: half1 })).body.live[0].questions.length, 0);
  assert.equal((await call("POST", "/oc/live", { cookie: full, body: {} })).status, 403);
});
test("import: preview changes nothing, then rooms are assigned and replace the old one", async () => {
  const rows = [{ email: "FULL@x.test", kind: "room", group: "Room 401", leader: true }, { email: "ghost@x.test", kind: "room", group: "Room 401" }];
  const p = (await call("POST", "/oc/import", { cookie: oc, body: { rows, preview: true } })).body;
  assert.equal(p.ok, 1); assert.deepEqual(p.unknown, ["ghost@x.test"]); assert.equal((await boot(full)).groups.filter((g) => g.kind === "room").length, 0);
  await call("POST", "/oc/import", { cookie: oc, body: { rows } });
  await call("POST", "/oc/import", { cookie: oc, body: { rows: [{ ...rows[0], group: "Room 402" }] } });
  const rooms = (await boot(full)).groups.filter((g) => g.kind === "room"); assert.deepEqual(rooms.map((g) => g.name), ["Room 402"]); assert.equal(rooms[0].isLeader, true);
  await call("PUT", "/oc/groups/room-room-402", { cookie: oc, body: { name: "Room 402", meta: { State: "Ready" } } });
  assert.equal((await boot(full)).groups.find((g) => g.kind === "room")!.meta.State, "Ready");
});
test("duties: only an admin OC account can give them", async () => {
  const id = (await db.query("INSERT INTO participants (name,email,committee,kind,pass_token,hello_token) VALUES ('OC Helper','oc-helper@example.com','OC','oc','tok-och-p-123456789012','tok-och-h-123456789012') RETURNING id")).rows[0].id;
  const ocHelper = await signIn("oc-helper@example.com");
  const give = (cookie: string, person: string, duties: string[]) => call("PUT", `/oc/people/${person}/duties`, { cookie, body: { duties } });
  assert.equal((await give(oc, id, ["scan", "people"])).status, 403);
  assert.equal((await give(owner, id, ["scan", "people"])).status, 200);
  assert.equal((await call("GET", "/oc/people", { cookie: ocHelper })).status, 200);
  assert.equal((await give(ocHelper, (await boot(half1)).person.id, ["people"])).status, 403);
  await give(owner, id, []);
  assert.equal((await call("GET", "/oc/people", { cookie: ocHelper })).status, 403);
});
test("run sheet tasks can be added, ticked and removed", async () => {
  const id = crypto.randomUUID();
  await call("PUT", `/oc/tasks/${id}`, { cookie: oc, body: { title: "Open the hall", team: "Logistics", dueAt: T } });
  await call("POST", `/oc/tasks/${id}`, { cookie: oc, body: { done: true } });
  assert.equal((await call("GET", "/oc/tasks", { cookie: oc })).body.tasks[0].doneBy, "dele");
  await call("DELETE", `/oc/tasks/${id}`, { cookie: oc });
  assert.equal((await call("GET", "/oc/tasks", { cookie: oc })).body.tasks.length, 0);
});
test("agenda: a session can be added and edited, with a version each time", async () => {
  const v = (await boot(full)).version, at0 = at("2027-01-28", "21:00");
  const save = (id: string, version: number, o = {}) => call("PUT", `/oc/agenda/items/${id}`, { cookie: oc, body: { version, title: "Tea", place: "Foyer", kind: "break", startsAt: at0, endsAt: at0 + 900_000, audience: ["all"], ...o } });
  assert.equal((await save("tea", v)).body.version, v + 1);
  assert.equal((await save("tea", v)).status, 409);
  assert.equal((await save("tea", v + 1, { endsAt: at0 })).status, 400);
  assert.equal((await save("tea", v + 1, { wear: "Something warm" })).status, 200);
  assert.equal((await boot(full)).items.find((i) => i.id === "tea")!.wear, "Something warm");
});
test("push: only real push services are accepted", async () => {
  const put = (endpoint: string) => call("PUT", "/push", { cookie: full, body: { endpoint, p256dh: "k", auth: "a" } });
  for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.test/x", "https://user@evil.test/"]) assert.equal((await put(bad)).status, 400, bad);
  assert.equal((await put("https://fcm.googleapis.com/fcm/send/abc")).status, 200);
});
