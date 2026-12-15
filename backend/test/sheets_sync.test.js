import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { createSheetsClient, metadataTokenProvider } from "../src/sheets.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* One-way copy of registrations to Google Sheets, against a local stand-in for the Sheets API. */
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";
const NOW = Date.parse("2026-12-17T10:00:00+07:00");
const AUTH = { Authorization: "Bearer admin-token-for-tests" };
let app, base, fake, n = 0;

/* Records calls; `fail` makes the next calls answer with that status. */
function fakeSheets() {
  const s = { tabs: new Map(), calls: [], fail: 0, tokens: 0 };
  s.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/computeMetadata/")) { s.tokens += 1; return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 }); }
    const body = init.body ? JSON.parse(init.body) : null;
    s.calls.push({ method: init.method, url: u, body, auth: init.headers?.Authorization });
    if (s.fail) return new Response("secret-body-should-not-leak", { status: s.fail });
    if (u.includes("?fields=")) return new Response(JSON.stringify({ sheets: [...s.tabs.keys()].map((title) => ({ properties: { title } })) }), { status: 200 });
    if (u.endsWith("/spreadsheets/sheet-id-1:batchUpdate")) { for (const r of body.requests) s.tabs.set(r.addSheet.properties.title, []); return new Response("{}", { status: 200 }); }
    if (u.endsWith("/values:batchClear")) {
      for (const r of body.ranges) {
        const [t, cols] = r.replace(/'/g, "").split("!");
        const last = cols ? cols.split(":")[1].split("").reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) : Infinity;
        s.tabs.set(t, (s.tabs.get(t) || []).map((row) => row.map((v, i) => (i < last ? "" : v))));
      }
      return new Response("{}", { status: 200 });
    }
    if (u.endsWith("/values:batchUpdate")) {
      assert.equal(body.valueInputOption, "RAW");
      for (const d of body.data) {
        const t = d.range.split("!")[0].replace(/'/g, "");
        const old = s.tabs.get(t) || [];
        s.tabs.set(t, d.values.map((row, i) => [...row, ...(old[i] || []).slice(row.length)]));
      }
      return new Response("{}", { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  return s;
}

before(async () => {
  fake = fakeSheets();
  const sheets = createSheetsClient({ spreadsheetId: "sheet-id-1", tokenProvider: metadataTokenProvider({ fetchImpl: fake.fetch }), fetchImpl: fake.fetch, base: "http://sheets.test" });
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT", ADMIN_TOKEN: "admin-token-for-tests" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage(), sheets, sheetsManual: true
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); app.syncWorker.stop(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const place = (over = {}, name = `Sync Person ${++n}`) => call("POST", "/api/orders", {
  kind: "registration", customer: { name, email: `sync${n}@example.org`, phone: "0900000000" },
  registration: {
    form: "v2", package: "full", entity: "Hanoi", date_of_birth: "2003-05-17", gender: "Female", id_number: `0020${String(n).padStart(8, "0")}`,
    social_link: "https://facebook.com/someone", function: "iGV", role: "Team Member", expected_role: "Team Leader", tshirt_size: "M",
    why_attend: "To learn.", contribution: "Plan.", agenda_expectation: "Good.", tribe_expectation: "Meet.", food_preference: "None", medical: "N/A",
    room_arrangement: "No preference", emergency_contact: "A Parent - 0900000000 - Mother", night_expectation: "Fun.", consent: true, ack_english: true, ...over
  }
});

test("nothing is sent when nothing changed, and the admin status says so", async () => {
  assert.equal(await app.syncWorker.runOnce(), "synced", "the first run after a start is a full rewrite, even with nothing changed");
  const calls = fake.calls.length;
  assert.equal(await app.syncWorker.runOnce(), "idle");
  assert.equal(fake.calls.length, calls);
  const st = await call("GET", "/api/admin/sync/status", null, AUTH);
  assert.equal(st.json.enabled, true);
  assert.equal(st.json.pendingChanges, 0);
});

test("a Vietnam registration reaches the Vietnam Registration tab with its answers; the IDG tab has its own columns; tokens never reach the Sheet", async () => {
  const r = await place({ why_attend: "=HYPERLINK(\"http://evil\")" }, "=Evil Name");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(await app.syncWorker.runOnce(), "synced");
  const vn = fake.tabs.get("Vietnam Registration");
  const idg = fake.tabs.get("IDG Registration");
  assert.ok(vn && idg, "one tab per delegate type");
  assert.ok(!fake.tabs.has("Orders") && !fake.tabs.has("Answers"), "no separate Orders or Answers tab");
  const head = vn[0];
  assert.ok(["Order code", "Stage", "Paid at (UTC)", "Host form submitted at (UTC)", "Discount code", "Group code", "Member number (1 = the person who registered)", "Payment method"].every((h) => !head.includes(h) && !idg[0].includes(h)), "the columns the OC does not want are not written");
  const WHY = "Why do you want to attend ILEAD 2027?";
  assert.ok(head.includes("National ID number") && head.includes(WHY), "registration columns, then the questions of the form");
  assert.ok(!head.includes("Country of citizenship") && !head.includes("Do you need a visa to enter Vietnam?"), "no IDG-only column on the Vietnam tab");
  assert.ok(!head.some((h) => /^[a-z_]+$/i.test(h) && h.includes("_")), "every column is titled with its question, not its key");
  assert.ok(idg[0].includes("Country of citizenship") && idg[0].includes("Do you need a visa to enter Vietnam?") && idg[0].includes("Transport support (N/A if none)"), "IDG columns");
  assert.ok(!idg[0].includes("National ID number"), "no Vietnam-only column on the IDG tab");
  const row = vn.find((x) => x.includes("'=Evil Name"));
  assert.ok(row, "the registration row is in the Vietnam tab");
  assert.ok(!idg.some((x) => x.includes("'=Evil Name")), "and not in the IDG tab");
  assert.equal(row.length, head.length, "every row has every column");
  assert.ok(row.includes("'=Evil Name"), "a name starting with = is stored as text");
  assert.equal(row[head.indexOf(WHY)], "'=HYPERLINK(\"http://evil\")", "the answer sits on the same row as the registration");
  assert.ok(!JSON.stringify([vn, idg]).includes(r.json.pollToken || "no-token"), "poll token is not copied");
  assert.ok(fake.calls.every((c) => c.auth === "Bearer tok"));
});

test("columns to the right of the written area are left as they are, and stale rows below are cleared", async () => {
  const head = fake.tabs.get("Vietnam Registration")[0];
  const width = head.length;
  const v = fake.tabs.get("Vietnam Registration");
  v[0] = [...v[0], "OC note column"];
  v[1] = [...v[1], "keep me"];
  v.push(["stale row from an earlier, longer export"]);
  const st = await call("POST", "/api/admin/sync/resync", {}, AUTH);
  assert.equal(st.json.result, "synced");
  const after = fake.tabs.get("Vietnam Registration");
  assert.equal(after[0][width], "OC note column");
  assert.equal(after[1][width], "keep me");
  assert.ok(!after.some((r) => String(r[0]).startsWith("stale row")), "rows below the data are cleared");
});

test("a failing Sheet backs off, keeps the change pending, shows only a short code, and never blocks a registration", async () => {
  fake.fail = 500;
  const r = await place();
  assert.equal(r.status, 200);
  assert.equal(await app.syncWorker.runOnce(), "failed");
  const st = await call("GET", "/api/admin/sync/status", null, AUTH);
  assert.equal(st.json.lastError, "sheets_http_500");
  assert.ok(st.json.pendingChanges > 0 && st.json.failures === 1);
  assert.ok(!JSON.stringify(st.json).includes("secret-body"), "the response body is never stored");
  assert.equal(await app.syncWorker.runOnce(), "skipped", "inside the backoff window");
  fake.fail = 0;
  const forced = await call("POST", "/api/admin/sync/resync", {}, AUTH);
  assert.equal(forced.json.result, "synced");
  const after = await call("GET", "/api/admin/sync/status", null, AUTH);
  assert.equal(after.json.pendingChanges, 0);
  assert.equal(after.json.failures, 0);
  assert.equal(after.json.lastError, null);
});

test("sync endpoints need the admin token", async () => {
  assert.equal((await call("GET", "/api/admin/sync/status")).status, 401);
  assert.equal((await call("POST", "/api/admin/sync/resync", {})).status, 401);
});
