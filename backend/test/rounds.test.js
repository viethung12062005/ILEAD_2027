import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createRoundSettings } from "../src/rounds.js";
import { roundOf } from "../src/trackingModel.js";
import fs from "node:fs";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Admin-controlled registration rounds: the one resolution rule (site-config.js), the settings table, the admin API, the public config. */
const at = (iso) => Date.parse(iso);
const QUIET = at("2026-12-23T10:00:00+07:00"); // between Round 1 and Round 2: no round is open
const R2 = at("2026-12-26T10:00:00+07:00");
const R3 = at("2027-01-02T10:00:00+07:00");
const EXTRA = at("2027-01-09T10:00:00+07:00");
const LEGACY = "legacy-admin-token-for-tests";
const owner = { Authorization: `Bearer ${LEGACY}` };
const PW = "correct horse battery";
const ALL_OPEN = SITE.openPackages;
let app, base, rules = QUIET, n = 0;

before(async () => {
  SITE.openPackages = []; // the shipped list: helpers.js opens everything for the other test files
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: LEGACY, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", ADMIN_LOGIN_RATE_LIMIT: "1000", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => at("2026-12-12T10:00:00+07:00"), roundsNow: () => rules
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { SITE.openPackages = ALL_OPEN; app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}, region = "vn") => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "x-region": region, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const vnReg = (pkg) => ({ kind: "registration", customer: { name: `Person ${++n}`, email: `rc${n}@example.org` }, registration: { package: pkg, entity: "Hanoi", role: "Member" } });
const quote = async (pkg) => (await call("POST", "/api/quote", { registration: { package: pkg, form: "v2", half: "half1" } })).json;
const config = async () => (await call("GET", "/api/registration/config")).json;
const put = (id, body, headers = owner) => call("PUT", `/api/admin/rounds/${id}`, body, headers);
const reset = () => app.db.query("DELETE FROM registration_rounds").then(() => app.svc.roundSettings.invalidate());
const staff = async (role) => {
  const email = `rounds-${role}-${++n}@example.org`;
  assert.equal((await call("POST", "/api/admin/users", { email, name: `Staff ${n}`, role, password: PW }, owner)).status, 201);
  const l = await call("POST", "/api/admin/login", { email, password: PW });
  return { Authorization: `Bearer ${l.json.token}` };
};

/* ---------- the resolution rule (pure) ---------- */
test("resolution: defaults follow the round dates; Combo 3 and Early Bird stay closed in Round 2; IDG follows its own window", () => {
  const on = (base, t, ov) => SITE.packageOnSale(SITE.packages.find((p) => p.base === base), t, ov);
  for (const t of [QUIET, R2, at("2026-12-30T00:00:00+07:00"), at("2027-01-07T10:00:00+07:00")]) assert.equal(on("night", t), false);
  for (const t of [R3, EXTRA]) assert.equal(on("night", t), true);
  for (const b of ["full", "half", "ocip"]) {
    assert.equal(on(b, QUIET), false, b);
    assert.equal(on(b, at("2026-12-24T23:59:59+07:00")), false, b);
    assert.equal(on(b, at("2026-12-25T00:00:00+07:00")), true, b);
    assert.equal(on(b, at("2026-12-29T23:59:59+07:00")), true, b);
    assert.equal(on(b, at("2026-12-30T00:00:00+07:00")), false, b);
    assert.equal(on(b, R3), true, `round3 ${b}`);
    assert.equal(on(b, at("2027-01-06T00:00:00+07:00")), false, b);
    assert.equal(on(b, EXTRA), b !== "ocip", `extra ${b}`);
  }
  for (const b of ["group3", "early"]) assert.equal(on(b, R2), false, b);
  assert.equal(on("idg", QUIET), true);
  assert.equal(on("idg", at("2026-12-11T23:59:59+07:00")), false);
  assert.equal(on("idg", at("2027-01-13T23:59:59+07:00")), true);
  assert.equal(on("idg", at("2027-01-14T00:00:00+07:00")), false);
});

test("resolution: open and closed modes, date overrides, package lists, states and labels", () => {
  const on = (base, t, ov) => SITE.packageOnSale(SITE.packages.find((p) => p.base === base), t, ov);
  const state = (id, t, ov) => SITE.effectiveRounds(ov, t).find((r) => r.id === id);
  // open: on whatever the dates say, with the default package list
  const opened = new Map([["round2", { mode: "open" }]]);
  assert.equal(on("full", QUIET, opened), true);
  assert.equal(on("group3", QUIET, opened), false);
  assert.equal(state("round2", QUIET, opened).state, "open");
  // closed: off inside the window
  const closed = new Map([["round2", { mode: "closed" }]]);
  assert.equal(on("full", R2, closed), false);
  assert.equal(state("round2", R2, closed).state, "closed");
  // a closed Round 2 does not close what Extra sells
  assert.equal(on("full", EXTRA, closed), true);
  // dates: moving the end later reopens the round after its default end
  const moved = new Map([["round2", { mode: "auto", to: "2027-01-10" }]]);
  assert.equal(on("full", at("2027-01-08T10:00:00+07:00"), moved), true);
  assert.equal(state("round2", R2, moved).label, "25 December 2026 to 10 January 2027");
  assert.equal(state("round2", R2, null).label, "25 to 29 December 2026");
  assert.equal(state("round2", at("2026-12-20T00:00:00+07:00"), null).state, "upcoming");
  // package list: only the listed packages are on sale; group3 can be added
  const list = new Map([["round2", { mode: "auto", packages: ["night", "group3"] }]]);
  assert.equal(on("night", R2, list), true); assert.equal(on("group3", R2, list), true); assert.equal(on("full", R2, list), false);
  // a plain object works as well, and a package open in two rounds is on sale while either is open
  assert.equal(on("full", R2, { round2: { mode: "closed" }, extra: { mode: "open" } }), true);
  // the IDG round does not depend on the Vietnam rounds
  assert.equal(on("idg", R2, { round2: { mode: "closed" } }), true);
});

test("resolution: the round stored on a new registration; an OC-opened round wins over a round open only by its dates", () => {
  const pkg = (b) => SITE.packages.find((p) => p.base === b);
  assert.equal(SITE.roundFor(pkg("full"), R2, null), "round2");
  assert.equal(SITE.roundFor(pkg("full"), R3, null), "round3");
  assert.equal(SITE.roundFor(pkg("full"), EXTRA, null), "extra");
  assert.equal(SITE.roundFor(pkg("idg"), QUIET, null), "idg");
  assert.equal(SITE.roundFor(pkg("full"), R2, new Map([["extra", { mode: "open" }]])), "extra");
  assert.equal(SITE.roundFor(pkg("full"), QUIET, null), null);
});

/* ---------- settings cache and fail safe ---------- */
test("settings: cached for a few seconds, refreshed after invalidate; a failed read falls back to the code defaults, never to everything open", async () => {
  let reads = 0, fail = false, t = 1000;
  const db = { query: async () => { reads++; if (fail) throw new Error("db down"); return { rows: [{ round_id: "round2", mode: "closed", date_from: null, date_to: null, packages: null, updated_at: new Date(), updated_by: "x" }] }; } };
  const s = createRoundSettings({ db, clock: () => t, logError: () => {} });
  assert.equal((await s.overrides()).get("round2").mode, "closed");
  await s.overrides(); assert.equal(reads, 1);
  t += 5001; await s.overrides(); assert.equal(reads, 2);
  s.invalidate(); await s.overrides(); assert.equal(reads, 3);
  fail = true; s.invalidate();
  const down = await s.overrides();
  assert.equal(down.size, 0); // defaults
  const eff = await s.effective(QUIET);
  assert.deepEqual([...eff.filter((r) => r.open).map((r) => r.id)], ["idg"]); // only the IDG window is open between Round 1 and Round 2
  assert.equal(SITE.packages.some((p) => SITE.packageOnSale(p, QUIET, down) && p.base !== "idg"), false);
  assert.equal(reads, 4); await s.overrides(); assert.equal(reads, 4); // the failure is cached briefly
  t += 1001; fail = false; assert.equal((await s.overrides()).get("round2").mode, "closed"); // and retried
});

test("settings: a missing table (old schema) behaves like an empty one", async () => {
  const db = { query: async () => { throw Object.assign(new Error('relation "registration_rounds" does not exist'), { code: "42P01" }); } };
  const s = createRoundSettings({ db, logError: () => {} });
  assert.equal((await s.overrides()).size, 0);
});

/* ---------- migration ---------- */
test("migration 041 is idempotent and the new backend works with the table empty", async () => {
  assert.deepEqual(await app.db.migrate(), []); // nothing left to apply
  const sql = fs.readFileSync(new URL("../migrations/041_round_settings.sql", import.meta.url), "utf8");
  await app.db.query(sql); await app.db.query(sql); // the file itself can run twice
  assert.equal((await app.db.query("SELECT COUNT(*)::int AS n FROM registration_rounds")).rows[0].n, 0);
  const q = await quote("full");
  assert.equal(q.code, "round_closed"); // defaults at the quiet clock
});

/* ---------- end to end through the API ---------- */
test("quote and create are refused with round_closed, accepted after the admin opens the round, refused again after closing, accepted after reopening", async () => {
  rules = QUIET;
  assert.equal((await quote("full")).code, "round_closed");
  const refused = await call("POST", "/api/orders", vnReg("full"));
  assert.equal(refused.status, 409); assert.equal(refused.json.code, "round_closed");

  assert.equal((await put("round2", { mode: "open", packages: ["full", "night"] })).status, 200);
  assert.equal((await quote("full")).ok, true);
  assert.equal((await quote("half")).code, "round_closed"); // not in this round's list
  const first = await call("POST", "/api/orders", vnReg("full"));
  assert.equal(first.status, 200, first.text);
  const code = first.json.order.code;
  assert.equal((await app.db.query("SELECT round_id FROM registrations WHERE code=$1", [code])).rows[0].round_id, "round2");

  assert.equal((await put("round2", { mode: "closed" })).status, 200);
  assert.equal((await quote("full")).code, "round_closed");
  assert.equal((await call("POST", "/api/orders", vnReg("full"))).json.code, "round_closed");
  // the registration made while the round was open is untouched
  const kept = await call("GET", `/api/admin/orders/${code}`, null, owner);
  assert.equal(kept.status, 200); assert.equal(kept.json.order.status, "in_review");

  assert.equal((await put("round2", { mode: "open" })).status, 200); // reopen
  assert.equal((await call("POST", "/api/orders", vnReg("full"))).status, 200);
  await reset();
});

test("a round follows its dates again after the admin switches it back to auto; moved dates reopen a finished round", async () => {
  rules = EXTRA; // Extra Round is open by its default dates
  assert.equal((await quote("ocip")).code, "round_closed");
  assert.equal((await quote("half")).ok, true);
  const x = await call("POST", "/api/orders", vnReg("full"));
  assert.equal(x.status, 200, x.text);
  assert.equal((await app.db.query("SELECT round_id FROM registrations WHERE code=$1", [x.json.order.code])).rows[0].round_id, "extra");
  rules = at("2027-01-12T10:00:00+07:00"); // after Extra ended
  assert.equal((await quote("full")).code, "round_closed");
  assert.equal((await put("extra", { mode: "auto", to: "2027-01-13" })).status, 200);
  assert.equal((await quote("full")).ok, true);
  const r = (await call("POST", "/api/admin/rounds/extra/reset", {}, owner)).json.round;
  assert.equal(r.source, "default"); assert.equal(r.to, "2027-01-10");
  assert.equal((await quote("full")).code, "round_closed");
  rules = QUIET;
});

test("Combo 3 stays closed until an admin adds it to a round", async () => {
  rules = R2;
  assert.equal((await quote("group3")).code, "round_closed");
  assert.equal((await put("round2", { mode: "auto", packages: ["full", "half", "ocip", "night", "group3"] })).status, 200);
  assert.equal((await quote("group3")).ok, true);
  await reset(); rules = QUIET;
});

test("IDG registrations follow only the IDG round and carry it", async () => {
  rules = QUIET;
  const r = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Intl One", email: "intl-one@example.org" }, registration: { package: "idg", nation: "Laos" } }, {}, "intl");
  assert.equal(r.status, 200, r.text);
  assert.equal((await app.db.query("SELECT round_id FROM registrations WHERE code=$1", [r.json.order.code])).rows[0].round_id, "idg");
  assert.equal((await put("round2", { mode: "closed" })).status, 200);
  assert.equal((await call("POST", "/api/orders", { kind: "registration", customer: { name: "Intl Two", email: "intl-two@example.org" }, registration: { package: "idg", nation: "Laos" } }, {}, "intl")).status, 200);
  await reset();
});

test("the IDG round closes after 13 January 2027 and is moved, closed and reopened by an admin", async () => {
  const order = () => call("POST", "/api/orders", { kind: "registration", customer: { name: `Intl ${++n}`, email: `intl-w${n}@example.org` }, registration: { package: "idg", nation: "Laos" } }, {}, "intl");
  const cfg = async () => (await call("GET", "/api/registration/config", null, {}, "intl")).json;
  const refused = async () => { const r = await order(); assert.equal(r.status, 409); assert.equal(r.json.code, "round_closed"); assert.deepEqual((await cfg()).openPackages, []); };
  rules = at("2027-01-13T23:59:59+07:00");
  assert.equal((await order()).status, 200);
  assert.deepEqual((await cfg()).openPackages, ["idg"]);
  assert.equal((await cfg()).rounds[0].label, "12 December 2026 to 13 January 2027");
  rules = at("2027-01-14T00:00:00+07:00");
  await refused();
  assert.equal((await put("idg", { mode: "auto", to: "2027-01-15" })).status, 200);
  assert.equal((await order()).status, 200);
  assert.equal((await cfg()).rounds[0].label, "12 December 2026 to 15 January 2027");
  assert.equal((await put("idg", { mode: "closed", packages: ["idg"] })).status, 200);
  await refused();
  assert.equal((await put("idg", { mode: "open" })).status, 200);
  assert.equal((await order()).status, 200);
  for (const packages of [[], ["full"], ["idg", "full"]]) assert.ok((await put("idg", { mode: "auto", packages })).json.fields.packages);
  const r = (await call("POST", "/api/admin/rounds/idg/reset", {}, owner)).json.round;
  assert.equal(r.source, "default"); assert.equal(r.to, "2027-01-13");
  rules = QUIET;
});

test("the registrationOpen master switch keeps its meaning", async () => {
  rules = R2;
  SITE.registrationOpen = false;
  try {
    assert.equal((await quote("full")).code, "closed");
    const c = await config();
    assert.deepEqual(c.openPackages, []);
    assert.equal(c.rounds.find((r) => r.id === "round2").open, false);
    assert.deepEqual(c.rounds.find((r) => r.id === "round2").onSale, []);
  } finally { SITE.registrationOpen = true; rules = QUIET; }
});

/* ---------- public config ---------- */
test("public config: old fields are still there; every round has id, name, label, state and the packages on sale", async () => {
  rules = R2;
  const c = await config();
  assert.ok(Array.isArray(c.openPackages)); assert.ok(c.serverTime); assert.equal(c.registrationOpen, true);
  assert.deepEqual([...c.openPackages].sort(), ["full", "full-south", "half", "half-south", "ocip", "ocip-south"]);
  const r2 = c.rounds.find((r) => r.id === "round2");
  for (const k of ["id", "name", "from", "label", "open", "packages", "state", "onSale"]) assert.ok(k in r2, k);
  assert.equal(r2.state, "open"); assert.equal(r2.open, true); assert.equal(r2.label, "25 to 29 December 2026");
  assert.equal(c.rounds.find((r) => r.id === "extra").state, "upcoming");
  assert.deepEqual(c.rounds.find((r) => r.id === "extra").onSale, []);
  await put("round2", { mode: "auto", to: "2026-12-31" });
  const moved = (await config()).rounds.find((r) => r.id === "round2");
  assert.equal(moved.to, "2026-12-31"); assert.equal(moved.label, "25 to 31 December 2026");
  assert.deepEqual((await call("GET", "/api/rounds")).json.rounds.find((r) => r.id === "round2").to, "2026-12-31");
  await reset(); rules = QUIET;
});

/* ---------- admin API ---------- */
test("admin API: GET shows effective settings, source, state and counts; PUT validates and rejects unknown fields", async () => {
  rules = R2;
  const g = await call("GET", "/api/admin/rounds", null, owner);
  assert.equal(g.status, 200);
  const r2 = g.json.rounds.find((r) => r.id === "round2");
  assert.equal(r2.source, "default"); assert.equal(r2.state, "open"); assert.equal(r2.mode, "auto"); assert.ok(r2.counts && typeof r2.counts.total === "number");
  assert.deepEqual(g.json.packages.map((p) => p.id), ["full", "half", "early", "ocip", "group3", "night"]);
  const intl = g.json.rounds.find((r) => r.id === "idg");
  assert.deepEqual([intl.editable, intl.packagesEditable, r2.packagesEditable], [true, false, true]);
  const bad = async (body, field, id = "round2") => {
    const r = await put(id, body);
    assert.equal(r.status, 400, JSON.stringify(body)); assert.equal(r.json.code, "validation_failed");
    if (field) assert.ok(r.json.fields[field], `${field} in ${JSON.stringify(r.json.fields)}`);
  };
  await bad({ mode: "maybe" }, "mode");
  await bad({}, "mode");
  await bad({ mode: "auto", price: 1 }, "price");
  await bad({ mode: "auto", from: "2026-13-01" }, "from");
  await bad({ mode: "auto", to: "26-12-2026" }, "to");
  await bad({ mode: "auto", from: "2026-12-30", to: "2026-12-29" }, "to");
  await bad({ mode: "auto", from: "2026-12-30" }, "to"); // later than the default end
  await bad({ mode: "auto", packages: ["full", "vip"] }, "packages");
  await bad({ mode: "auto", packages: ["idg"] }, "packages");
  await bad({ mode: "auto", packages: ["full", "full"] }, "packages");
  await bad({ mode: "auto", packages: "full" }, "packages");
  assert.equal((await put("nope", { mode: "auto" })).status, 404);
  assert.equal((await call("POST", "/api/admin/rounds/nope/reset", {}, owner)).status, 404);
  assert.equal((await app.db.query("SELECT COUNT(*)::int AS n FROM registration_rounds")).rows[0].n, 0); // nothing invalid was stored
  const ok = await put("round2", { mode: "auto", packages: ["night"], note: "Only the award night" });
  assert.equal(ok.status, 200); assert.deepEqual(ok.json.round.packages, ["night"]); assert.equal(ok.json.round.source, "override");
  assert.ok(ok.json.round.updatedBy); assert.ok(ok.json.round.updatedAt);
  await reset(); rules = QUIET;
});

test("admin API: counts per round and package use the stored round, and old rows fall back to the date rule", async () => {
  rules = R2;
  await put("round2", { mode: "auto", packages: ["full", "night"] });
  const made = await call("POST", "/api/orders", vnReg("night"));
  assert.equal(made.status, 200, made.text);
  await app.db.query("UPDATE registrations SET round_id=NULL WHERE code=$1", [made.json.order.code]); // an old row
  const g = (await call("GET", "/api/admin/rounds", null, owner)).json.rounds;
  const total = g.reduce((a, r) => a + r.counts.total, 0);
  assert.ok(total >= 1);
  await app.db.query("UPDATE registrations SET round_id='extra' WHERE code=$1", [made.json.order.code]);
  const g2 = (await call("GET", "/api/admin/rounds", null, owner)).json.rounds;
  assert.ok(g2.find((r) => r.id === "extra").counts.byPackage.night >= 1);
  await reset(); rules = QUIET;
});

test("admin API: a role without registration rights is refused, readers can look", async () => {
  const promo = await staff("promo"), fl = await staff("fl"), dele = await staff("dele");
  for (const h of [promo, fl]) {
    assert.equal((await put("round2", { mode: "open" }, h)).status, 403);
    assert.equal((await call("POST", "/api/admin/rounds/round2/reset", {}, h)).status, 403);
    assert.equal((await call("GET", "/api/admin/rounds", null, h)).status, 200);
    assert.equal((await call("GET", "/api/admin/rounds/log", null, h)).status, 200);
  }
  assert.equal((await call("GET", "/api/admin/rounds")).status, 401);
  assert.equal((await put("round2", { mode: "open" }, {})).status, 401);
  assert.equal((await put("round2", { mode: "auto", packages: ["night"] }, dele)).status, 200);
  await reset();
});

test("admin API: every write is in the change log with the admin identity, old and new value and the note; reset is logged too", async () => {
  await app.db.query("DELETE FROM registration_round_log");
  const dele = await staff("dele");
  await put("extra", { mode: "open", packages: ["full", "half"], note: "Open Half Delegate" }, dele);
  await call("POST", "/api/admin/rounds/extra/reset", {}, dele);
  await call("POST", "/api/admin/rounds/extra/reset", {}, dele); // already default: nothing to log
  const log = (await call("GET", "/api/admin/rounds/log", null, owner)).json.log;
  assert.equal(log.length, 2);
  const [reset1, update] = log; // newest first
  assert.equal(update.roundId, "extra"); assert.equal(update.action, "update"); assert.match(update.by, /^Staff \d+$/);
  assert.equal(update.old.mode, "auto"); assert.equal(update.new.mode, "open"); assert.deepEqual(update.new.packages, ["full", "half"]); assert.equal(update.note, "Open Half Delegate");
  assert.equal(reset1.action, "reset"); assert.equal(reset1.new.mode, "auto"); assert.deepEqual(reset1.old.packages, ["full", "half"]);
  assert.equal(update.roundName, "Extra Round"); assert.ok(update.at);
  await reset();
});

/* ---------- tracking tabs ---------- */
test("tracking: the stored round is used after the dates change; rows without one keep the date rule", () => {
  const madeInRound2 = at("2026-12-27T10:00:00+07:00");
  assert.equal(roundOf(madeInRound2, "full"), "round2");
  // the OC moves the rounds later: with the stored round the person stays where they were made
  assert.equal(roundOf(madeInRound2, "full", SITE.rounds, "round2"), "round2");
  const shifted = SITE.rounds.map((r) => (r.id === "round2" ? { ...r, from: "2027-02-01", to: "2027-02-05" } : r));
  assert.equal(roundOf(madeInRound2, "full", shifted, "round2"), "round2");
  assert.notEqual(roundOf(madeInRound2, "full", shifted, null), "round2"); // an old row follows the (moved) window rule
  assert.equal(roundOf(madeInRound2, "full", SITE.rounds, "gone"), "round2"); // an unknown stored id is ignored
});

test("the round written at creation is what the tracking model reads, even after the round's dates are changed", async () => {
  rules = R2;
  const made = await call("POST", "/api/orders", vnReg("full"));
  assert.equal(made.status, 200, made.text);
  await put("round2", { mode: "auto", from: "2026-12-26", to: "2026-12-26" });
  await put("extra", { mode: "auto", from: "2026-12-20", to: "2027-01-05" });
  const row = (await app.db.query("SELECT round_id, EXTRACT(EPOCH FROM created_at)*1000 AS c FROM registrations WHERE code=$1", [made.json.order.code])).rows[0];
  assert.equal(row.round_id, "round2");
  const { loadModel } = await import("../src/trackingModel.js");
  const model = await loadModel({ db: app.db, table: [["code", "member_no", "dueAt", "overdue"]], answers: new Map(), now: R2 });
  assert.equal(model.registrations.find((r) => r.code === made.json.order.code).round, "round2");
  await reset(); rules = QUIET;
});
