/* The onsite OC screens: every duty refusal, repeated ids, races, limits and the rules of the operations release. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import webpush from "web-push";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { COOKIE } from "../src/platform/http.ts";
import { createPush, type Note, type Push } from "../src/platform/push.ts";
import { careAlert } from "../src/modules/care.ts";
import { runJobs } from "../src/modules/jobs.ts";
import { postMessage } from "../src/modules/messages.ts";
import { csv } from "../src/modules/records.ts";
import { at } from "../../shared/conference.ts";
import { pinOf } from "../../shared/maps.ts";
import { calendar } from "../../web/src/lib/ics.ts";
import { keepsakePage } from "../../web/src/lib/keepfile.ts";
import { judge } from "../../shared/verdict.ts";
import type { Checkpoint, Roster, RosterEntry } from "../../shared/types.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `octest_site_${tag}`, "public", 2), db: Db = createDb(url, `octest_${tag}`, site.schema);
const codes = new Map<string, string>();
const D1 = "2027-01-27", D2 = "2027-01-28", D4 = "2027-01-30";
const T = at(D2, "08:20");
let base = "", server: ReturnType<typeof createApp>;

const call = async (method: string, path: string, cookie = "", body?: unknown, now = T) => {
  const res = await fetch(`${base}/api/app${path}`, {
    method, headers: { "X-Demo-Now": String(now), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  const text = await res.text(), json = res.headers.get("content-type")?.includes("json");
  return { status: res.status, body: (text && json ? JSON.parse(text) : null) as any, text, headers: res.headers };
};
const uid = () => crypto.randomUUID();
let n = 0;
type Who = { id: string; cookie: string; email: string; pass: string };
async function add(kind: string, o: { duties?: string[]; half?: string; diet?: string; committee?: string; groups?: string[]; leader?: string[] } = {}): Promise<Who> {
  const k = ++n, email = `p${k}@example.com`, token = `t-${tag}-${k}`, pass = `pass-${tag}-${k}`;
  const id = (await db.query("INSERT INTO participants (name,email,committee,kind,half,diet,duties,pass_token,hello_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
    [`Person ${k}`, email, o.committee ?? "Hanoi", kind, o.half ?? null, o.diet ?? null, o.duties ?? [], pass, `hello-${tag}-${k}`])).rows[0].id;
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date(at("2027-03-01", "00:00"))]);
  for (const g of o.groups ?? []) await db.query("INSERT INTO group_members VALUES ($1,$2,false)", [g, id]);
  for (const g of o.leader ?? []) await db.query("INSERT INTO group_members VALUES ($1,$2,true)", [g, id]);
  return { id, email, pass, cookie: `${COOKIE}=${token}` };
}
const oc = (duty: string) => add("oc", { duties: [duty] });
const item = (id: string, date: string, time: string, kind = "plenary", audience = ["all"]) =>
  db.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,place,kind,audience,late_after_min) VALUES ($1,$2,$3,$4,'Hall',$5,$6,$7)", [id, new Date(at(date, time)), new Date(at(date, time) + 3600_000), `Title ${id}`, kind, audience, kind === "meal" ? null : 10]);
const scan = (who: Who, checkpoint: string, person: Who, o: { id?: string; reason?: string; now?: number } = {}) =>
  call("POST", "/oc/scans", who.cookie, { device: "d1", scans: [{ id: o.id ?? uid(), device: "d1", checkpoint, personId: person.id, at: o.now ?? T, verdict: "ok", reason: o.reason }] }, o.now ?? T);
const count = async (sql: string, v: unknown[] = []) => (await db.query(`SELECT count(*) AS n FROM ${sql}`, v)).rows[0].n as number;
const fakePush = () => { const notes: Note[] = []; return { notes, push: { publicKey: null, send: (x: Note) => void notes.push(x) } as Push }; };

let admin: Who, people: Who, scanner: Who, logistics: Who, care: Who, agenda: Who, messages: Who, stage: Who, plain: Who, delegate: Who, other: Who;
before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, fileURLToPath(new URL("../migrations", import.meta.url)));
  await db.query(`INSERT INTO groups (id,kind,name,capacity) VALUES ('room-1','room','Room 1',4), ('room-2','room','Room 2',2),
    ('bus-1','bus_out','Bus 1',40), ('bus-2','bus_out','Bus 2',2), ('bus-3','bus_out','Bus 3',40), ('track-a','track','A',NULL)`);
  [admin, people, scanner, logistics, care, agenda, messages, stage] = [await oc("admin"), await oc("people"), await oc("scan"), await oc("logistics"), await oc("care"), await oc("agenda"), await oc("messages"), await oc("stage")];
  plain = await add("oc");
  delegate = await add("delegate", { diet: "Vegetarian", leader: ["room-1"], groups: ["track-a"] });
  other = await add("delegate", { diet: "SECRET-DIET", groups: ["room-1", "bus-1"] });
  await item("morning", D2, "08:30"); await item("lunch", D2, "12:00", "meal"); await item("party", D2, "19:30", "evening", ["track-a"]); await item("day4", D4, "10:00"); await item("lunch4", D4, "12:00", "meal");
  await db.query("INSERT INTO breakfast_days VALUES ($1,$2,$3,'{Pho,Rice}'), ($4,$2,$3,'{Pho,Rice}')", [D4, new Date(at(D2, "08:00")), new Date(at(D2, "12:00")), D2]);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async (e, c) => void codes.set(e, c), checkOc: async (u, p) => (p === "right" ? { name: u, role: "dele" } : null) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("every OC route refuses a delegate and an OC member without the duty", async () => {
  const id = uid();
  const routes: [string, string][] = [
    ["GET", "/oc/overview"], ["GET", "/oc/people"], ["GET", `/oc/people/${id}`], ["GET", "/oc/people/find?pass=x"], ["POST", "/oc/people"], ["PATCH", `/oc/people/${id}`],
    ["POST", `/oc/people/${id}/withdraw`], ["POST", `/oc/people/${id}/restore`], ["POST", `/oc/people/${id}/replace-qr`], ["POST", `/oc/people/${id}/presence`],
    ["POST", `/oc/people/${id}/exceptions`], ["DELETE", `/oc/people/${id}/exceptions/${id}`], ["PUT", `/oc/people/${id}/travel`], ["PUT", `/oc/people/${id}/buddy`], ["GET", "/oc/guests"], ["GET", "/oc/desk"], ["POST", "/oc/checkins/undo"], ["GET", "/oc/rooms"],
    ["POST", "/oc/rooms/room-1"], ["POST", "/oc/rooms/room-1/key"], ["POST", "/oc/rooms/room-1/checkout"], ["POST", "/oc/unlisted"], ["GET", "/oc/unlisted"], ["POST", `/oc/unlisted/${id}`],
    ["POST", "/oc/devices"], ["GET", "/oc/buses"], ["POST", "/oc/buses/bus-1"], ["POST", "/oc/groups/bus-1/move"], ["POST", "/oc/groups/bus-1/leader"], ["GET", "/me/shift"], ["GET", "/oc/shifts"],
    ["PUT", `/oc/shifts/${id}`], ["DELETE", `/oc/shifts/${id}`], ["POST", "/oc/shifts/import"], ["GET", "/oc/messages"], ["POST", "/oc/messages"], ["POST", "/oc/messages/1/cancel"],
    ["GET", "/oc/help"], ["GET", `/oc/help/${id}/photo`], ["GET", "/oc/maps"], ["PUT", `/oc/maps/${id}`], ["DELETE", `/oc/maps/${id}`], ["POST", `/oc/help/${id}`], ["GET", "/oc/incidents"], ["POST", "/oc/incidents"], ["POST", `/oc/incidents/${id}/notes`], ["POST", "/oc/agenda/import"],
    ["PUT", "/oc/agenda/items/morning"], ["DELETE", "/oc/agenda/items/morning"], ["GET", "/oc/meals"], ["POST", "/oc/meals/lunch"], ["PUT", `/oc/breakfast/${D2}`],
    ["POST", `/oc/breakfast/${D2}/order`], ["POST", `/oc/breakfast/${D2}/release`], ["GET", "/oc/lists/rooms"], ["GET", "/oc/attention"], ["GET", "/oc/settings"], ["PUT", "/oc/contacts"], ["GET", "/oc/audit"], ["GET", "/oc/export/people"], ["POST", "/oc/privacy/erase"]
  ];
  for (const [method, path] of routes) assert.equal((await call(method, path, other.cookie)).status, 403, `delegate ${method} ${path}`);
  const open = ["/me/shift", "/oc/shifts", "/oc/attention"];
  for (const [method, path] of routes) if (!open.includes(path)) assert.equal((await call(method, path, plain.cookie)).status, 403, `no duty ${method} ${path}`);
  for (const path of open) assert.equal((await call("GET", path, plain.cookie)).status, 200, path);
  for (const [method, path] of routes) assert.equal((await call(method, path)).status, 401, `signed out ${method} ${path}`);
});

test("overview: personal data only for the duty that acts on it", async () => {
  await db.query("INSERT INTO help_requests (id,participant_id,category,body,at) VALUES ($1,$2,'other','SECRET-HELP',$3)", [uid(), delegate.id, new Date(T)]);
  await db.query("INSERT INTO feedback VALUES ($1,$2,3,3,3,'SECRET-FEEDBACK',$3)", [D1, delegate.id, new Date(T)]);
  const get = async (w: Who) => (await call("GET", "/oc/overview", w.cookie)).body;
  for (const w of [agenda, messages, stage, logistics]) {
    const o = await get(w);
    assert.ok(o.items.length);
    assert.deepEqual([o.help, o.feedback, o.log, o.conflicts], [[], [], [], []]);
  }
  assert.ok((await get(care)).help.length);
  assert.ok((await get(care)).feedback.length);
  assert.ok((await get(admin)).log.length >= 0);
  assert.deepEqual((await get(admin)).help, []);
  await db.query("DELETE FROM help_requests");
});

test("1. one exception changes agenda, expectation and breakfast everywhere", async () => {
  const half = await add("delegate", { half: "half1" });
  const lunch4 = async () => (await call("GET", "/oc/meals", logistics.cookie)).body.meals.find((m: any) => m.itemId === "lunch4").expected;
  const eligible = async () => (await call("GET", "/oc/meals", logistics.cookie)).body.breakfast.find((b: any) => b.day === D4).eligible;
  const mine = async () => (await call("GET", "/bootstrap", half.cookie)).body.items.find((i: any) => i.id === "day4").mine;
  const [a, b] = [await lunch4(), await eligible()];
  assert.equal(await mine(), false);
  const stay = { id: uid(), kind: "stay", day: D4, allow: true, reason: "Approved to stay" }, breakfast = { id: uid(), kind: "breakfast", day: D4, allow: true, reason: "Approved breakfast" };
  for (const body of [stay, stay, breakfast]) assert.equal((await call("POST", `/oc/people/${half.id}/exceptions`, people.cookie, body)).status, 200);
  assert.equal(await count("stay_exceptions WHERE participant_id=$1", [half.id]), 2);
  assert.deepEqual([await mine(), await lunch4(), await eligible()], [true, a + 1, b + 1]);
  const roster = (await call("GET", "/oc/roster/session:day4", scanner.cookie)).body;
  assert.ok(JSON.stringify(roster).includes(half.id));
  assert.equal((await call("DELETE", `/oc/people/${half.id}/exceptions/${stay.id}`, people.cookie)).status, 200);
  assert.deepEqual([await mine(), await lunch4()], [false, a]);
  assert.equal((await call("POST", `/oc/people/${half.id}/exceptions`, people.cookie, { ...stay, id: uid(), day: "2027-02-01" })).status, 400);
});

test("2. left and away: not expected or not missing, and it can be undone with a reason", async () => {
  const p = await add("delegate", { groups: ["bus-3", "room-2"] });
  const lunch = async () => (await call("GET", "/oc/meals", logistics.cookie)).body.meals.find((m: any) => m.itemId === "lunch").expected;
  const bus = async () => (await call("GET", "/oc/buses", logistics.cookie)).body.buses.find((b: any) => b.id === "bus-3");
  const set = (state: string, reason?: string) => call("POST", `/oc/people/${p.id}/presence`, people.cookie, { state, reason });
  const before = await lunch();
  assert.equal((await set("away")).status, 400);
  assert.equal((await set("away", "At the clinic")).status, 200);
  assert.deepEqual([await lunch(), (await bus()).expected, (await bus()).missing.length], [before, 1, 0]);
  assert.equal((await call("POST", "/oc/rooms/room-2/checkout", scanner.cookie, { personIds: [p.id], keyBack: true, luggageTaken: true })).status, 200);
  assert.deepEqual([await lunch(), (await bus()).expected], [before - 1, 0]);
  assert.equal((await set("here")).status, 400);
  assert.equal((await set("here", "Came back")).status, 200);
  assert.equal(await lunch(), before);
});

test("3. a replaced pass is refused at once; withdraw ends sessions and push", async () => {
  const p = await add("delegate");
  await db.query("INSERT INTO push_subscriptions (endpoint,participant_id,p256dh,auth) VALUES ($1,$2,'k','a')", [`https://fcm.googleapis.com/${uid()}`, p.id]);
  const hashes = async () => JSON.stringify((await call("GET", "/oc/roster/arrival", scanner.cookie)).body);
  const before = await hashes();
  assert.equal((await call("GET", `/oc/people/find?pass=${p.pass}`, scanner.cookie)).body.person.id, p.id);
  assert.equal((await call("POST", `/oc/people/${p.id}/replace-qr`, people.cookie, { reason: "Lost phone" })).status, 200);
  assert.equal((await call("GET", `/oc/people/find?pass=${p.pass}`, scanner.cookie)).status, 404);
  assert.notEqual(await hashes(), before);
  assert.equal((await call("POST", `/oc/people/${p.id}/withdraw`, people.cookie, { reason: "Cancelled" })).status, 200);
  assert.equal((await call("GET", "/bootstrap", p.cookie)).status, 401);
  assert.equal(await count("push_subscriptions WHERE participant_id=$1", [p.id]), 0);
  const list = async (q: string) => (await call("GET", `/oc/people${q}`, people.cookie)).body.people.map((x: any) => x.id);
  assert.ok(!(await list("")).includes(p.id));
  assert.ok((await list("?withdrawn=1")).includes(p.id));
  assert.equal((await call("POST", `/oc/people/${p.id}/restore`, people.cookie, { reason: "Mistake" })).status, 200);
  assert.ok((await list("")).includes(p.id));
});

test("people: add once, correct, allow empty values, and do not take over an account with duties", async () => {
  const body = { id: uid(), name: "Hand Added", email: "hand@example.com", committee: "Hue", kind: "delegate", reason: "Paid at the desk" };
  const both = await Promise.all([call("POST", "/oc/people", people.cookie, body), call("POST", "/oc/people", people.cookie, body)]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  assert.equal(await count("participants WHERE email='hand@example.com'"), 1);
  assert.equal((await call("POST", "/oc/people", people.cookie, { ...body, id: uid() })).body.error, "email_taken");
  assert.equal((await call("PATCH", `/oc/people/${body.id}`, people.cookie, { half: "half1", diet: "No pork", country: "Japan", reason: "Asked" })).status, 200);
  assert.equal((await call("PATCH", `/oc/people/${body.id}`, people.cookie, { half: null, diet: null, country: null, reason: "Back" })).status, 200);
  const d = (await call("GET", `/oc/people/${body.id}`, people.cookie)).body;
  assert.deepEqual([d.half, d.diet, d.country, d.manual, d.presence], [null, null, null, true, "expected"]);
  assert.equal((await call("PATCH", `/oc/people/${admin.id}`, people.cookie, { email: "mine@example.com", reason: "Takeover" })).status, 403);
});

test("4. undo keeps the scan record and a late delivery does not bring the check-in back", async () => {
  const p = await add("delegate"), id = uid();
  assert.equal((await scan(scanner, "arrival", p, { id })).status, 200);
  const undo = { checkpoint: "arrival", personId: p.id, reason: "Wrong person" };
  assert.equal((await call("POST", "/oc/checkins/undo", scanner.cookie, undo)).body.undone, true);
  assert.equal((await call("POST", "/oc/checkins/undo", scanner.cookie, undo)).body.undone, false);
  assert.equal((await db.query("SELECT state FROM participants WHERE id=$1", [p.id])).rows[0].state, "ACTIVE");
  await scan(scanner, "arrival", p, { id });
  assert.equal(await count("checkins WHERE participant_id=$1", [p.id]), 0);
  assert.equal(await count("scans WHERE id=$1 AND undone_at IS NOT NULL AND undo_reason='Wrong person'", [id]), 1);
});

test("checkpoints say where and when", async () => {
  const list = (await call("GET", "/oc/checkpoints", scanner.cookie)).body.checkpoints;
  const of = (id: string) => list.find((c: any) => c.id === id);
  assert.deepEqual([of("session:morning").place, of("session:morning").startsAt], ["Hall", at(D2, "08:30")]);
  assert.deepEqual([of("arrival").place, of("arrival").startsAt, of("bus:bus-1").startsAt], [null, null, null]);
});

test("the dining room has a gate for each meal: everybody once, nobody late, breakfast only by its order", async () => {
  await item("early", D2, "07:00", "meal");
  try {
    const list = (await call("GET", "/oc/checkpoints", scanner.cookie)).body.checkpoints, of = (id: string) => list.find((c: Checkpoint) => c.id === id);
    assert.deepEqual([of("session:lunch").startsAt, of("session:lunch").lateAt, of("session:lunch").once], [at(D2, "12:00"), null, true]);
    assert.equal(of("session:early"), undefined);
    assert.deepEqual([of(`breakfast:${D2}`).startsAt, of(`breakfast:${D2}`).place], [at(D2, "07:00"), "Hall"]);
    const p = await add("delegate"), now = at(D2, "12:50"), entry = async () => (await call("GET", "/oc/roster/session:lunch", scanner.cookie, undefined, now)).body.people.find((x: RosterEntry) => x.id === p.id);
    assert.deepEqual([(await entry()).expected, (await entry()).doneAt], [true, null]);
    for (const later of [0, 60_000]) assert.equal((await scan(scanner, "session:lunch", p, { now: now + later })).body.results[0].status, "stored");
    assert.equal((await entry()).doneAt, now);
    assert.equal(await count("checkins WHERE checkpoint='session:lunch' AND participant_id=$1 AND NOT late", [p.id]), 1);
  } finally { await db.query("DELETE FROM agenda_items WHERE id='early'"); }
});

test("a gate id with a colon opens the same list when the app encodes it", async () => {
  const r = await call("GET", `/oc/roster/${encodeURIComponent("bus:bus-1")}`, scanner.cookie);
  assert.equal(r.status, 200); assert.equal(r.body.checkpoint.id, "bus:bus-1");
  assert.equal((await call("GET", "/oc/roster/bus:bus-1", scanner.cookie)).status, 200);
});

test("only an admin makes a sign-in code for somebody with duties", async () => {
  const code = (who: Who, p: Who) => call("POST", "/oc/activation", who.cookie, { personId: p.id });
  assert.equal((await code(people, admin)).status, 403);
  assert.equal((await code(people, scanner)).status, 403);
  assert.equal((await code(people, delegate)).status, 200);
  assert.equal((await code(admin, scanner)).status, 200);
});

test("5. an unlisted person at an evening item needs people or admin and a reason", async () => {
  const p = await add("delegate");
  const refused = await scan(scanner, "session:party", p, { reason: "Friend" });
  assert.equal(await count("checkins WHERE checkpoint='session:party' AND participant_id=$1", [p.id]), 0, JSON.stringify(refused.body));
  const boss = await add("oc", { duties: ["scan", "people"] });
  await scan(boss, "session:party", p);
  assert.equal(await count("checkins WHERE checkpoint='session:party' AND participant_id=$1", [p.id]), 0);
  await scan(boss, "session:party", p, { reason: "Invited by the chair" });
  assert.equal(await count("checkins WHERE checkpoint='session:party' AND participant_id=$1", [p.id]), 1);
  const walkIn = { id: uid(), checkpoint: "session:party", name: "Guest", committee: "Hue", at: T };
  assert.equal((await call("POST", "/oc/unlisted", scanner.cookie, walkIn)).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/oc/unlisted", boss.cookie, { ...walkIn, note: "Invited" })).status, 200);
  assert.equal(await count("unlisted WHERE id=$1", [walkIn.id]), 1);
});

test("6. a bus leader scans only the own bus; departed lists the missing; cancelled needs a note and only drafts", async () => {
  const leader = await add("faci", { groups: ["bus-1"] });
  assert.equal((await scan(leader, "bus:bus-1", other)).status, 200);
  assert.equal(await count("checkins WHERE checkpoint='bus:bus-1' AND participant_id=$1", [other.id]), 1);
  assert.equal((await call("GET", "/oc/roster/bus:bus-2", leader.cookie)).status, 403);
  assert.equal((await call("GET", "/oc/roster/arrival", leader.cookie)).status, 403);
  assert.equal((await call("POST", "/me/bus/bus-1/report", leader.cookie, { count: 2 })).status, 200);
  assert.equal((await call("POST", "/me/bus/bus-2/report", leader.cookie, { count: 2 })).status, 403);
  const departed = (await call("POST", "/oc/buses/bus-1", logistics.cookie, { state: "departed" })).body;
  assert.deepEqual(departed.missing.map((m: any) => m.id), [leader.id]);
  assert.equal((await call("POST", "/oc/buses/bus-1", logistics.cookie, { state: "cancelled" })).status, 400);
  const sent = await count("messages");
  const cancelled = (await call("POST", "/oc/buses/bus-1", logistics.cookie, { state: "cancelled", note: "Engine fault" })).body;
  assert.equal(cancelled.draft.ack, true);
  assert.equal(await count("messages"), sent);
});

test("7. two parallel moves never overfill a bus", async () => {
  const riders = [await add("delegate", { groups: ["bus-3"] }), await add("delegate", { groups: ["bus-3"] }), await add("delegate", { groups: ["bus-3"] })];
  const move = (ids: string[], extra = {}) => call("POST", "/oc/groups/bus-3/move", logistics.cookie, { personIds: ids, to: "bus-2", reason: "Balance", ...extra });
  assert.deepEqual((await move([riders[0].id], { preview: true })).body, { moved: 1, full: false });
  const results = await Promise.all([move([riders[0].id, riders[1].id]), move([riders[2].id, riders[1].id])]);
  assert.equal(results.filter((r) => r.body.moved === 2).length, 1);
  assert.equal(await count("group_members WHERE group_id='bus-2'"), 2);
});

test("8. shifts: no overlap, end after start, one reminder even with two runners", async () => {
  const who = await add("oc"), start = at(D2, "14:00");
  const shift = (from: number, to: number) => ({ station: "Gate", place: "Main gate", role: "Scanner", startsAt: from, endsAt: to, personId: who.id, backupId: null, brief: "" });
  assert.equal((await call("PUT", `/oc/shifts/${uid()}`, admin.cookie, shift(start, start))).status, 400);
  const both = await Promise.all([call("PUT", `/oc/shifts/${uid()}`, admin.cookie, shift(start, start + 3600_000)), call("PUT", `/oc/shifts/${uid()}`, admin.cookie, shift(start + 60_000, start + 7200_000))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const row = { station: "Desk", place: "Lobby", role: "Help", email: who.email, startsAt: `${D2} 14:30`, endsAt: `${D2} 15:30` };
  const bad = await call("POST", "/oc/shifts/import", admin.cookie, { rows: [row, { ...row, email: "nobody@example.com" }], preview: false });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body.errors.map((e: any) => e.row), [1, 2]);
  const starts = +(await db.query("SELECT starts_at FROM shifts WHERE person_id=$1", [who.id])).rows[0].starts_at;
  const { notes, push } = fakePush();
  await Promise.all([runJobs(db, push, starts - 9 * 60_000), runJobs(db, push, starts - 9 * 60_000)]);
  await runJobs(db, push, starts - 8 * 60_000);
  assert.equal(notes.filter((x) => x.audience.includes(`person:${who.id}`)).length, 1);
  assert.equal((await call("GET", "/me/shift", who.cookie)).body.shifts.length, 1);
});

test("8b. agenda reminders: once, 15 minutes before, never at night, grouped by topic, topics can be switched off", async () => {
  await item("remind-meal", D4, "12:00", "meal", ["all"]);
  const start = at(D4, "12:00"), { notes, push } = fakePush();
  await runJobs(db, push, start - 20 * 60_000);
  assert.equal(notes.filter((x) => x.title.startsWith("Title remind-meal")).length, 0);
  await Promise.all([runJobs(db, push, start - 14 * 60_000), runJobs(db, push, start - 14 * 60_000)]);
  await runJobs(db, push, start - 13 * 60_000);
  const sent = notes.filter((x) => x.title.startsWith("Title remind-meal"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].topic, "meal");
  await item("remind-night", D4, "23:30", "plenary", ["all"]);
  const night = fakePush();
  await runJobs(db, night.push, at(D4, "23:20"));
  assert.equal(night.notes.filter((x) => x.title.startsWith("Title remind-night")).length, 0);
  assert.equal((await call("PUT", "/notify", delegate.cookie, { off: ["bogus"] })).status, 400);
  assert.deepEqual((await call("PUT", "/notify", delegate.cookie, { off: ["meal", "meal"] })).body.off, ["meal"]);
  assert.deepEqual((await call("GET", "/notify", delegate.cookie)).body.off, ["meal"]);
});

test("8c. a topic that is switched off does not reach that phone; urgent news and plan changes always do", async (t) => {
  const got: { who: string; title: string; tag?: string }[] = [];
  t.mock.method(webpush, "sendNotification", async (s: { endpoint: string }, payload: string) => { const m = JSON.parse(payload); got.push({ who: s.endpoint, title: m.title, tag: m.tag }); return {}; });
  for (const [name, p] of [["off", delegate], ["on", other]] as const) await db.query("INSERT INTO push_subscriptions (endpoint, participant_id, p256dh, auth) VALUES ($1,$2,'k','a')", [name, p.id]);
  const push = createPush(db, { publicKey: "pub", privateKey: "priv", subject: "mailto:test@example.com" });
  const audience = [`person:${delegate.id}`, `person:${other.id}`];
  /* Both phones are in one batch, so once "on" has the note, "off" has it too or never gets it. */
  const phones = async (title: string) => {
    for (let i = 0; i < 200 && !got.some((g) => g.title === title && g.who === "on"); i++) await new Promise((r) => setTimeout(r, 10));
    return got.filter((g) => g.title === title).map((g) => g.who).sort();
  };
  const message = async (title: string, more: object = {}) => { const m = await postMessage(db, { title, body: "Text", audience, author: "Test", ...more }, T, null); push.send(m.note!); return phones(title); };
  assert.equal((await call("PUT", "/notify", delegate.cookie, { off: ["meal", "news"] })).status, 200);
  push.send({ title: "Dinner", body: "", audience, link: "/agenda", topic: "meal" });
  assert.deepEqual(await phones("Dinner"), ["on"]);
  push.send({ title: "Plenary", body: "", audience, link: "/agenda", topic: "session" });
  assert.deepEqual(await phones("Plenary"), ["off", "on"]);
  assert.deepEqual(await message("Plain news"), ["on"]);
  assert.deepEqual(await message("Breakfast", { link: `/breakfast/${D4}` }), ["on"]);
  assert.deepEqual(await message("Urgent news", { urgent: true }), ["off", "on"]);
  assert.deepEqual(await message("Please confirm", { ack: true }), ["off", "on"]);
  assert.deepEqual(await message("New time", { link: "/agenda/lunch" }), ["off", "on"]);
  /* Reminders of one topic replace each other on the phone; news never does. */
  assert.equal(got.find((g) => g.title === "Plenary")!.tag, "session");
  assert.equal(got.find((g) => g.title === "Plain news")!.tag, undefined);
  assert.equal((await call("PUT", "/notify", delegate.cookie, { off: [] })).status, 200);
  await db.query("DELETE FROM push_subscriptions WHERE endpoint IN ('off','on')");
  await db.query("DELETE FROM messages WHERE author='Test'");
});

test("9. messages wait out the quiet hours, urgent goes at once, cancel and seen", async () => {
  const night = at(D2, "23:00"), morning = at("2027-01-29", "06:30");
  const post = (body: object, now = night) => call("POST", "/oc/messages", messages.cookie, { title: "Note", body: "Read this", audience: [`person:${delegate.id}`], ...body }, now);
  const seenBy = async (now: number) => (await call("GET", "/bootstrap", delegate.cookie, undefined, now)).body.messages.map((m: any) => m.title);
  assert.equal((await post({ preview: true })).body.quiet, true);
  const later = (await post({ title: "Later", ack: true })).body;
  assert.equal(later.state, "scheduled");
  assert.equal((await post({ title: "Later", ack: true })).body.id, later.id);
  assert.equal((await post({ title: "Now", urgent: true })).body.state, "sent");
  assert.ok(!(await seenBy(night)).includes("Later"));
  const { notes, push } = fakePush();
  await Promise.all([runJobs(db, push, morning), runJobs(db, push, morning)]);
  assert.equal(notes.filter((x) => x.title === "Later").length, 1);
  assert.ok((await seenBy(morning)).includes("Later"));
  const listed = async () => (await call("GET", "/oc/messages", messages.cookie, undefined, morning)).body.messages.find((m: any) => m.id === later.id);
  assert.deepEqual((await listed()).notSeen.map((p: any) => p.id), [delegate.id]);
  assert.equal((await call("POST", `/me/messages/${later.id}/seen`, delegate.cookie, {}, morning)).status, 200);
  assert.deepEqual((await listed()).notSeen, []);
  assert.equal((await call("POST", `/me/messages/${later.id}/seen`, other.cookie, {}, morning)).status, 404);
  assert.equal((await call("POST", `/oc/messages/${later.id}/cancel`, messages.cookie, {}, morning)).status, 409);
  const next = (await post({ title: "Race" })).body;
  const [cancel] = await Promise.all([call("POST", `/oc/messages/${next.id}/cancel`, messages.cookie, {}, morning), runJobs(db, push, morning)]);
  const state = (await db.query("SELECT state FROM messages WHERE id=$1", [next.id])).rows[0].state;
  assert.equal(state, cancel.status === 200 ? "cancelled" : "sent");
  assert.equal(notes.filter((x) => x.title === "Race").length, state === "sent" ? 1 : 0);
});

test("10. help: one person takes it, anyone in care can free it, health alerts at once, reopen counts", async () => {
  const id = uid();
  assert.equal((await call("PUT", `/requests/${id}`, delegate.cookie, { category: "health", text: "I feel dizzy" })).status, 200);
  const care2 = await oc("care");
  const take = (w: Who) => call("POST", `/oc/help/${id}`, w.cookie, { action: "take" });
  const results = await Promise.all([take(care), take(care2)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const loser = results[0].status === 409 ? care : care2, holder = loser === care ? care2 : care;
  assert.equal((await call("POST", `/oc/help/${id}`, loser.cookie, { action: "answer", text: "Coming" })).status, 409);
  assert.equal((await call("POST", `/oc/help/${id}`, loser.cookie, { action: "release" })).status, 200);
  const log = (await db.query("SELECT detail FROM audit WHERE action='help_release' AND target=$1", [id])).rows[0];
  assert.ok(log.detail.heldBy && holder.id);
  assert.equal((await call("POST", `/oc/help/${id}`, loser.cookie, { action: "answer", text: "Coming" })).status, 200);
  assert.equal((await call("POST", `/me/help/${id}/reopen`, delegate.cookie, { text: "Still dizzy" })).status, 200);
  assert.equal((await call("POST", `/me/help/${id}/reopen`, other.cookie, { text: "Not mine" })).status, 404);
  assert.equal((await call("GET", "/oc/help", care.cookie)).body.requests.find((h: any) => h.id === id).reopened, 1);
  const { notes, push } = fakePush();
  await careAlert(db, push, "health");
  /* Fear and a reported message stand with health, above an older question about a room. */
  await call("PUT", `/requests/${uid()}`, delegate.cookie, { category: "other", text: "No towel" });
  await call("PUT", `/requests/${uid()}`, delegate.cookie, { category: "safety", text: "I do not feel safe" });
  const queueNow = (await call("GET", "/oc/help", care.cookie)).body.requests;
  /* The clock stands still, so the two urgent requests have the same time and either may come first. */
  const safety = queueNow.find((h: any) => h.category === "safety"), towel = queueNow.findIndex((h: any) => h.body === "No towel");
  assert.equal(safety.team, "safety");
  for (const urgent of [safety.id, id]) { const place = queueNow.findIndex((h: any) => h.id === urgent); assert.ok(place >= 0 && place < towel, "urgent stands above the towel"); }
  assert.equal((await call("POST", `/oc/help/${safety.id}`, care.cookie, { action: "take" })).status, 200);
  assert.equal((await call("GET", "/bootstrap", delegate.cookie)).body.requests.find((h: any) => h.id === safety.id).state, "taken");
  assert.ok(notes[0].audience.includes(`person:${care.id}`) && notes[0].audience.includes(`person:${admin.id}`));
  const inc = { id: uid(), kind: "health", severity: "low", title: "Dizzy", place: "Hall", personId: delegate.id, note: "Resting" };
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/oc/incidents", care.cookie, inc)).status, 200);
  assert.equal(await count("incidents WHERE id=$1", [inc.id]), 1);
});

test("11. agenda: a meal change needs the vendor, import shows a diff, delete and rollback make versions", async () => {
  const version = async () => (await call("GET", "/oc/overview", agenda.cookie)).body.version;
  const lunch = { startsAt: at(D2, "12:30"), endsAt: at(D2, "13:30"), title: "Title lunch", place: "Hall", kind: "meal", audience: ["all"], reason: "Kitchen is late", version: await version() };
  assert.equal((await call("PUT", "/oc/agenda/items/lunch", agenda.cookie, { ...lunch, notify: true })).body.error, "vendor_required");
  assert.equal((await call("PUT", "/oc/agenda/items/lunch", agenda.cookie, { ...lunch, notify: true, vendor: "told" })).status, 200);
  const items = (await call("GET", "/oc/overview", agenda.cookie)).body.items;
  const rows = items.map((i: any) => ({ id: i.id, startsAt: i.startsAt, endsAt: i.endsAt, title: i.id === "morning" ? "Opening" : i.title, place: i.place, kind: i.kind, audience: i.audience, lateAfter: i.lateAfter }));
  const preview = (await call("POST", "/oc/agenda/import", agenda.cookie, { items: rows, preview: true, version: await version() })).body;
  assert.deepEqual(preview.diff.changed.map((c: any) => c.id), ["morning"]);
  assert.equal((await call("DELETE", "/oc/agenda/items/day4", agenda.cookie, { version: await version() })).status, 400);
  const before = await version();
  assert.equal((await call("DELETE", "/oc/agenda/items/day4", agenda.cookie, { version: before, reason: "Dropped" })).status, 200);
  assert.ok((await version()) > before);
  await db.query("ALTER TABLE agenda_items ADD COLUMN later_column text DEFAULT 'kept'");
  assert.equal((await call("POST", "/oc/agenda/rollback", agenda.cookie, { version: await version(), current: await version(), reason: "Put it back" })).status, 200);
  assert.equal(await count("agenda_items WHERE id='day4' AND later_column='kept'"), 1);
});

test("12 and 13. meals follow presence, a changed number and other problems show up for the right duty", async () => {
  const meals = async () => (await call("GET", "/oc/meals", logistics.cookie)).body.meals.find((m: any) => m.itemId === "lunch4");
  const first = await meals();
  assert.ok(first.diets.Vegetarian >= 1);
  const body = { count: first.expected + 5, note: "Told the kitchen" };
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", "/oc/meals/lunch4", logistics.cookie, body)).status, 200);
  assert.equal(await count("meal_counts WHERE item_id='lunch4'"), 1);
  assert.equal((await call("POST", "/oc/meals/lunch4", logistics.cookie, { count: 5001 })).status, 400);
  assert.equal((await call("POST", "/me/room-check", delegate.cookie, { status: "problem", note: "No water" })).status, 200);
  assert.equal((await call("POST", "/me/room-check", other.cookie, { status: "fine" })).status, 403);
  await call("POST", "/me/room-check", delegate.cookie, { status: "problem", note: "Still no water" });
  assert.equal(await count("help_requests WHERE category='room'"), 1);
  assert.equal((await call("POST", "/oc/devices", scanner.cookie, { device: "phone-1", checkpoint: "arrival", unsent: 3 })).status, 200);
  const kinds = async (w: Who, now = T + 20 * 60_000) => {
    const items = (await call("GET", "/oc/attention", w.cookie, undefined, now)).body.items;
    for (const i of items) assert.match(i.link, /^\/oc\//);
    return new Set(items.map((i: any) => i.kind));
  };
  assert.ok((await kinds(logistics)).has("meal") && (await kinds(logistics)).has("room"));
  assert.ok((await kinds(scanner)).has("device"));
  assert.ok((await kinds(care)).has("help"));
  assert.equal((await kinds(plain)).size, 0);
  assert.ok(!(await kinds(care)).has("meal"));
});

test("breakfast: set the day, order for somebody after the cutoff", async () => {
  const late = at(D2, "13:00");
  const order = (personId: string, choice: string) => call("POST", `/oc/breakfast/${D4}/order`, scanner.cookie, { personId, choice, reason: "Asked at the desk" }, late);
  assert.equal((await order(delegate.id, "Cake")).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await order(delegate.id, "Pho")).status, 200);
  assert.equal(await count("audit WHERE action='breakfast_order'"), 1);
  assert.equal((await call("PUT", `/oc/breakfast/${D4}`, logistics.cookie, { opensAt: T, closesAt: T - 1, options: ["Pho"] })).status, 400);
});

test("14. jobs: one breakfast reminder, and a failing job does not stop the others", async () => {
  const { notes, push } = fakePush(), soon = at(D2, "11:15");
  await db.query("UPDATE job_runs SET last_run_at=$1 WHERE name='participant_sync'", [new Date(0)]);
  const broken = { ...db, source: "no_such_schema" } as Db;
  await runJobs(broken, push, soon);
  await runJobs(broken, push, soon + 30_000);
  assert.equal(notes.filter((x) => x.title === "Choose your breakfast").length, 2);
  const settings = (await call("GET", "/oc/settings", admin.cookie)).body;
  assert.ok(settings.jobs.find((j: any) => j.name === "participant_sync").lastError);
  assert.equal(settings.jobs.find((j: any) => j.name === "breakfast_reminder").lastError, null);
});

test("15. polls of one ballot run together and a poll closes by the clock", async () => {
  const make = async (title: string, ballot: string | null) => {
    const id = (await call("POST", "/oc/live", stage.cookie, { kind: "poll", title, options: ["a", "b"], audience: ["all"], ballot, closesAt: T + 60_000 })).body.id;
    await call("POST", `/oc/live/${id}`, stage.cookie, { state: "live" });
    return id as number;
  };
  const one = await make("One", "awards"), two = await make("Two", "awards");
  const live = async (now = T) => (await call("GET", "/live", delegate.cookie, undefined, now)).body.live.map((l: any) => l.title);
  assert.deepEqual(await live(), ["One", "Two"]);
  assert.equal((await call("GET", "/bootstrap", delegate.cookie)).body.lives.length, 2);
  assert.equal((await call("PUT", `/live/${one}/vote`, delegate.cookie, { option: 0 }, T + 61_000)).status, 409);
  assert.deepEqual(await live(T + 61_000), []);
  await make("Alone", null);
  assert.deepEqual(await live(), ["Alone"]);
  assert.ok(two);
});

test("17. group codes in many formats and the fields of the people list", async () => {
  await db.query("UPDATE participants SET source_code='ILD ABC', source_position=1 WHERE id=$1", [other.id]);
  const rows = ["ild abc", "ILDABC/1", "ILDABC #1", "IldAbc (1)"].map((code) => ({ code, group: "Room 1", kind: "room" }));
  for (const row of rows) {
    const r = await call("POST", "/oc/import", logistics.cookie, { rows: [row], preview: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!r.body.errors?.length, `${row.code}: ${JSON.stringify(r.body)}`);
  }
  const listed = (await call("GET", "/oc/people", people.cookie)).body.people.find((p: any) => p.id === other.id);
  assert.deepEqual([listed.manual, listed.presence, typeof listed.arrivedAt, listed.source_code], [false, "expected", "object", undefined]);
});

test("boards load, and the smaller writes are stored once", async () => {
  const boss = await add("oc", { duties: ["admin", "scan", "people", "logistics", "care", "agenda", "messages"] });
  for (const path of ["/oc/desk", "/oc/rooms", "/oc/buses", "/oc/shifts", "/oc/unlisted", "/oc/incidents", "/oc/help", "/oc/meals", "/oc/messages", "/oc/settings", "/oc/audit", "/oc/audit?q=person&before=999999", "/oc/attention", "/oc/people", `/oc/people/${delegate.id}`])
    assert.equal((await call("GET", path, boss.cookie)).status, 200, path);
  const inc = { id: uid(), kind: "safety", severity: "low", title: "Wet floor", place: "Lobby", note: "Sign put out" };
  assert.equal((await call("POST", "/oc/incidents", boss.cookie, inc)).status, 200);
  const note = { text: "Cleaned", close: true };
  for (let i = 0; i < 2; i++) assert.equal((await call("POST", `/oc/incidents/${inc.id}/notes`, boss.cookie, note)).status, 200);
  assert.equal(await count("incident_notes WHERE incident_id=$1 AND text='Cleaned'", [inc.id]), 1);
  const guest = { id: uid(), checkpoint: "arrival", name: "Walk in", committee: "Hue", at: T };
  assert.equal((await call("POST", "/oc/unlisted", boss.cookie, guest)).status, 200);
  assert.equal((await call("POST", `/oc/unlisted/${guest.id}`, boss.cookie, { outcome: "Added by hand" })).status, 200);
  assert.equal((await call("POST", "/oc/groups/bus-3/leader", boss.cookie, { personId: delegate.id, leader: true })).status, 404);
  assert.equal((await call("PUT", "/oc/contacts", boss.cookie, { contacts: Array.from({ length: 21 }, () => ({})) })).status, 400);
  const station = { station: "Desk", place: "Lobby", role: "Help", startsAt: T, endsAt: T + 3600_000, personId: plain.id, backupId: null, brief: "" }, shift = uid();
  assert.equal((await call("PUT", `/oc/shifts/${shift}`, boss.cookie, station)).status, 200);
  const sent = (await call("POST", "/oc/messages", boss.cookie, { title: "Desk", body: "Please come", audience: ["station:Desk", "committee:Hue"], exclude: [`person:${other.id}`], preview: true })).body;
  assert.ok(sent.count >= 1);
  assert.equal((await call("DELETE", `/oc/shifts/${shift}`, boss.cookie)).status, 200);
});

test("16. exports are safe for spreadsheets; erase waits for the close and keeps the totals", async () => {
  assert.equal(csv(["a"], [["=1+1"], ["-2"], ["@x"], ['say "hi"']]), '\uFEFF"a"\r\n"\'=1+1"\r\n"\'-2"\r\n"\'@x"\r\n"say ""hi"""\r\n');
  for (const what of ["people", "attendance", "breakfast", "rooms", "buses", "feedback", "merch"]) {
    const r = await call("GET", `/oc/export/${what}`, admin.cookie);
    assert.equal(r.status, 200, what);
    assert.match(r.headers.get("content-type")!, /text\/csv/);
  }
  assert.ok(!(await call("GET", "/oc/export/feedback", admin.cookie)).text.includes("Person "));
  assert.equal((await call("GET", "/oc/export/nothing", admin.cookie)).status, 404);
  assert.equal((await call("POST", "/oc/privacy/erase", admin.cookie, { confirm: "ERASE" })).status, 409);
  const people0 = await count("participants"), orders = await count("breakfast_orders");
  const later = at("2027-02-15", "09:00");
  assert.equal((await call("POST", "/oc/privacy/erase", admin.cookie, { confirm: "yes" }, later)).status, 400);
  assert.equal((await call("POST", "/oc/privacy/erase", admin.cookie, { confirm: "ERASE" }, later)).status, 200);
  assert.deepEqual([await count("participants"), await count("breakfast_orders")], [people0, orders]);
  assert.equal(await count("participants WHERE name<>'Erased person' OR diet IS NOT NULL OR email NOT LIKE '%@erased.invalid'"), 0);
  assert.equal(await count("help_requests WHERE body<>''"), 0);
  assert.equal(await count("feedback WHERE change IS NOT NULL"), 0);
  assert.equal(await count("incidents WHERE person_id IS NOT NULL") + await count("sessions") + await count("push_subscriptions"), 0);
});

test("18. a whole venue behind one address can sign in", async () => {
  await db.query(`INSERT INTO participants (name,email,committee,kind,pass_token,hello_token) SELECT 'Crowd', 'crowd' || i || '@example.com', 'Hue', 'delegate', 'cp' || i, 'ch' || i FROM generate_series(1,300) i`);
  for (let i = 1; i <= 300; i++) {
    const email = `crowd${i}@example.com`;
    assert.equal((await call("POST", "/auth/code", "", { email })).status, 200, `code ${i}`);
    for (let k = 0; k < 200 && !codes.has(email); k++) await new Promise((r) => setTimeout(r, 5));
    assert.equal((await call("POST", "/auth/verify", "", { email, code: codes.get(email) })).status, 200, `verify ${i}`);
  }
  for (let i = 0; i < 10; i++) assert.equal((await call("POST", "/auth/oc", "", { user: `oc${i}`, password: "right" })).status, 200, `oc ${i}`);
});

/* What the tests below replace on the global object to stand in for a phone. */
interface PhoneGlobal { fetch: typeof fetch; setInterval: unknown; addEventListener: unknown; AudioContext: unknown; localStorage?: unknown }
const phoneGlobal = globalThis as unknown as PhoneGlobal;
interface ScanFile { loadGates(): Promise<Checkpoint[]>; loadRoster(id: string): Promise<Roster>; savedGates(): Checkpoint[]; savedRoster(id: string): Roster | null; record(s: { checkpoint: string; personId: string }): boolean; unsent(): number; doneHere(id: string): Map<string, number> }

test("19. the phone at the gate: scans without signal, says Already here, keeps them after a restart and sends them once", async () => {
  const door = await oc("scan"), p = await add("delegate", { groups: ["track-a", "bus-1"] }), gates = ["session:morning", "session:lunch", "session:party", "bus:bus-1"];
  /* The real files of the web app, in a pretend phone: storage, signal, timers and the "online" event belong to the test. */
  const store = new Map<string, string>(), online: (() => void)[] = [], g = phoneGlobal, realFetch = g.fetch, realTimer = g.setInterval, realListen = g.addEventListener, realStore = Object.getOwnPropertyDescriptor(g, "localStorage");
  let signal = true, lost = false, posts = 0;
  const hooks = registerHooks({ load(u, c, next) { const r = next(u, c); return u.includes("/web/src/lib/api.ts") ? { ...r, source: String(r.source).replaceAll("import.meta.env.DEV", "false") } : r; } });
  const start = async (k: number) => {
    const api: { setDemo(ms: number): void } = await import(new URL("../../web/src/lib/api.ts", import.meta.url).href), phone: ScanFile = await import(new URL(`../../web/src/oc/scans.ts?start=${k}`, import.meta.url).href);
    if (k === 1) api.setDemo(T); /* The clock keeps running over a restart. */
    return phone;
  };
  const settle = async (done: () => boolean) => { for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 10)); };
  const doneAt = async (gate: string) => (await call("GET", `/oc/roster/${encodeURIComponent(gate)}`, door.cookie)).body.people.find((x: RosterEntry) => x.id === p.id).doneAt;
  try {
    Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
    g.setInterval = () => 0; g.addEventListener = (kind: string, fn: () => void) => { if (kind === "online") online.push(fn); };
    g.fetch = async (u, o = {}) => {
      if (!String(u).startsWith("/")) return realFetch(u, o);
      if (!signal) throw new TypeError("Failed to fetch");
      const r = await realFetch(base + u, { method: o.method, body: o.body, headers: { ...(o.headers as Record<string, string>), Cookie: door.cookie } });
      if (o.method === "POST") { posts++; if (lost) { lost = false; await r.arrayBuffer(); throw new TypeError("The answer was lost"); } }
      return r;
    };
    const a = await start(1), list: Checkpoint[] = await a.loadGates();
    for (const id of gates) await a.loadRoster(id);

    signal = false;
    /* The same decision as the gate screen: the saved list, plus what this phone has scanned. */
    const look = (phone: ScanFile, id: string) => { const e = phone.savedRoster(id)!.people.find((x) => x.id === p.id)!; return judge(list.find((c) => c.id === id)!, { expected: e.expected, doneAt: e.doneAt ?? phone.doneHere(id).get(p.id) ?? null }, T); };
    for (const id of gates) {
      assert.equal(look(a, id), "ok", id); assert.equal(a.record({ checkpoint: id, personId: p.id }), true);
      assert.equal(look(a, id), "repeat", id); assert.equal(await doneAt(id), null, id);
    }
    await settle(() => false); assert.equal(a.unsent(), 4);

    const b = await start(2), first = new Map(gates.map((id) => [id, b.doneHere(id).get(p.id)]));
    assert.equal(b.unsent(), 4); assert.deepEqual(b.savedGates(), list);
    for (const id of gates) assert.equal(look(b, id), "repeat", id);

    /* Signal returns, the server stores the scans, but its first answer gets lost: the phone sends again and nothing doubles. */
    signal = true; lost = true; online.at(-1)!(); await settle(() => posts === 1 && !lost); await new Promise((r) => setTimeout(r, 50));
    assert.equal(b.unsent(), 4);
    online.at(-1)!(); await settle(() => b.unsent() === 0);
    assert.equal(b.unsent(), 0); assert.equal(posts, 2);
    for (const id of gates) { assert.equal(await doneAt(id), first.get(id), id); assert.equal(look(b, id), "repeat", id); }
    assert.equal(await count("checkins WHERE participant_id=$1", [p.id]), 4); assert.equal(await count("scans WHERE participant_id=$1", [p.id]), 4);
  } finally {
    hooks.deregister(); g.fetch = realFetch; g.setInterval = realTimer; g.addEventListener = realListen;
    if (realStore) Object.defineProperty(g, "localStorage", realStore); else Reflect.deleteProperty(g, "localStorage");
  }
});

test("20. the gate sound: two rising notes and a short buzz for yes, one low note and a long buzz for look again", async () => {
  const felt: unknown[] = [], heard: number[] = [], g = phoneGlobal, nav = Object.getOwnPropertyDescriptor(g, "navigator"), real = g.AudioContext;
  const link = { connect: (x: unknown) => x };
  try {
    Object.defineProperty(g, "navigator", { configurable: true, value: { vibrate: (x: unknown) => felt.push(x) } });
    g.AudioContext = class { currentTime = 0; destination = {}; resume = async () => undefined; createGain = () => ({ ...link, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }); createOscillator = () => { const o = { ...link, frequency: { value: 0 }, type: "", start: () => void heard.push(o.frequency.value), stop() {} }; return o; }; };
    const { sound } = await import(new URL("../../web/src/oc/sound.ts", import.meta.url).href);
    sound(true); assert.deepEqual([heard.splice(0), felt.splice(0)], [[660, 990], [60]]);
    sound(false); assert.deepEqual([heard.splice(0), felt.splice(0)], [[196], [[120, 80, 120]]]);
    /* A phone without vibration or sound must not stop the gate. */
    Object.defineProperty(g, "navigator", { configurable: true, value: {} }); assert.doesNotThrow(() => sound(true));
  } finally { if (nav) Object.defineProperty(g, "navigator", nav); g.AudioContext = real; }
});

test("21. paper lists: one page for each room, bus and breakfast, one session at a time, and every print is recorded", async () => {
  const boss = await oc("logistics"), guest = await add("delegate", { diet: "Vegan", groups: ["room-2", "bus-3"] });
  const pages = async (what: string) => (await call("GET", `/oc/lists/${what}`, boss.cookie)).body.pages as { title: string; note: string; head: string[]; rows: string[][] }[];
  const name = (await db.query("SELECT name FROM participants WHERE id=$1", [guest.id])).rows[0].name;
  assert.ok((await pages("rooms")).find((p) => p.title === "Room 2")!.rows.some((r) => r[0] === name));
  assert.ok((await pages("buses")).find((p) => p.title === "Bus 3")!.rows.some((r) => r[1] === name));
  await db.query("INSERT INTO breakfast_orders (day, participant_id, choice, updated_at) VALUES ($1,$2,'Rice',$3)", [D2, guest.id, new Date(T)]);
  const [kitchen, first] = await pages("meals");
  assert.ok(!JSON.stringify(kitchen).includes(name), "the kitchen gets numbers, not names");
  assert.match(JSON.stringify(kitchen), /Vegan: 1/);
  assert.deepEqual(first.rows.find((r) => r[1] === name), ["", name, "Hanoi", "Rice"]);
  const before = await count("audit WHERE action='paper_list'"), none = (await call("GET", "/oc/lists/attendance", boss.cookie)).body;
  assert.deepEqual([none.pages.length, none.choices.some((c: { id: string }) => c.id === "morning"), await count("audit WHERE action='paper_list'")], [0, true, before]);
  assert.equal((await scan(await oc("scan"), "session:morning", guest)).status, 200);
  const one = (await call("GET", "/oc/lists/attendance?item=morning", boss.cookie)).body.pages;
  assert.deepEqual(one[0].rows.find((r: string[]) => r[1] === name), ["08:20", name, "Hanoi"]);
  assert.equal(await count("audit WHERE action='paper_list'"), before + 1);
  assert.equal((await call("GET", "/oc/lists/secrets", boss.cookie)).status, 404);
});

test("22. breakfast that nobody collected can be released, once, and a late person is told at the scan", async () => {
  const boss = await oc("logistics"), gate = await oc("scan"), late = await add("delegate"), came = await add("delegate"), skip = await add("delegate"), noon = at(D2, "12:30");
  for (const [w, c] of [[late, "Pho"], [came, "Rice"], [skip, "skip"]] as const) await db.query("INSERT INTO breakfast_orders (day, participant_id, choice, updated_at) VALUES ($1,$2,$3,$4)", [D2, w.id, c, new Date(T)]);
  assert.equal((await scan(gate, `breakfast:${D2}`, came)).status, 200);
  const left = async () => ((await call("GET", "/oc/meals", boss.cookie, undefined, noon)).body.breakfast.find((b: { day: string }) => b.day === D2).left as { id: string; released: boolean }[]).filter((p) => [late.id, came.id, skip.id].includes(p.id)).map((p) => [p.id, p.released]);
  const release = async (ids: string[], undo = false, now = noon) => { const r = await call("POST", `/oc/breakfast/${D2}/release`, gate.cookie, { personIds: ids, undo }, now); return r.status === 200 ? r.body.count : r.status; };
  assert.deepEqual(await left(), [[late.id, false]]);
  assert.equal(await release([late.id], false, at(D2, "11:00")), 409, "ordering is still open");
  assert.equal(await release([]), 400);
  const audits = await count("audit WHERE action='breakfast_release'");
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => release([late.id, came.id, skip.id])))).sort(), [0, 0, 1], "only the portion nobody took, and only once");
  assert.equal(await count("audit WHERE action='breakfast_release'"), audits + 1);
  assert.deepEqual(await left(), [[late.id, true]]);
  const note = async () => (await call("GET", `/oc/roster/${encodeURIComponent(`breakfast:${D2}`)}`, gate.cookie, undefined, noon)).body.people.find((p: { id: string }) => p.id === late.id).note;
  assert.match(await note(), /given away/);
  assert.equal(await release([late.id], true), 1);
  assert.equal(await note(), "Pho");
  await release([late.id]);
  assert.equal((await call("POST", `/oc/breakfast/${D2}/order`, boss.cookie, { personId: late.id, choice: "Pho", reason: "Came late, new portion" }, noon)).status, 200);
  assert.deepEqual(await left(), [[late.id, false]], "a new order at the desk is a new portion");
});

test("23. a help request nobody takes is passed on once: urgent after 3 minutes also at night, others after 10 and not at night", async () => {
  await db.query("DELETE FROM help_requests");
  const boss = await oc("admin"), who = await add("delegate"), night = at(D2, "02:00"), { notes, push } = fakePush();
  const ask = async (category: string, when: number, taken: string | null = null) => { const id = uid(); await db.query("INSERT INTO help_requests (id, participant_id, category, body, at, taken_by) VALUES ($1,$2,$3,'PRIVATE',$4,$5)", [id, who.id, category, new Date(when), taken]); return id; };
  const passed = async (now: number) => { notes.length = 0; await runJobs(db, push, now); return notes.filter((x) => x.link === "/oc/help").map((x) => x.title); };
  await ask("health", night); await ask("other", night); await ask("safety", night, "Somebody");
  assert.deepEqual(await passed(night + 2 * 60_000), []);
  assert.deepEqual(await passed(night + 4 * 60_000), ["Nobody has taken an urgent request"]);
  assert.ok(notes.some((x) => x.audience.includes(`person:${boss.id}`)) && !JSON.stringify(notes).includes("PRIVATE"));
  assert.deepEqual(await passed(night + 30 * 60_000), []);
  assert.deepEqual(await passed(at(D2, "09:00")), ["A help request is waiting"]);
  assert.deepEqual(await passed(at(D2, "09:30")), []);
  await db.query("DELETE FROM help_requests");
});

test("24. settings show if notifications work, and small committees stay hidden in the answer rate", async () => {
  const boss = await oc("admin"), fan = await add("delegate", { committee: "Danang" }), real = webpush.sendNotification, keys = webpush.generateVAPIDKeys(), push = createPush(db, { ...keys, subject: "mailto:test@example.com" });
  await db.query("DELETE FROM push_health");
  await db.query("INSERT INTO push_subscriptions (endpoint, participant_id, p256dh, auth) VALUES ('https://fcm.googleapis.com/x',$1,'k','a')", [fan.id]);
  const health = async () => (await call("GET", "/oc/settings", boss.cookie)).body.push, until = async (n: number) => { for (let i = 0; i < 200 && (await health()).failing !== n; i++) await new Promise((r) => setTimeout(r, 5)); return health(); };
  const send = () => push.send({ title: "a", body: "b", audience: [`person:${fan.id}`], link: "/" });
  try {
    webpush.sendNotification = async () => { throw Object.assign(new Error("no"), { statusCode: 500 }); };
    for (let i = 1; i <= 5; i++) { send(); assert.equal((await until(i)).failing, i); }
    assert.equal((await health()).lastError, "The push service answered 500");
    assert.ok((await call("GET", "/oc/attention", boss.cookie)).body.items.some((i: { kind: string }) => i.kind === "push"));
    webpush.sendNotification = async () => ({ statusCode: 201, body: "", headers: {} });
    send(); const ok = await until(0);
    assert.deepEqual([ok.failing, ok.people, typeof ok.lastOkAt], [0, 1, "number"]);
  } finally { webpush.sendNotification = real; }
  await db.query("INSERT INTO feedback (day, participant_id, energy, clarity, value, at) VALUES ($1,$2,5,5,5,$3)", [D2, fan.id, new Date(T)]);
  const day = (await call("GET", "/oc/feedback", boss.cookie)).body.days.find((d: { day: string }) => d.day === D2);
  assert.ok(day.present >= day.n && day.n >= 1);
  assert.ok(!day.committees.some((c: { committee: string; present: number }) => c.committee === "Danang"));
  assert.equal(day.committees.reduce((a: number, c: { n: number }) => a + c.n, 0), day.n);
});

test("25. travel: the person writes it, the desk sees who is coming, and a flight too close to the bus is raised", async () => {
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('back-1','bus_return','Bus home 1')");
  const desk = await oc("people"), road = await oc("logistics"), late = await add("delegate", { half: "half2", committee: "Travel", groups: ["back-1"] }), quiet = await add("delegate", { half: "half2", committee: "Travel" }), full = await add("delegate", { committee: "Travel" });
  const trip = { arrivesAt: at("2027-01-29", "10:30"), arrivesHow: "taxi", flightIn: "vn 123", leavesAt: at("2027-01-31", "17:00"), flightOut: "VN 456", whatsapp: "+84 912 345 678" };
  assert.equal((await call("PUT", "/me/travel", late.cookie, trip)).status, 200);
  assert.deepEqual((await call("GET", "/bootstrap", late.cookie)).body.travel, { ...trip, flightIn: "VN 123", whatsapp: "+84912345678" });
  for (const wrong of [{ ...trip, whatsapp: "0912345678" }, { ...trip, arrivesHow: "rocket" }, { ...trip, leavesAt: trip.arrivesAt - 1 }, { ...trip, arrivesAt: at("2026-01-29", "10:30") }]) assert.equal((await call("PUT", "/me/travel", late.cookie, wrong)).status, 400);
  /* The OC corrects the time and cannot touch the number the person shared. */
  assert.equal((await call("PUT", `/oc/people/${late.id}/travel`, desk.cookie, { ...trip, arrivesAt: at("2027-01-29", "11:30"), whatsapp: "+84900000000" })).status, 200);
  const seen = (await call("GET", `/oc/people/${late.id}`, desk.cookie)).body.travel;
  assert.deepEqual([seen.arrivesAt, seen.whatsapp], [at("2027-01-29", "11:30"), "+84912345678"]);
  const here = (await call("GET", "/oc/desk", desk.cookie)).body.arrivals.filter((g: { committee: string }) => g.committee === "Travel").flatMap((g: { people: unknown[] }) => g.people) as { id: string; asked: boolean; comesAt?: number }[];
  const of = (w: Who) => here.find((x) => x.id === w.id)!;
  assert.deepEqual([of(late).comesAt, of(quiet).asked, of(quiet).comesAt, of(full).asked], [at("2027-01-29", "11:30"), true, undefined, false]);
  const raised = async () => (await call("GET", "/oc/attention", road.cookie)).body.items.filter((i: { kind: string }) => i.kind === "flight").length;
  await db.query("INSERT INTO bus_state (group_id, departs_at) VALUES ('back-1',$1)", [new Date(at("2027-01-31", "13:00"))]);
  assert.equal(await raised(), 0);
  await db.query("UPDATE bus_state SET departs_at=$1 WHERE group_id='back-1'", [new Date(at("2027-01-31", "13:30"))]);
  assert.equal(await raised(), 1);
  const csv = (await call("GET", "/oc/export/travel", (await oc("admin")).cookie)).text;
  assert.ok(csv.includes("VN 456") && !csv.includes("+84912345678"));
});

test("26. an international guest and the buddies find each other, nobody else sees the numbers", async () => {
  const desk = await oc("people"), guest = await add("idg"), buddy = await add("delegate"), backup = await add("faci"), stranger = await add("delegate");
  const alone = async () => (await call("GET", "/oc/attention", desk.cookie)).body.items.filter((i: { kind: string }) => i.kind === "guest").length;
  assert.equal(await alone(), 1);
  const put = (body: unknown, id = guest.id) => call("PUT", `/oc/people/${id}/buddy`, desk.cookie, body);
  for (const wrong of [{ buddyId: guest.id }, { buddyId: buddy.id, backupId: buddy.id }, { buddyId: uid() }]) assert.equal((await put(wrong)).status, 400);
  assert.equal((await put({ buddyId: buddy.id }, stranger.id)).status, 400);
  assert.equal((await put({ buddyId: buddy.id, backupId: backup.id })).status, 200);
  await call("PUT", "/me/travel", buddy.cookie, { whatsapp: "+84 911 111 111" });
  await call("PUT", "/me/travel", guest.cookie, { arrivesAt: at(D1, "09:00"), flightIn: "SQ 176" });
  const sees = async (w: Who) => (await call("GET", "/bootstrap", w.cookie)).body.buddies.map((b: { id: string; role: string; whatsapp: string | null; travel?: { flightIn: string } }) => [b.id, b.role, b.whatsapp, b.travel?.flightIn ?? null]);
  assert.deepEqual(await sees(guest), [[buddy.id, "buddy", "+84911111111", null], [backup.id, "backup", null, null]]);
  assert.deepEqual(await sees(buddy), [[guest.id, "guest", null, "SQ 176"]]);
  assert.deepEqual(await sees(stranger), []);
  const row = (await call("GET", "/oc/guests", desk.cookie)).body.guests.find((g: { id: string }) => g.id === guest.id);
  assert.deepEqual([row.buddy.id, row.backup.id, row.travel.flightIn], [buddy.id, backup.id, "SQ 176"]);
  await db.query("UPDATE participants SET state='LEFT' WHERE id=$1", [buddy.id]);
  assert.deepEqual((await sees(guest)).map((x: string[]) => x[1]), ["backup"]);
});

test("27. a facilitator types the headcount of the own track; an older count from the outbox does not win", async () => {
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('track-z','track','Z') ON CONFLICT DO NOTHING");
  await item("track-z-1", D2, "08:00", "track", ["track-z"]);
  const faci = await add("faci", { groups: ["track-z"] }), member = await add("delegate", { groups: ["track-z"] }), outsider = await add("faci"), boss = await oc("agenda");
  const send = (w: Who, count: number, when = T) => call("POST", "/me/session/track-z-1/count", w.cookie, { count, at: when });
  assert.deepEqual([(await send(member, 5)).status, (await send(outsider, 5)).status, (await send(faci, -1)).status], [403, 403, 400]);
  assert.equal((await call("POST", "/me/session/track-z-1/count", faci.cookie, { count: 5, at: at(D2, "07:00") })).status, 409);
  assert.equal((await send(faci, 21)).status, 200);
  assert.equal((await send(faci, 9, T - 60_000)).status, 200);
  assert.equal((await call("GET", "/me/shift", faci.cookie)).body.sessions.find((x: { itemId: string }) => x.itemId === "track-z-1").count, 21);
  const seen = (await call("GET", "/oc/overview", boss.cookie)).body.items.find((x: { id: string }) => x.id === "track-z-1");
  assert.deepEqual([seen.counted, seen.expected], [21, 3 - 1]);
});

const lake = fs.readFileSync(new URL("../scripts/demo-photos/locket.jpg", import.meta.url)).toString("base64");
test("28. maps: the OC marks places, every phone gets them, and a new picture has a new address", async () => {
  const boss = await oc("logistics"), someone = await add("delegate"), id = uid(), pins = [{ label: "Hall", x: 200, y: 300 }, { label: "Main hall", x: 500, y: 500 }];
  const put = (body: unknown, m = id) => call("PUT", `/oc/maps/${m}`, boss.cookie, body), mine = async () => (await call("GET", "/bootstrap", someone.cookie)).body.maps;
  assert.equal((await put({ title: "Venue", pins })).status, 400);
  assert.equal((await put({ title: "Venue", pins, image: lake })).status, 200);
  const [map] = await mine();
  assert.deepEqual([map.title, map.pins, map.image], ["Venue", pins, undefined]);
  const img = await call("GET", `/maps/${id}/${map.version}`, someone.cookie);
  assert.deepEqual([img.status, img.headers.get("content-type")], [200, "image/jpeg"]);
  assert.equal((await call("GET", `/maps/${id}/${map.version}`)).status, 401);
  assert.equal((await put({ title: "Venue map", pins: pins.slice(1) })).status, 200);
  assert.deepEqual([(await mine())[0].title, (await mine())[0].version], ["Venue map", map.version]);
  await put({ title: "Venue map", pins, image: lake });
  assert.ok((await mine())[0].version > map.version);
  for (const wrong of [{ title: "x", pins: [{ label: "A", x: 1001, y: 0 }] }, { title: "x", pins: [pins[0], pins[0]] }, { title: "x", image: "bm90IGEganBlZw==" }]) assert.equal((await put(wrong)).status, 400);
  assert.deepEqual([pinOf([map], "Main hall, floor 1")?.pin.x, pinOf([map], "Hall")?.pin.x, pinOf([map], "Hallway"), pinOf([map], null)], [500, 200, null, null]);
  await call("DELETE", `/oc/maps/${id}`, boss.cookie);
  assert.deepEqual(await mine(), []);
});

test("29. a lost item can carry a photo that only the care team sees", async () => {
  const who = await add("delegate"), desk = await oc("care"), lost = uid(), food = uid();
  assert.equal((await call("PUT", `/requests/${lost}`, who.cookie, { category: "lost item", text: "Black bottle", photo: lake })).status, 200);
  assert.equal((await call("PUT", `/requests/${food}`, who.cookie, { category: "food", text: "No nuts please", photo: lake })).status, 200);
  assert.equal((await call("PUT", `/requests/${uid()}`, who.cookie, { category: "lost item", text: "Black bottle", photo: "x" })).status, 400);
  const seen = (await call("GET", "/oc/help", desk.cookie)).body.requests.filter((h: { person: { id: string } }) => h.person.id === who.id).map((h: { id: string; photo: boolean }) => [h.id, h.photo]);
  assert.deepEqual(new Map(seen), new Map([[lost, true], [food, false]]));
  assert.equal((await call("GET", `/oc/help/${lost}/photo`, desk.cookie)).headers.get("content-type"), "image/jpeg");
  assert.equal((await call("GET", `/oc/help/${food}/photo`, desk.cookie)).status, 404);
  assert.equal((await call("GET", `/oc/help/${lost}/photo`, who.cookie)).status, 403);
});

test("30. files made on the phone: a calendar other apps can read, and a page where a name stays text", () => {
  const start = Date.UTC(2027, 0, 28, 1, 30), file = calendar([{ id: "d2-1", startsAt: start, endsAt: start + 3_600_000, title: "Talk, part 1; hope", about: "One\nTwo", place: "Tam Chúc ".repeat(12), kind: "plenary", mine: true, wear: null, bring: "A\\B", gate: false, change: null }], start);
  assert.ok(file.includes("DTSTART:20270128T013000Z\r\nDTEND:20270128T023000Z\r\nSUMMARY:Talk\\, part 1\\; hope\r\n"));
  assert.ok(file.includes("DESCRIPTION:One\\nTwo\\nBring: A\\\\B\r\n"));
  assert.ok(file.split("\r\n").every((l) => Buffer.byteLength(l) <= 75) && file.replace(/\r\n /g, "").includes("Tam Chúc ".repeat(12)));
  const page = keepsakePage("<img src=x>", [{ kind: "commitment", label: "<script>1</script>", detail: null, at: start, id: "a" }], "");
  assert.ok(!/<img|<script/.test(page) && page.includes("&#60;script&#62;"));
});
