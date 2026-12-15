import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMailer } from "../src/mail.js";
import { createMemoryStorage } from "../src/storage.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Admin window on a registration: edit answers, move to another package at any stage (money differences go to the adjustments backlog), add files. */
const NOW = Date.parse("2026-12-12T10:00:00+07:00");
SITE.roundsNowOverride = "2026-12-12T10:00:00+07:00";
const ADMIN = "edit-admin-token-for-tests";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const price = (id) => SITE.packages.find((p) => p.id === id).price;
let app, base, n = 0;

before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", UPLOAD_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: createMailer(), now: () => NOW, roundsNow: () => NOW, storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const place = async (pkg = "early", extra = {}) => {
  const r = await call("POST", "/api/orders", {
    kind: "registration", customer: { name: `Edit Test ${++n}`, email: `ed${n}@example.org`, phone: "0900000000" },
    registration: { package: pkg, entity: "Hanoi", role: "Member", ...extra }
  }, { "x-region": "vn" });
  assert.equal(r.status, 200, r.text);
  return r.json.order.code;
};
const row = async (sql, p) => (await app.db.query(sql, p)).rows[0];
const patch = (code, body) => call("PATCH", `/api/admin/orders/${code}`, body, adminH);

test("editing answers updates the registration, the registration columns and the audit log (sensitive values by key only)", async () => {
  const code = await place();
  const r = await patch(code, { fields: { phone: "0911 222 333", why_attend: "  To learn.  ", id_number: "079123456789" }, note: "typo" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.registration.why_attend, "To learn.");
  const o = await row("SELECT phone, name FROM registrations WHERE code=$1", [code]);
  assert.equal(o.phone, "0911 222 333");
  const reg = JSON.parse((await row("SELECT data_json FROM registration_forms WHERE registration_code=$1", [code])).data_json);
  assert.equal(reg.id_number, "079123456789");
  const log = await row("SELECT by_user, kind, changes, note FROM registration_edits WHERE registration_code=$1", [code]);
  assert.equal(log.kind, "fields"); assert.equal(log.note, "typo");
  assert.equal(JSON.parse(log.changes).id_number, "changed");
  assert.ok(!log.changes.includes("079123456789"));
});

test("an unknown or blocked field, an empty change and a missing login are refused", async () => {
  const code = await place();
  assert.equal((await patch(code, { fields: { nope: "x" } })).status, 400);
  assert.equal((await patch(code, { fields: { package: "full" } })).status, 400);
  assert.equal((await patch(code, { fields: { full_name: " " } })).status, 400);
  assert.equal((await patch(code, { fields: { phone: "" }, extra: 1 })).status, 400);
  assert.equal((await patch(code, {})).status, 400);
  assert.equal((await call("PATCH", `/api/admin/orders/${code}`, { fields: { phone: "1" } })).status, 401);
});

test("a duplicate ID number among live registrations is refused", async () => {
  const a = await place(), b = await place();
  assert.equal((await patch(a, { fields: { id_number: "001 234 567 890" } })).status, 200);
  const r = await patch(b, { fields: { id_number: "001234567890" } });
  assert.equal(r.status, 409); assert.equal(r.json.code, "duplicate_id_number");
});

test("pending registration: a package change is logged without an action", async () => {
  const code = await place("early");
  assert.equal((await call("POST", `/api/admin/orders/${code}/approve`, {}, adminH)).status, 200);
  const before = await row("SELECT amount, transfer_content FROM registrations WHERE code=$1", [code]);
  const r = await patch(code, { package: "full", note: "Review note" });
  assert.equal(r.status, 200, r.text);
  const o = await row("SELECT package_id, amount, provider_amount, items_json, transfer_content FROM registrations WHERE code=$1", [code]);
  assert.equal(o.package_id, "full");
  assert.equal(Number(o.amount), price("full"));
  assert.equal(Number(o.provider_amount), Number(o.amount));
  assert.equal(JSON.parse(o.items_json)[0].id, "full");
  assert.notEqual(o.transfer_content, before.transfer_content);
  const list = await call("GET", `/api/admin/orders/${code}/adjustments`, null, adminH);
  assert.equal(list.json.adjustments.length, 1);
  const a = list.json.adjustments[0];
  assert.equal(a.id, r.json.adjustmentId); assert.equal(a.kind, "package_change"); assert.equal(a.status, "waived");
  assert.deepEqual(a.changeDetails, { package: { from: "early", to: "full" }, amount: { from: price("early"), to: price("full") }, difference: price("full") - price("early"), note: "Review note" });
  assert.ok(a.createdBy);
  assert.equal((await call("PATCH", `/api/admin/adjustments/${a.id}`, { status: "collected" }, adminH)).status, 409);
  assert.equal((await call("POST", `/api/admin/adjustments/${a.id}/notified`, {}, adminH)).status, 409);
  const unnotified = await call("GET", "/api/admin/adjustments?notified=false", null, adminH);
  assert.ok(!unnotified.json.adjustments.some((item) => item.id === a.id));
  const filtered = await call("GET", "/api/admin/adjustments?kind=package_change", null, adminH);
  assert.ok(filtered.json.adjustments.some((item) => item.id === a.id));
  const registrations = await call("GET", "/api/admin/orders?stage=awaiting_payment", null, adminH);
  assert.deepEqual(registrations.json.orders.find((item) => item.code === code).adjustments, { total: 1, active: 0, cancellations: 0 });
  const edit = await row("SELECT kind, changes FROM registration_edits WHERE registration_code=$1 AND kind='package'", [code]);
  assert.equal(JSON.parse(edit.changes).package.to, "full");
});

test("paid registration: the package can still change; the difference lands in the backlog as an extra payment or a refund", async () => {
  const code = await place("early");
  await app.db.query("UPDATE registrations SET status='PAID' WHERE code=$1", [code]);
  const up = await patch(code, { package: "full" });
  assert.equal(up.status, 200, up.text);
  assert.ok(up.json.warnings.includes("topup_needed"));
  const topup = await row("SELECT kind, amount, status FROM registration_adjustments WHERE registration_code=$1 AND kind='package_topup'", [code]);
  assert.equal(Number(topup.amount), price("full") - price("early")); assert.equal(topup.status, "recorded");
  const down = await patch(code, { package: "half", half: SITE.halves[0].id });
  assert.equal(down.status, 200, down.text);
  assert.ok(down.json.warnings.includes("refund_needed"));
  const refund = await row("SELECT kind, amount FROM registration_adjustments WHERE registration_code=$1 AND kind='package_refund'", [code]);
  assert.equal(Number(refund.amount), price("full") - price("half"));
  const o = await row("SELECT status, package_id, half_choice FROM registrations WHERE code=$1", [code]);
  assert.deepEqual([o.status, o.package_id, o.half_choice], ["PAID", "half", SITE.halves[0].id]);
  const list = await call("GET", "/api/admin/adjustments?kind=package_refund", null, adminH);
  assert.ok(list.json.adjustments.some((a) => a.orderCode === code));
});

test("pending registration with proof: package changes in either direction create neutral logs", async () => {
  const code = await place("early");
  await app.db.query("INSERT INTO registration_files (id, registration_code, kind, object_key, content_type, size_bytes, created_at) VALUES ($1,$2,'payment_proof',$3,'image/jpeg',1,now())", [`proof-${code}`, code, `proof-${code}`]);
  for (const pkg of ["full", "early"]) {
    const r = await patch(code, { package: pkg });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.adjustmentId);
    assert.ok(!r.json.warnings.includes("topup_needed") && !r.json.warnings.includes("refund_needed"));
    assert.equal(Number((await row("SELECT amount FROM registrations WHERE code=$1", [code])).amount), price(pkg));
  }
  assert.equal((await row("SELECT count(*)::int AS n FROM registration_adjustments WHERE registration_code=$1 AND kind='package_change'", [code])).n, 2);
  assert.equal((await row("SELECT count(*)::int AS n FROM registration_edits WHERE registration_code=$1 AND kind='package'", [code])).n, 2);
});

test("a half package needs a half choice; an expired registration and a group or international registration are refused", async () => {
  const code = await place("early");
  const noHalf = await patch(code, { package: "half" });
  assert.equal(noHalf.status, 400); assert.equal(noHalf.json.code, "half_required");
  await app.db.query("UPDATE registrations SET status='EXPIRED' WHERE code=$1", [code]);
  const gone = await patch(code, { fields: { phone: "1" } });
  assert.equal(gone.status, 409); assert.equal(gone.json.code, "not_editable");
  const grp = await place("early");
  assert.equal((await patch(grp, { package: "group3" })).status, 409);
  const bad = await patch(grp, { package: "does-not-exist" });
  assert.equal(bad.status, 400);
});

test("admin upload adds a file to a registration, lists it and logs it; a merch or expired order has none", async () => {
  const code = await place("early");
  const up = await fetch(`${base}/api/admin/orders/${code}/files/id_front`, { method: "POST", headers: { "Content-Type": "image/jpeg", ...adminH, "X-File-Name": "front.jpg" }, body: JPEG });
  const j = await up.json();
  assert.equal(up.status, 200, JSON.stringify(j));
  assert.equal(j.file.kind, "id_front");
  const list = await call("GET", `/api/admin/orders/${code}/files`, null, adminH);
  assert.equal(list.json.files.length, 1);
  const log = await row("SELECT kind, changes FROM registration_edits WHERE registration_code=$1 AND kind='file'", [code]);
  assert.equal(JSON.parse(log.changes).added, "id_front");
  const noAuth = await fetch(`${base}/api/admin/orders/${code}/files/id_front`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: JPEG });
  assert.equal(noAuth.status, 401);
  const merch = await call("POST", "/api/merch/orders", { kind: "merch", customer: { name: "M", email: "m@example.org" }, items: [{ id: "keychain", qty: 1 }] }, { "x-region": "vn" });
  const m = await fetch(`${base}/api/admin/orders/${merch.json.order.code}/files/id_front`, { method: "POST", headers: { "Content-Type": "image/jpeg", ...adminH }, body: JPEG });
  assert.equal(m.status, 404);
});

test("the edit window lists the packages a registration may move to", async () => {
  const code = await place("early");
  const r = await call("GET", `/api/admin/orders/${code}/edit`, null, adminH);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.packages.some((p) => p.id === "full") && !r.json.packages.some((p) => p.id === "group3" || p.id === "idg"));
  assert.equal(r.json.packageLocked, false);
});

test("GET /api/admin/order-options returns the editor choices without voucher fields", async () => {
  const r = await call("GET", "/api/admin/order-options", null, adminH);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ok, true);
  assert.ok(r.json.packages.length > 0);
  for (const p of r.json.packages) {
    assert.deepEqual(Object.keys(p).sort(), ["delegateType", "id", "name"]);
    assert.ok(["vn", "idg"].includes(p.delegateType));
  }
  assert.ok(r.json.packages.some((p) => p.id === "idg" && p.delegateType === "idg"));
  assert.ok(Array.isArray(r.json.entities));
  assert.ok(Array.isArray(r.json.types));
  assert.ok(!JSON.stringify(r.json).includes("needsVoucher"));
  assert.equal((await call("GET", "/api/admin/order-options")).status, 401);
});
