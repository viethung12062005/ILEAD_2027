/* Badges, missions and the board: counted from real rows, the caps hold, and a small committee is never listed. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { at, DAYS } from "../../shared/conference.ts";
import { MISSIONS, missionsOf, type PlayBoard } from "../../shared/play.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `playtest_site_${tag}`, "public", 2), db: Db = createDb(url, `playtest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "10:00"), MIN = 60_000;
const people: Record<string, { id: string; cookie: string }> = {};
const play = async (who = "", now = T) => {
  const r = await fetch(`${base}/api/app/play`, { headers: { "X-Demo-Now": String(now), ...(who ? { Cookie: people[who].cookie } : {}) } });
  return { status: r.status, body: (await r.json()) as PlayBoard };
};
const person = async (name: string, committee = "Danang", kind = "delegate", half: string | null = null) => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, half, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,'ACTIVE',$6,$7) RETURNING id", [name, `${name}@x.test`, committee, kind, half, `p-${name}`, `h-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const scan = (who: string, checkpoint: string, late = false) => db.query("INSERT INTO checkins (checkpoint, participant_id, at, late, device) VALUES ($1,$2,$3,$4,'d')", [checkpoint, people[who].id, new Date(T), late]);
const meet = (x: string, y: string, when = T) => { const [a, b] = [people[x].id, people[y].id].sort(); return db.query("INSERT INTO meetings (a, b, at) VALUES ($1,$2,$3)", [a, b, new Date(when)]); };
const have = (b: PlayBoard, id: string) => { const x = b.badges.find((y) => y.id === id); return x && [x.have, x.goal]; };
const done = (b: PlayBoard) => Object.fromEntries(b.missions.map((m) => [m.id, m.done]));

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  for (const n of ["anh", "binh", "chi"]) await person(n);
  for (const n of ["em", "gia", "hoa"]) await person(n, "Hanoi");
  await person("solo", "Hue"); await person("staff", "OC", "oc"); await person("guest", "Hanoi", "night"); await person("half", "Hanoi", "delegate", "half2");
  for (const [id, day, hour] of [["one", "2027-01-28", "09:00"], ["two", "2027-01-28", "14:00"], ["three", "2027-01-30", "09:00"]])
    await db.query("INSERT INTO agenda_items (id, starts_at, ends_at, title, place, kind, audience, late_after_min) VALUES ($1,$2,$3,$1,'Hall','plenary','{all}',10)", [id, new Date(at(day, hour)), new Date(at(day, hour) + 60 * MIN)]);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("every day has three missions, and a closed function is replaced", () => {
  for (const d of DAYS) assert.equal(missionsOf(d.date, () => true).length, 3);
  const open = missionsOf("2027-01-28", (m) => MISSIONS[m].flag !== "photos");
  assert.equal(open.length, 3); assert.ok(!open.includes("locket") && !open.includes("photo"));
  assert.deepEqual(missionsOf("2027-02-05", () => true), []);
});
test("a new person starts at zero with goals that fit their stay", async () => {
  assert.equal((await play()).status, 401);
  const b = (await play("anh")).body;
  assert.deepEqual([have(b, "dot"), have(b, "meals"), have(b, "ten"), b.board], [[0, 3], [0, 4], [0, 10], []]);
  assert.deepEqual(done(b), { locket: false, meet: false, weave: false });
  const half = (await play("half")).body;
  assert.deepEqual([have(half, "dot"), have(half, "meals"), half.missions], [[0, 1], [0, 2], []]);
  const guest = (await play("guest")).body;
  assert.deepEqual([have(guest, "meals"), have(guest, "voice"), guest.missions], [undefined, undefined, []]);
});
test("a late scan and a friend of the same committee do not count where they should not", async () => {
  await scan("anh", "session:one"); await scan("anh", "session:two", true); await scan("anh", "breakfast:2027-01-28");
  await meet("anh", "binh");
  let b = (await play("anh")).body;
  assert.deepEqual([have(b, "dot"), have(b, "meals"), have(b, "ten"), have(b, "map"), done(b).meet], [[1, 3], [1, 4], [1, 10], [0, 5], false]);
  await meet("anh", "em", at("2027-01-27", "23:30"));
  b = (await play("anh")).body;
  assert.deepEqual([have(b, "map"), done(b).meet], [[1, 5], false], "yesterday is not today");
  await meet("anh", "gia");
  assert.equal(done((await play("anh")).body).meet, true);
});
test("a Locket to another committee ends the mission", async () => {
  const send = async (to: string) => { const id = crypto.randomUUID(); await db.query("INSERT INTO lockets (id, sender, image, thumb, at) VALUES ($1,$2,'x','x',$3)", [id, people.anh.id, new Date(T)]); await db.query("INSERT INTO locket_to (locket_id, person) VALUES ($1,$2)", [id, people[to].id]); };
  await send("binh");
  let b = (await play("anh")).body;
  assert.deepEqual([have(b, "locket"), done(b).locket], [[1, 1], false]);
  await send("em"); await send("em");
  b = (await play("anh")).body;
  assert.equal(done(b).locket, true);
});
test("the board shows averages of committees with three people or more, once a minute", async () => {
  for (const n of ["binh", "chi", "em", "gia", "solo", "staff", "guest"]) await scan(n, "arrival");
  /* A meal has a gate but no late limit, so it gives no points. */
  await db.query("INSERT INTO agenda_items (id, starts_at, ends_at, title, place, kind, audience) VALUES ('lunch',$1,$2,'Lunch','Hall','meal','{all}')", [new Date(at("2027-01-28", "12:00")), new Date(at("2027-01-28", "13:00"))]);
  await scan("chi", "session:lunch");
  /* anh: one session on time 2, em and gia met 2, one Locket friend 1. */
  const now = T + 5 * MIN, b = (await play("anh", now)).body;
  assert.deepEqual(b.board, [{ committee: "Danang", people: 3, points: 1.7 }]);
  await scan("hoa", "arrival");
  assert.equal((await play("anh", now + 30_000)).body.board.length, 1);
  assert.deepEqual((await play("solo", now + 2 * MIN)).body.board.map((x) => [x.committee, x.points]), [["Danang", 1.7], ["Hanoi", 0.7]]);
  assert.doesNotMatch(JSON.stringify(b), /@x\.test|binh|h-anh/);
});
