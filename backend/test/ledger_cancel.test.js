import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMemoryStorage } from "../src/storage.js";
import { COLLECTED_SQL } from "../src/registration-live.js";
import { SITE } from "../src/catalog.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";

/* Phase 2: cancel with ledger rows and a suggested refund, the VAT flag, finance attachments, and the overdue list filter. Fake data only. */
SITE.roundsNowOverride = "2026-12-19T10:00:00+07:00";
const NOW = Date.parse("2026-12-19T10:00:00+07:00");
let rules = NOW;
const ADMIN = "admin-token-for-tests", PW = "correct horse battery";
const AUTH = { Authorization: `Bearer ${ADMIN}` };
const sent = [];
const signed = []; // the options every signed link was asked with
let app, base, n = 0, storage;

before(async () => {
  storage = createMemoryStorage();
  const sign = storage.signedGetUrl;
  storage.signedGetUrl = async (key, ttl, name, opts) => { signed.push({ key, ttl, name, opts }); return sign(key, ttl, name, opts); };
  app = createApp({
    env: { NODE_ENV: "test", PAYMENT_PROVIDER: "mock", PAYMENT_MODE: "manual", BANK_ACCOUNT_NO: "0000000000", BANK_ACCOUNT_NAME: "TEST ACCOUNT",
      ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "1000", LOOKUP_RATE_LIMIT: "1000", ADMIN_RATE_LIMIT: "1000", ADMIN_LOGIN_RATE_LIMIT: "1000", ADMIN_LOGIN_EMAIL_RATE_LIMIT: "1000" },
    db: await openDbForTest(), mailer: { async send(m) { sent.push(m); } }, storage, now: () => NOW, roundsNow: () => rules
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
const admin = (method, path, body) => call(method, path, body, AUTH);
const upload = async (code, kind, bytes, type, headers = {}, h = AUTH) => {
  const r = await fetch(`${base}/api/admin/orders/${code}/attachments/${kind}`, { method: "POST", headers: { ...h, "Content-Type": type, ...headers }, body: bytes });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const at = (iso) => { rules = Date.parse(iso); };
const place = async (pkg = "full") => {
  rules = NOW; // registrations are placed in an open round, whatever date the test then probes
  const r = pkg === "idg"
    ? await call("POST", "/api/orders", { kind: "registration", paymentMethod: "bank", customer: { name: `Led Intl ${++n}`, email: `ledi${n}@example.org` }, registration: { package: "idg", nation: "Laos" } }, { "x-region": "intl" })
    : await call("POST", "/api/orders", { kind: "registration", customer: { name: `Led Person ${++n}`, email: `led${n}@example.org`, phone: "0900000000" }, registration: { package: pkg, entity: "Test LC", role: "Member" } });
  assert.equal(r.status, 200, r.text);
  return { code: r.json.order.code, amount: r.json.order.amount };
};
const approve = async (o) => assert.equal((await admin("POST", `/api/admin/orders/${o.code}/approve`, {})).status, 200);
const pay = async (o) => { await approve(o); const r = await admin("POST", `/api/admin/orders/${o.code}/confirm`, { by: "OC" }); assert.equal(r.status, 200, r.text); return o; };
const ledger = async (code) => (await app.db.query("SELECT id, kind, direction, amount, suggested_amount, status, reference, done_by, reason FROM registration_adjustments WHERE registration_code=$1 ORDER BY seq", [code])).rows;
const suggestion = async (code) => (await admin("GET", `/api/admin/orders/${code}/adjustments`)).json.suggestions.cancellation;
const mkUser = async (role) => {
  const email = `ledstaff${++n}@example.org`;
  assert.equal((await admin("POST", "/api/admin/users", { email, name: `Staff ${n}`, role, password: PW })).status, 201);
  const l = await call("POST", "/api/admin/login", { email, password: PW });
  return { Authorization: `Bearer ${l.json.token}` };
};

test("cancellation tier: free to the end of 27 Dec 2026, 5 days after Round 1 (UTC+7), a suggestion that nothing applies by itself", async () => {
  const dom = await pay(await place());
  at("2026-12-27T23:59:00+07:00");
  let c = await suggestion(dom.code);
  assert.equal(c.tier, "free", JSON.stringify(c)); assert.equal(c.feePercent, 0); assert.equal(c.refundAmount, dom.amount); assert.equal(c.paidAmount, dom.amount);
  assert.equal(c.freeUntil, new Date("2026-12-27T23:59:59+07:00").toISOString());
  assert.equal(c.cutoff, new Date("2027-01-20T22:00:00+07:00").toISOString());
  at("2026-12-27T23:59:58+07:00"); assert.equal((await suggestion(dom.code)).tier, "free");
  at("2026-12-28T00:00:00+07:00"); // the boundary: 27 Dec 23:59 is free, 28 Dec 00:00 is not
  c = await suggestion(dom.code);
  assert.equal(c.tier, "half"); assert.equal(c.feePercent, 40); assert.equal(c.refundAmount, Math.round(dom.amount * 0.6)); assert.equal(c.feeAmount, dom.amount - c.refundAmount);
  at("2027-01-20T21:59:00+07:00"); assert.equal((await suggestion(dom.code)).tier, "half");
  at("2027-01-20T22:00:01+07:00");
  c = await suggestion(dom.code);
  assert.equal(c.tier, "full_fee"); assert.equal(c.feePercent, 100); assert.equal(c.refundAmount, 0);
  assert.deepEqual(await ledger(dom.code), [], "reading the suggestion writes nothing");
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [dom.code])).rows[0].status, "PAID");
  rules = NOW;
});

test("IDG tiers count 5 days from the registration day and follow the IDG cutoff; an unpaid registration gets a fee suggestion and a zero refund", async () => {
  const idg = await pay(await place("idg"));
  at("2026-12-24T23:00:00+07:00"); assert.equal((await suggestion(idg.code)).tier, "free");
  at("2026-12-25T10:00:00+07:00"); assert.equal((await suggestion(idg.code)).tier, "half");
  at("2027-01-05T23:59:00+07:00"); assert.equal((await suggestion(idg.code)).tier, "half");
  at("2027-01-06T00:00:01+07:00"); assert.equal((await suggestion(idg.code)).tier, "full_fee");
  const un = await place();
  at("2026-12-28T00:00:00+07:00");
  const u = await suggestion(un.code);
  assert.equal(u.tier, "half"); assert.equal(u.refundAmount, 0); assert.equal(u.paidAmount, 0); assert.equal(u.feeAmount, Math.round(un.amount * 0.4));
  rules = NOW;
});

test("cancel a PAID registration: one pending refund row (suggested by default), the status log, no mail, the paid amount stays collected", async () => {
  const o = await pay(await place());
  at("2026-12-28T09:00:00+07:00");
  const before = sent.length;
  const r = await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "Withdrew", by: "OC" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.order.status, "CANCELLED");
  const rows = await ledger(o.code);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].kind, rows[0].direction, rows[0].status], ["refund", "out", "pending"]);
  assert.equal(Number(rows[0].amount), Math.round(o.amount * 0.6)); assert.equal(Number(rows[0].suggested_amount), Math.round(o.amount * 0.6));
  assert.match(rows[0].reason, /half/);
  assert.equal(sent.length, before, "cancelling sends no mail");
  const { rows: [coll] } = await app.db.query(`SELECT count(*)::int AS n FROM registrations WHERE code=$1 AND ${COLLECTED_SQL()}`, [o.code]);
  assert.equal(coll.n, 1, "a cancelled, paid registration is still collected until its refund is done");
  // the finance step: finance records the bank reference and closes the row
  const done = await admin("PATCH", `/api/admin/adjustments/${rows[0].id}`, { status: "done", reference: "FT123" });
  assert.equal(done.status, 200, done.text);
  assert.equal(done.json.adjustment.status, "done"); assert.equal(done.json.adjustment.reference, "FT123"); assert.ok(done.json.adjustment.doneAt);
  assert.equal(sent.length, before, "closing a refund sends no mail either");
  rules = NOW;
});

test("cancel a PAID registration with an edited refund; more than the paid amount is refused; the refund is editable afterwards", async () => {
  const o = await pay(await place());
  const over = await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "x", refundAmount: o.amount + 1 });
  assert.equal(over.status, 400);
  assert.equal((await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "x", refundAmount: -1 })).status, 400);
  assert.equal((await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "x", refundAmount: 1.5 })).status, 400);
  assert.equal((await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "x", extra: 1 })).status, 400);
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [o.code])).rows[0].status, "PAID", "a refused cancel changes nothing");
  assert.deepEqual(await ledger(o.code), []);
  const r = await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "Goodwill", refundAmount: 1234 });
  assert.equal(r.status, 200, r.text);
  const rows = await ledger(o.code);
  assert.equal(Number(rows[0].amount), 1234); assert.equal(Number(rows[0].suggested_amount), o.amount, "the suggestion stays next to the edited amount (free tier)");
  assert.equal((await admin("PATCH", `/api/admin/adjustments/${rows[0].id}`, { amount: 2000 })).json.adjustment.amount, 2000);
  assert.equal((await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "again" })).status, 409);
});

test("cancel an IN_REVIEW or AWAITING_PAYMENT registration: no refund row, an optional cancellation fee row, and the slots are released", async () => {
  const a = await place(), b = await place(), c = await place();
  await approve(b);
  assert.equal((await admin("POST", `/api/admin/orders/${a.code}/cancel`, { reason: "dup" })).status, 200);
  assert.deepEqual(await ledger(a.code), []);
  assert.equal((await admin("POST", `/api/admin/orders/${b.code}/cancel`, { reason: "gone", feeAmount: 50000 })).status, 200);
  const rows = await ledger(b.code);
  assert.deepEqual(rows.map((r) => [r.kind, r.direction, r.status, Number(r.amount)]), [["cancellation_fee", "in", "pending", 50000]]);
  const bad = await admin("POST", `/api/admin/orders/${c.code}/cancel`, { reason: "x", refundAmount: 10 });
  assert.equal(bad.status, 400, "nothing was paid, so there is nothing to refund");
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [c.code])).rows[0].status, "IN_REVIEW");
  const dup = await admin("POST", `/api/admin/orders/${b.code}/adjustments`, { kind: "cancellation_fee", amount: 1, reason: "again" });
  assert.equal(dup.status, 409); assert.equal(dup.json.code, "cancellation_fee_exists");
});

test("cancelling a PAID registration needs payments.manage: OC Dele is refused, an unpaid cancel is fine, the owner may do both", async () => {
  const dele = await mkUser("dele");
  const paid = await pay(await place()), unpaid = await place();
  const refused = await call("POST", `/api/admin/orders/${paid.code}/cancel`, { reason: "x" }, dele);
  assert.equal(refused.status, 403); assert.equal(refused.json.code, "forbidden");
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [paid.code])).rows[0].status, "PAID");
  assert.equal((await call("POST", `/api/admin/orders/${unpaid.code}/cancel`, { reason: "x" }, dele)).status, 200);
  assert.equal((await admin("POST", `/api/admin/orders/${paid.code}/cancel`, { reason: "x" })).status, 200);
});

test("package change on a paid registration writes package_diff (in) or refund (out) rows, both pending", async () => {
  const o = await pay(await place("early"));
  assert.equal((await admin("PATCH", `/api/admin/orders/${o.code}`, { package: "full" })).status, 200);
  assert.equal((await admin("PATCH", `/api/admin/orders/${o.code}`, { package: "early" })).status, 200);
  const rows = await ledger(o.code);
  assert.deepEqual(rows.map((r) => [r.kind, r.direction, r.status]), [["package_diff", "in", "pending"], ["refund", "out", "pending"]]);
});

test("a refund of a registration with a VAT document cannot be closed without the VAT adjustment record", async () => {
  const o = await pay(await place());
  const v = await upload(o.code, "vat_document", PDF, "application/pdf", { "X-File-Name": encodeURIComponent("vat.pdf") });
  assert.equal(v.status, 200, v.text);
  assert.equal((await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "VAT case" })).status, 200);
  const refund = (await ledger(o.code))[0];
  const blocked = await admin("PATCH", `/api/admin/adjustments/${refund.id}`, { status: "done", reference: "FT9" });
  assert.equal(blocked.status, 409); assert.equal(blocked.json.code, "vat_adjustment_record_required");
  assert.equal((await ledger(o.code))[0].status, "pending");
  const rec = await upload(o.code, "vat_adjustment_record", PDF, "application/pdf", { "X-Adjustment-Id": refund.id });
  assert.equal(rec.status, 200, rec.text);
  assert.equal((await admin("PATCH", `/api/admin/adjustments/${refund.id}`, { status: "done", reference: "FT9" })).status, 200);
  // a registration without a VAT document closes its refund freely
  const p = await pay(await place());
  await admin("POST", `/api/admin/orders/${p.code}/cancel`, { reason: "no VAT" });
  assert.equal((await admin("PATCH", `/api/admin/adjustments/${(await ledger(p.code))[0].id}`, { status: "done" })).status, 200);
});

test("VAT flag: documents on paid and unpaid registrations are filtered, exported and recomputed on removal", async () => {
  const a = await pay(await place()), b = await pay(await place()), unpaid = await place();
  await app.db.query("UPDATE registration_forms SET data_json = jsonb_set(data_json::jsonb, '{vat_invoice}', '\"Yes\"')::text WHERE registration_code = ANY($1)", [[a.code, b.code, unpaid.code]]);
  const ids = async (q) => (await admin("GET", `/api/admin/orders?${q}`)).json.orders.map((o) => o.code);
  assert.ok((await ids("vat=requested_missing")).includes(a.code));
  const unpaidUpload = await upload(unpaid.code, "vat_document", PDF, "application/pdf");
  assert.equal(unpaidUpload.status, 200, unpaidUpload.text);
  assert.ok((await app.db.query("SELECT vat_document_at FROM registrations WHERE code=$1", [unpaid.code])).rows[0].vat_document_at);
  assert.ok((await ids("stage=in_review&vat=attached")).includes(unpaid.code));
  const unpaidLink = await admin("POST", `/api/admin/orders/${unpaid.code}/attachments`, { kind: "vat_document", url: "https://example.org/invoice" });
  assert.equal(unpaidLink.status, 200, unpaidLink.text);
  const up = await upload(a.code, "vat_document", PDF, "application/pdf", { "X-File-Name": encodeURIComponent("Invoice 1.pdf") });
  assert.equal(up.status, 200, up.text);
  const flagged = (await app.db.query("SELECT vat_document_at FROM registrations WHERE code=$1", [a.code])).rows[0].vat_document_at;
  assert.ok(flagged, "vat_document_at is set");
  assert.deepEqual(await ids("vat=attached"), [a.code]);
  assert.ok(!(await ids("vat=requested_missing")).includes(a.code)); assert.ok((await ids("vat=requested_missing")).includes(b.code));
  const row = (await admin("GET", "/api/admin/orders?stage=paid")).json.orders.find((o) => o.code === a.code);
  assert.equal(row.vatRequested, true); assert.equal(row.vatAttached, true);
  assert.equal((await admin("GET", "/api/admin/orders?vat=bogus")).status, 400);
  const csv = (await admin("GET", "/api/admin/orders/export.csv")).text.split("\r\n");
  const head = csv[0].split(","), line = csv.find((l) => l.startsWith(a.code)).split(",");
  assert.equal(csv.find((l) => l.startsWith(unpaid.code)).split(",")[head.indexOf("vat_attached")], "true");
  assert.equal(line[head.indexOf("vat_requested")], "true"); assert.equal(line[head.indexOf("vat_attached")], "true");
  assert.equal(csv.find((l) => l.startsWith(b.code)).split(",")[head.indexOf("vat_attached")], "false");
  // removing the only document clears the flag; with two documents the latest remaining one is kept
  const second = await upload(a.code, "vat_document", PDF, "application/pdf");
  const list = (await admin("GET", `/api/admin/orders/${a.code}/attachments`)).json.attachments;
  assert.equal(list.length, 2);
  assert.equal((await admin("DELETE", `/api/admin/attachments/${second.json.attachment.id}`)).status, 200);
  assert.ok((await app.db.query("SELECT vat_document_at FROM registrations WHERE code=$1", [a.code])).rows[0].vat_document_at);
  assert.equal((await admin("DELETE", `/api/admin/attachments/${up.json.attachment.id}`)).status, 200);
  assert.equal((await app.db.query("SELECT vat_document_at FROM registrations WHERE code=$1", [a.code])).rows[0].vat_document_at, null);
  assert.deepEqual(await ids("vat=attached"), []);
  assert.equal((await admin("DELETE", `/api/admin/attachments/${up.json.attachment.id}`)).status, 409);
  assert.equal((await app.db.query("SELECT count(*)::int AS n FROM registration_attachments WHERE registration_code=$1", [a.code])).rows[0].n, 2, "removal is soft");
});

test("attachments: files open inline from an allow-list of types, links are https only, kinds and sizes are checked, and the permissions hold", async () => {
  const o = await pay(await place());
  const up = await upload(o.code, "other_document", PDF, "application/pdf", { "X-File-Name": encodeURIComponent("Receipt.pdf") });
  assert.equal(up.status, 200, up.text);
  signed.length = 0;
  const l = await admin("GET", `/api/admin/orders/${o.code}/attachments`);
  assert.equal(l.status, 200);
  assert.equal(l.json.attachments[0].name, "Receipt.pdf");
  assert.match(l.json.attachments[0].downloadUrl, /disposition=inline&type=application%2Fpdf/);
  assert.equal(signed[0].opts.inline, true); assert.equal(signed[0].opts.contentType, "application/pdf"); assert.ok(signed[0].ttl <= 900);
  // storage layer: only allow-listed types are ever sent inline
  const unsafe = await storage.signedGetUrl([...storage.objects.keys()][0], 60, "x.html", { inline: true, contentType: "text/html" });
  assert.doesNotMatch(unsafe, /inline/);
  // a wrong type, a type that does not match, an empty body, an unknown kind
  assert.equal((await upload(o.code, "other_document", Buffer.from("<html></html>"), "text/html")).status, 415);
  assert.equal((await upload(o.code, "other_document", PDF, "image/png")).status, 415);
  assert.equal((await upload(o.code, "other_document", Buffer.alloc(0), "application/pdf")).status, 400);
  assert.equal((await upload(o.code, "id_front", PDF, "application/pdf")).status, 400);
  assert.equal((await upload(o.code, "refund_proof", PDF, "application/pdf", { "X-Adjustment-Id": "adj_" + "0".repeat(32) })).status, 400);
  // links
  const link = (b) => admin("POST", `/api/admin/orders/${o.code}/attachments`, b);
  const ok = await link({ kind: "vat_document", url: "https://drive.example.org/file/abc", name: "Drive copy" });
  assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.attachment.isLink, true);
  for (const url of ["http://example.org/a", "javascript:alert(1)", "ftp://example.org/a", "https://user:pw@example.org/a", "https://" + "a".repeat(2000) + ".org", "not a url", ""]) {
    assert.equal((await link({ kind: "vat_document", url })).status, 400, url.slice(0, 40));
  }
  assert.equal((await link({ kind: "nope", url: "https://example.org/" })).status, 400);
  assert.equal((await link({ kind: "other_document", url: "https://example.org/", extra: 1 })).status, 400);
  const links = (await admin("GET", `/api/admin/orders/${o.code}/attachments`)).json.attachments.filter((a) => a.isLink);
  assert.equal(links.length, 1); assert.equal(links[0].downloadUrl, undefined, "a link is shown as stored and never fetched or signed");
  // permissions: OC Dele sees them but cannot add or remove; OC F&L can add
  const dele = await mkUser("dele"), fl = await mkUser("fl"), promo = await mkUser("promo");
  assert.equal((await call("GET", `/api/admin/orders/${o.code}/attachments`, null, dele)).status, 200);
  assert.equal((await call("GET", `/api/admin/orders/${o.code}/attachments`, null, promo)).status, 200);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/attachments`, { kind: "other_document", url: "https://example.org/" }, promo)).status, 403);
  assert.equal((await upload(o.code, "other_document", PDF, "application/pdf", {}, promo)).status, 403);
  assert.equal((await call("DELETE", `/api/admin/attachments/${ok.json.attachment.id}`, null, promo)).status, 403);
  assert.equal((await call("POST", `/api/admin/orders/${o.code}/attachments`, { kind: "other_document", url: "https://example.org/" }, dele)).status, 403);
  assert.equal((await upload(o.code, "other_document", PDF, "application/pdf", {}, dele)).status, 403);
  assert.equal((await call("DELETE", `/api/admin/attachments/${ok.json.attachment.id}`, null, dele)).status, 403);
  assert.equal((await upload(o.code, "other_document", PDF, "application/pdf", {}, fl)).status, 200);
  assert.equal((await call("GET", `/api/admin/orders/${o.code}/attachments`)).status, 401);
  assert.equal((await call("DELETE", `/api/admin/attachments/${ok.json.attachment.id}`, null, fl)).status, 200);
  assert.equal((await admin("GET", "/api/admin/orders/ILDNOPE0000/attachments")).status, 404);
});

test("no cancel or refund step sends a mail by itself", async () => {
  const o = await pay(await place());
  const before = sent.length;
  await admin("POST", `/api/admin/orders/${o.code}/cancel`, { reason: "x" });
  const refund = (await ledger(o.code))[0];
  await admin("PATCH", `/api/admin/adjustments/${refund.id}`, { status: "done", reference: "R1" });
  await admin("POST", `/api/admin/adjustments/${refund.id}/void`, { reason: "retry" });
  assert.equal(sent.length, before);
});

test("overdue: a computed flag, never an expiry; the list filter overdue=1, the payload field and the counts agree", async () => {
  const vn = await place(), vn2 = await place(), early = await place(), notApproved = await place(), idg = await place("idg");
  for (const o of [vn, vn2, early, idg]) await approve(o);
  // VN fee deadline of Round 1 is 24 Dec 2026 23:59 (UTC+7)
  at("2026-12-24T23:00:00+07:00");
  let r = await admin("GET", "/api/admin/orders?overdue=1");
  assert.equal(r.status, 200); assert.deepEqual(r.json.orders, []);
  at("2026-12-25T01:00:00+07:00");
  r = await admin("GET", "/api/admin/orders?overdue=1");
  const codes = r.json.orders.map((o) => o.code);
  assert.ok(codes.includes(vn.code) && codes.includes(vn2.code) && codes.includes(early.code));
  assert.ok(!codes.includes(notApproved.code), "a registration in review is not overdue");
  assert.ok(r.json.orders.every((o) => o.overdue === true && o.status === "awaiting_payment"));
  const awaiting = (await admin("GET", "/api/admin/orders?stage=awaiting_payment")).json.orders;
  assert.ok(awaiting.every((o) => typeof o.overdue === "boolean"));
  assert.equal(awaiting.find((o) => o.code === vn.code).overdue, true);
  assert.deepEqual((await admin("GET", "/api/admin/orders?overdue=1&stage=paid")).json.orders, [], "overdue combined with another stage matches nothing");
  const counts = (await admin("GET", "/api/admin/counts")).json.counts;
  assert.equal(counts.overdue, codes.length);
  const dash = await admin("GET", "/api/admin/dashboard");
  assert.equal(dash.json.totals.overdue, codes.length);
  // nothing expires: the registration stays AWAITING_PAYMENT, keeps its ID number, and can still be paid
  await app.svc.expireStale();
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [vn.code])).rows[0].status, "AWAITING_PAYMENT");
  const idRow = JSON.parse((await app.db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [vn.code])).rows[0].data_json);
  assert.ok(idRow, "the overdue registration keeps its form (and its ID number)");
  // finance can add a late fine to an overdue registration, and the registration can still be confirmed
  const fine = await admin("POST", `/api/admin/orders/${vn.code}/adjustments`, { kind: "late_fine", amount: 400000, reason: "Paid after the deadline" });
  assert.equal(fine.status, 201, fine.text);
  assert.deepEqual([fine.json.adjustment.kind, fine.json.adjustment.direction, fine.json.adjustment.status], ["late_fine", "in", "pending"]);
  const paid = await admin("POST", `/api/admin/orders/${vn.code}/confirm`, { by: "OC" });
  assert.equal(paid.status, 200, paid.text);
  assert.equal(paid.json.order.status, "PAID"); assert.equal(paid.json.order.overdue, false); // (latePaid follows the payment clock, covered in registration_lifecycle.test.js)
  assert.ok(!(await admin("GET", "/api/admin/orders?overdue=1")).json.orders.some((o) => o.code === vn.code));
  rules = NOW;
});

test("an overdue IDG registration is listed under overdue=1 and is not expired by the clock", async () => {
  const idg = await place("idg");
  await approve(idg);
  const due = NOW + 30 * 86400000;
  at(new Date(due).toISOString());
  await app.svc.expireStale();
  assert.equal((await app.db.query("SELECT status FROM registrations WHERE code=$1", [idg.code])).rows[0].status, "AWAITING_PAYMENT");
  assert.ok((await admin("GET", "/api/admin/orders?overdue=1")).json.orders.some((o) => o.code === idg.code));
  rules = NOW;
});

test("COLLECTED_SQL: paid and cancelled-after-paid registrations count, an unpaid cancel does not", async () => {
  const paid = await pay(await place()), cancelledPaid = await pay(await place()), cancelledUnpaid = await place();
  await admin("POST", `/api/admin/orders/${cancelledPaid.code}/cancel`, { reason: "x" });
  await admin("POST", `/api/admin/orders/${cancelledUnpaid.code}/cancel`, { reason: "x" });
  const counted = (await app.db.query(`SELECT code FROM registrations WHERE code = ANY($1) AND ${COLLECTED_SQL()}`, [[paid.code, cancelledPaid.code, cancelledUnpaid.code]])).rows.map((r) => r.code).sort();
  assert.deepEqual(counted, [paid.code, cancelledPaid.code].sort());
});
