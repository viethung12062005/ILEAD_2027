import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { loadPrivateConfig, PRIVATE_CONFIG_PRESENT, SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs, EARLY_BIRD_FIXTURE } from "./helpers.js";

/* The private pricing config (fees, discount tiers, deadlines, per-audience fee policy) is not in the repo. Tests run on the FAKE fixture. */
const FIX = JSON.parse(fs.readFileSync(new URL("./private-config.fixture.json", import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};

/* Every number and string in a JSON value. */
function leaves(v, out = { numbers: new Set(), strings: [] }) {
  if (typeof v === "number") out.numbers.add(v);
  else if (typeof v === "string") out.strings.push(v);
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => leaves(x, out));
  return out;
}
const flat = (o) => Object.values(o).flatMap((x) => (typeof x === "object" && x ? flat(x) : [x]));
const vnNumbers = [...Object.values(FIX.vn.prices).flatMap(flat), FIX.vn.lateFine.baseVnd, FIX.vn.lateFine.merchVnd, FIX.vn.feeDeadlines.lateFineVnd];
const idgNumbers = [FIX.idg.feeVnd, FIX.idg.lateFineVnd, FIX.idg.lateFineUsdApprox, FIX.idg.bankHoldDays, ...FIX.idg.vouchers.flatMap((v) => [v.percent, v.quota])];
const vnPhrases = [...FIX.vn.policy.late, ...FIX.vn.policy.cancellation, ...FIX.vn.policy.substitution, FIX.vn.policy.transfer, ...FIX.vn.faq.flat(), ...FIX.vn.paymentDeadlines.flat(), ...FIX.vn.feeDeadlines.rounds.map((r) => r.label)];
const idgPhrases = [...FIX.idg.policy.late, ...FIX.idg.policy.cancellation, FIX.idg.policy.transfer, ...FIX.idg.faq.flat(), FIX.idg.deadline, FIX.idg.noCancelAfter, FIX.idg.cancelFreeUntil, FIX.idg.method, ...FIX.idg.vouchers.map((v) => v.code), ...FIX.idg.vouchers.map((v) => v.label)];

/* `res` must carry none of the numbers or phrases of the other audience. */
function assertNoLeak(res, otherNumbers, otherPhrases, what) {
  const { numbers, strings } = leaves(res.json);
  for (const x of otherNumbers) assert.ok(!numbers.has(x), `${what}: number ${x} of the other audience`);
  for (const ph of otherPhrases) assert.ok(!res.text.includes(JSON.stringify(ph).slice(1, -1)) && !strings.some((s) => s.includes(ph)), `${what}: phrase of the other audience (${ph})`);
}

test("the catalog runs on the fixture pricing config, not on the placeholders", () => {
  assert.equal(PRIVATE_CONFIG_PRESENT, true);
  const pkg = (id) => SITE.packages.find((p) => p.id === id);
  assert.equal(pkg("full").price, FIX.vn.prices.full.north); assert.equal(pkg("full-south").price, FIX.vn.prices.full.south);
  assert.equal(pkg("night").price, FIX.vn.prices.night.all);
  assert.equal(pkg("idg").price, FIX.idg.feeVnd);
  assert.deepEqual([...SITE.vouchers.filter((v) => /^IDGTIER/.test(v.code)).map((v) => v.code)], FIX.idg.vouchers.map((v) => v.code));
  assert.deepEqual([...SITE.policy.vn.late], FIX.vn.policy.late); assert.deepEqual([...SITE.policy.idg.late], FIX.idg.policy.late);
});

test("config: Vietnam never receives IDG amounts or fee policy, IDG never receives Vietnam amounts or fee policy", async () => {
  const vn = await call("GET", "/api/registration/config", null, { "x-region": "vn" });
  const intl = await call("GET", "/api/registration/config", null, { "x-region": "intl" });
  assert.equal(vn.status, 200); assert.equal(intl.status, 200);
  assertNoLeak(vn, idgNumbers, idgPhrases, "vn config");
  assertNoLeak(intl, vnNumbers, vnPhrases, "intl config");
  /* and each one does carry its own values */
  assert.ok(leaves(vn.json).numbers.has(FIX.vn.prices.full.north) && leaves(vn.json).numbers.has(FIX.vn.feeDeadlines.lateFineVnd));
  assert.ok(leaves(intl.json).numbers.has(FIX.idg.feeVnd) && leaves(intl.json).numbers.has(FIX.idg.lateFineVnd));
});

test("quote and order responses carry only the buyer's own audience values", async () => {
  const vnQuote = await call("POST", "/api/quote", { registration: { package: "early", form: "v2" } }, { "x-region": "vn" });
  const idgQuote = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "intl" });
  assert.equal(vnQuote.json.amount, FIX.vn.prices.early.north); assert.equal(idgQuote.json.amount, FIX.idg.feeVnd);
  const vnOrder = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Priv Vn", email: `pv${++n}@example.org` }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" });
  const idgOrder = await call("POST", "/api/orders", { kind: "registration", customer: { name: "Priv Intl", email: `pi${++n}@example.org` }, registration: { package: "idg", nation: "Laos" } }, { "x-region": "intl" });
  assert.equal(vnOrder.status, 200, vnOrder.text); assert.equal(idgOrder.status, 200, idgOrder.text);
  for (const [r, what] of [[vnQuote, "vn quote"], [vnOrder, "vn order"]]) assertNoLeak(r, idgNumbers.filter((x) => x !== FIX.vn.prices.early.north), idgPhrases, what);
  for (const [r, what] of [[idgQuote, "intl quote"], [idgOrder, "intl order"]]) assertNoLeak(r, vnNumbers, vnPhrases, what);
  /* a Vietnam buyer cannot price the IDG package, nor an IDG buyer a Vietnam one */
  const cross = await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "vn" });
  assert.notEqual(cross.status, 200);
  assertNoLeak(cross, idgNumbers, idgPhrases, "vn quote of idg");
});

test("loadPrivateConfig: env wins over the file, a missing file is none, bad JSON fails without echoing the content", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "privcfg-"));
  const file = path.join(dir, "p.json");
  fs.writeFileSync(file, JSON.stringify({ vn: { from: "file" }, idg: {} }));
  assert.equal(loadPrivateConfig({ PRIVATE_CONFIG_FILE: path.join(dir, "missing.json") }).source, "none");
  assert.equal(loadPrivateConfig({ PRIVATE_CONFIG_FILE: file }).source, "file");
  const viaEnv = loadPrivateConfig({ PRIVATE_CONFIG_JSON: JSON.stringify({ vn: { from: "env" }, idg: {} }), PRIVATE_CONFIG_FILE: file });
  assert.equal(viaEnv.source, "env"); assert.equal(viaEnv.config.vn.from, "env");
  const SECRET = "SECRET-NUMBER-8675309";
  assert.throws(() => loadPrivateConfig({ PRIVATE_CONFIG_JSON: `{"vn": "${SECRET}"` }), (e) => /not valid JSON/.test(e.message) && !e.message.includes(SECRET));
  assert.throws(() => loadPrivateConfig({ PRIVATE_CONFIG_JSON: JSON.stringify({ vn: SECRET }) }), (e) => /"vn" and "idg"/.test(e.message) && !e.message.includes(SECRET));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("production refuses to start without the private pricing config, and starts with it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "privcfg-"));
  const base = {
    PATH: process.env.PATH, NODE_ENV: "production", PORT: "0", SITE_URL: "https://example.org", ALLOWED_ORIGINS: "https://example.org",
    REGION_SECRET: "x".repeat(40), MAIL_DISABLED: "true", DATABASE_URL: "postgres://nobody:nobody@127.0.0.1:1/none",
    PRIVATE_CONFIG_FILE: path.join(dir, "missing.json")
  };
  const run = (extra) => spawnSync(process.execPath, ["src/server.js"], { cwd: new URL("..", import.meta.url), env: { ...base, ...extra }, encoding: "utf8", timeout: 20000 });
  const without = run({});
  assert.notEqual(without.status, 0);
  assert.match(without.stderr, /private pricing config is required in production/);
  /* with the config the check passes (it then stops at the unreachable database, not at the pricing config) */
  const withCfg = run({ PRIVATE_CONFIG_JSON: JSON.stringify(FIX) });
  assert.doesNotMatch(withCfg.stderr, /private pricing config/);
  for (const out of [without.stdout, without.stderr, withCfg.stdout, withCfg.stderr]) assert.ok(!out.includes(String(FIX.idg.feeVnd)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the IDG dollar price from the private config reaches the site config", () => {
  assert.equal(FIX.idg.feeUsd, 100);
  assert.equal(SITE.idg.feeUsd, FIX.idg.feeUsd);
});

test("Early Bird (IDG only): its amount, slot count and tag never appear in a Vietnam response; the fixture keys load into the catalog", async () => {
  assert.deepEqual(JSON.parse(JSON.stringify(EARLY_BIRD_FIXTURE)), { slots: FIX.idg.earlyBird.slots, feeVnd: FIX.idg.earlyBird.feeVnd, transferLabel: FIX.idg.earlyBird.transferLabel });
  SITE.idg.earlyBird = EARLY_BIRD_FIXTURE;
  try {
    const needles = [String(FIX.idg.earlyBird.feeVnd), "idgEarlyBird", "earlyBirdRemaining", FIX.idg.earlyBird.transferLabel];
    const vn = [
      await call("GET", "/api/registration/config", null, { "x-region": "vn" }),
      await call("POST", "/api/quote", { registration: { package: "early", form: "v2" } }, { "x-region": "vn" }),
      await call("POST", "/api/quote", { registration: { package: "idg", form: "v2" } }, { "x-region": "vn" }),
      await call("POST", "/api/orders", { kind: "registration", customer: { name: "Priv Vn", email: `pv${++n}@example.org` }, registration: { package: "early", entity: "Hanoi", role: "Member" } }, { "x-region": "vn" })
    ];
    for (const r of vn) for (const x of needles) assert.ok(!r.text.includes(x), `vn response carries ${x}`);
    const intl = await call("GET", "/api/registration/config", null, { "x-region": "intl" });
    assert.equal(intl.json.idgEarlyBird.amount, FIX.idg.earlyBird.feeVnd); assert.equal(intl.json.idgEarlyBird.slots, FIX.idg.earlyBird.slots);
  } finally { SITE.idg.earlyBird = null; }
});
