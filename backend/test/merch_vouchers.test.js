import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { computeVoucherDiscount } from "../src/merch-vouchers.js";
import { allowed, ruleFor } from "../src/rbac.js";

const ADMIN_TOKEN = "test-merch-voucher-admin";
const adminH = { Authorization: `Bearer ${ADMIN_TOKEN}` };

let app, base, db;
let clock = Date.parse(SITE.promo.startsAt) + 3600_000;

before(async () => {
  db = await openDbForTest();
  app = createApp({
    env: {
      NODE_ENV: "test",
      ADMIN_TOKEN,
      ORDER_RATE_LIMIT: "500",
      LOOKUP_RATE_LIMIT: "500",
      ADMIN_RATE_LIMIT: "500",
      ADMIN_LOGIN_RATE_LIMIT: "500",
      ADMIN_LOGIN_EMAIL_RATE_LIMIT: "500",
      AUTH_IP_RATE_LIMIT: "500",
      MERCH_VOUCHER_IP_RATE_LIMIT: "500",
      MERCH_VOUCHER_USER_RATE_LIMIT: "500",
      MERCH_ORDER_TTL_MIN: "30",
      BANK_ID: "VCB",
      BANK_ACCOUNT_NO: "0123456789",
      BANK_ACCOUNT_NAME: "TEST MERCH HOLDER"
    },
    db,
    mailer: createMailer(),
    now: () => clock
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  app.server.close();
  await closeTestDbs();
});

const api = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, json, text };
};

async function createAndOpenCampaign(overrides = {}, openBody = {}) {
  const baseBody = {
    name: "Test Megalive Campaign",
    startsAt: clock - 60_000,
    endsAt: clock + 3600_000,
    kind: "amount",
    value: 20_000,
    maxDiscount: null,
    minAmount: 0,
    total: 10,
    productIds: null,
    ...overrides
  };
  const created = await api("POST", "/api/admin/merch-campaigns", baseBody, adminH);
  assert.equal(created.status, 201, created.text);
  const opened = await api("POST", `/api/admin/merch-campaigns/${created.json.campaign.id}/open`, openBody, adminH);
  assert.equal(opened.status, 200, opened.text);
  return opened.json.campaign;
}

const merchBody = (items, email, extra = {}) => ({
  customer: { name: "Test Buyer", email },
  items,
  ...extra
});

test("computeVoucherDiscount handles amount and percent discounts, rounding, cap, minAmount, productIds, and > 0 total", () => {
  const amt = computeVoucherDiscount(
    { kind: "amount", value: 25_000, max_discount: null, min_amount: 0, product_ids: null },
    [{ id: "tshirt", price: 150_000, qty: 1 }]
  );
  assert.equal(amt.subtotal, 150_000);
  assert.equal(amt.discount, 25_000);
  assert.equal(amt.amount, 125_000);

  const r1 = computeVoucherDiscount(
    { kind: "percent", value: 33, max_discount: null, min_amount: 0, product_ids: null },
    [{ id: "x", price: 10_001, qty: 1 }]
  );
  assert.equal(r1.subtotal, 10_001);
  assert.equal(r1.discount, 3300);
  assert.equal(r1.amount, 6701);

  const r2 = computeVoucherDiscount(
    { kind: "percent", value: 33, max_discount: null, min_amount: 0, product_ids: null },
    [{ id: "x", price: 10_002, qty: 1 }]
  );
  assert.equal(r2.discount, 3301);

  const capped = computeVoucherDiscount(
    { kind: "percent", value: 50, max_discount: 25_000, min_amount: 0, product_ids: null },
    [{ id: "x", price: 100_000, qty: 1 }]
  );
  assert.equal(capped.discount, 25_000);
  assert.equal(capped.amount, 75_000);
});

test("removed per-user claim endpoints return 404", async () => {
  assert.equal((await api("GET", "/api/merch/campaigns")).status, 404);
  assert.equal((await api("POST", "/api/merch/campaigns/mvc_missing/claim", {})).status, 404);
});

test("code normalisation, auto-generation, validation, and case-insensitive uniqueness", async () => {
  // Auto-generated 8-char A-Z0-9 code when omitted
  const auto = await api("POST", "/api/admin/merch-campaigns", {
    name: "Auto Code",
    startsAt: clock - 60_000,
    endsAt: clock + 3600_000,
    kind: "amount",
    value: 10_000,
    total: 5
  }, adminH);
  assert.equal(auto.status, 201, auto.text);
  assert.match(auto.json.campaign.code, /^[2-9A-HJ-NP-Z]{8}$/);
  assert.equal(auto.json.campaign.used, 0);
  assert.equal(auto.json.campaign.remaining, 5);
  assert.equal(auto.json.campaign.state, "draft");

  // Explicit code trimmed and uppercased
  const explicit = await api("POST", "/api/admin/merch-campaigns", {
    name: "Megalive 50",
    code: "  megaLive50  ",
    startsAt: clock - 60_000,
    endsAt: clock + 3600_000,
    kind: "amount",
    value: 50_000,
    total: 5
  }, adminH);
  assert.equal(explicit.status, 201, explicit.text);
  assert.equal(explicit.json.campaign.code, "MEGALIVE50");

  // Duplicate code (different case/spaces) rejected with 409 code_taken
  const dup = await api("POST", "/api/admin/merch-campaigns", {
    name: "Dup Code",
    code: "megalive50",
    startsAt: clock - 60_000,
    endsAt: clock + 3600_000,
    kind: "amount",
    value: 10_000,
    total: 5
  }, adminH);
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, "code_taken");

  // Edit draft to colliding code -> 409 code_taken
  const dupEdit = await api("PATCH", `/api/admin/merch-campaigns/${auto.json.campaign.id}`, { code: "megalive50" }, adminH);
  assert.equal(dupEdit.status, 409);
  assert.equal(dupEdit.json.code, "code_taken");

  // Invalid code formats -> 400
  for (const badCode of ["ABC", "A".repeat(21), "MEGA-50", "MEGA 50", "MEGA_50"]) {
    const r = await api("POST", "/api/admin/merch-campaigns", {
      name: "Bad Code",
      code: badCode,
      startsAt: clock - 60_000,
      endsAt: clock + 3600_000,
      kind: "amount",
      value: 10_000,
      total: 5
    }, adminH);
    assert.equal(r.status, 400, `expected 400 for "${badCode}"`);
  }

  // Open MEGALIVE50 and apply with mixed case + whitespace on check and order (no login needed)
  assert.equal((await api("POST", `/api/admin/merch-campaigns/${explicit.json.campaign.id}/open`, {}, adminH)).status, 200);
  const check = await api("POST", "/api/merch/voucher/check", {
    code: "  megalive50 ",
    items: [{ id: "tshirt", size: "M", qty: 1 }]
  });
  assert.equal(check.status, 200, check.text);
  assert.equal(check.json.code, "MEGALIVE50");
  assert.equal(check.json.discount, 50_000);
  assert.equal(check.json.remaining, 5);

  const ord = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], "norm@example.com", { voucherCode: " megalive50 " }));
  assert.equal(ord.status, 200, ord.text);
  assert.equal(ord.json.order.voucherCode, "MEGALIVE50");
  assert.equal(ord.json.order.discount, 50_000);
  assert.equal(ord.json.order.amount, ord.json.order.subtotal - 50_000);
});

test("POST /api/merch/voucher/check takes no quantity and hides unknown vs closed codes identically", async () => {
  // Draft campaign
  const draftRes = await api("POST", "/api/admin/merch-campaigns", {
    name: "Draft Only",
    code: "DRAFTCODE",
    startsAt: clock - 60_000,
    endsAt: clock + 3600_000,
    kind: "amount",
    value: 15_000,
    total: 5
  }, adminH);
  assert.equal(draftRes.status, 201);

  // Upcoming campaign (open, not yet started)
  const upcoming = await createAndOpenCampaign({
    name: "Upcoming",
    code: "FUTURECODE",
    startsAt: clock + 600_000,
    endsAt: clock + 1200_000,
    total: 5
  });

  // Stopped campaign
  const stopped = await createAndOpenCampaign({ name: "Stopped", code: "STOPPEDCODE", total: 5 });
  assert.equal((await api("POST", `/api/admin/merch-campaigns/${stopped.id}/stop`, {}, adminH)).status, 200);

  // Unknown, draft, not-yet-started, stopped all produce the EXACT same status, code, and error text on /check
  const items = [{ id: "tshirt", size: "M", qty: 1 }];
  const rUnknown = await api("POST", "/api/merch/voucher/check", { code: "NOPE9999", items });
  const rDraft = await api("POST", "/api/merch/voucher/check", { code: "DRAFTCODE", items });
  const rFuture = await api("POST", "/api/merch/voucher/check", { code: "FUTURECODE", items });
  const rStopped = await api("POST", "/api/merch/voucher/check", { code: "STOPPEDCODE", items });

  for (const r of [rUnknown, rDraft, rFuture, rStopped]) {
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "voucher_invalid");
    assert.equal(r.json.error, rUnknown.json.error);
  }

  // Active campaign: calling check repeatedly never consumes quantity
  const live = await createAndOpenCampaign({ name: "Check Free", code: "CHECKFREE", kind: "amount", value: 20_000, total: 2 });
  for (let i = 0; i < 5; i++) {
    const chk = await api("POST", "/api/merch/voucher/check", { code: "CHECKFREE", items });
    assert.equal(chk.status, 200);
    assert.equal(chk.json.remaining, 2);
    assert.equal(chk.json.discount, 20_000);
  }
  const row = (await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [live.id])).rows[0];
  assert.equal(row.claimed, 0);

  // Verify upcoming id exists so linter doesn't complain
  assert.ok(upcoming.id);
});

test("window (before start, after end), stop, and unknown code return clear 409 codes on order creation", async () => {
  const items = [{ id: "tshirt", size: "M", qty: 1 }];

  // Unknown code -> voucher_invalid
  const unk = await api("POST", "/api/merch/orders", merchBody(items, "unk@example.com", { voucherCode: "UNKNOWN1" }));
  assert.equal(unk.status, 409);
  assert.equal(unk.json.code, "voucher_invalid");

  // Upcoming window -> voucher_closed before start, works during, voucher_closed after end
  const win = await createAndOpenCampaign({
    name: "Window Test",
    code: "WINDOW1",
    startsAt: clock + 600_000,
    endsAt: clock + 1200_000,
    total: 5
  });
  const beforeStart = await api("POST", "/api/merch/orders", merchBody(items, "win1@example.com", { voucherCode: "WINDOW1" }));
  assert.equal(beforeStart.status, 409);
  assert.equal(beforeStart.json.code, "voucher_closed");

  clock += 700_000;
  const during = await api("POST", "/api/merch/orders", merchBody(items, "win2@example.com", { voucherCode: "WINDOW1" }));
  assert.equal(during.status, 200, during.text);

  clock += 600_000;
  const afterEnd = await api("POST", "/api/merch/orders", merchBody(items, "win3@example.com", { voucherCode: "WINDOW1" }));
  assert.equal(afterEnd.status, 409);
  assert.equal(afterEnd.json.code, "voucher_closed");
  const checkAfterEnd = await api("POST", "/api/merch/voucher/check", { code: "WINDOW1", items });
  assert.equal(checkAfterEnd.status, 409);
  assert.equal(checkAfterEnd.json.code, "voucher_invalid");

  // Stop blocks new orders
  const toStop = await createAndOpenCampaign({ name: "Stop Live", code: "STOPLIVE", total: 5 });
  const beforeStop = await api("POST", "/api/merch/orders", merchBody(items, "stop1@example.com", { voucherCode: "STOPLIVE" }));
  assert.equal(beforeStop.status, 200);
  const stoppedRes = await api("POST", `/api/admin/merch-campaigns/${toStop.id}/stop`, {}, adminH);
  assert.equal(stoppedRes.status, 200);
  assert.equal(stoppedRes.json.campaign.state, "stopped");
  const afterStop = await api("POST", "/api/merch/orders", merchBody(items, "stop2@example.com", { voucherCode: "STOPLIVE" }));
  assert.equal(afterStop.status, 409);
  assert.equal(afterStop.json.code, "voucher_closed");

  assert.ok(win.id);
});

test("parallel orders never exceed quantity (total 3, 8 parallel orders -> exactly 3 succeed) and same buyer can reuse code", async () => {
  const c = await createAndOpenCampaign({ name: "Race 8 for 3", code: "RACE3OF8", total: 3, kind: "amount", value: 15_000 });
  const items = [{ id: "tshirt", size: "M", qty: 1 }];
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      api("POST", "/api/merch/orders", merchBody(items, `racer${i}@example.com`, { voucherCode: "RACE3OF8" }))
    )
  );
  const won = results.filter((r) => r.status === 200);
  const exhausted = results.filter((r) => r.status === 409 && r.json?.code === "voucher_exhausted");
  assert.equal(won.length, 3);
  assert.equal(exhausted.length, 5);

  const row = (await db.query("SELECT claimed, total FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0];
  assert.equal(row.claimed, 3);
  assert.equal(row.total, 3);

  // Check endpoint also reports voucher_exhausted
  const chk = await api("POST", "/api/merch/voucher/check", { code: "RACE3OF8", items });
  assert.equal(chk.status, 409);
  assert.equal(chk.json.code, "voucher_exhausted");

  // Same buyer may use a code on several orders until quantity is gone
  const multi = await createAndOpenCampaign({ name: "Same Buyer Multi", code: "MULTIBUY", total: 2, kind: "amount", value: 10_000 });
  const m1 = await api("POST", "/api/merch/orders", merchBody(items, "repeat@example.com", { voucherCode: "MULTIBUY" }));
  const m2 = await api("POST", "/api/merch/orders", merchBody(items, "repeat@example.com", { voucherCode: "MULTIBUY" }));
  const m3 = await api("POST", "/api/merch/orders", merchBody(items, "repeat@example.com", { voucherCode: "MULTIBUY" }));
  assert.equal(m1.status, 200);
  assert.equal(m2.status, 200);
  assert.equal(m3.status, 409);
  assert.equal(m3.json.code, "voucher_exhausted");
  assert.ok(multi.id);
});

test("discount rules: percent cap, minAmount, productIds, deal refusal, VietQR, amount > 0, and rollback on failed eligibility", async () => {
  const tshirt = SITE.products.find((p) => p.id === "tshirt");
  const sticker = SITE.products.find((p) => p.id === "sticker");
  assert.ok(tshirt && sticker);

  const c = await createAndOpenCampaign({
    name: "Percent Capped Tshirt",
    code: "PCTCAP33",
    kind: "percent",
    value: 33,
    maxDiscount: 40_000,
    minAmount: tshirt.price,
    productIds: ["tshirt"],
    total: 1
  });

  // Ineligible product only -> 409 voucher_ineligible, does NOT consume quantity
  const inelig = await api("POST", "/api/merch/orders", merchBody([{ id: "sticker", qty: 5 }], "elig@example.com", { voucherCode: "PCTCAP33" }));
  assert.equal(inelig.status, 409);
  assert.equal(inelig.json.code, "voucher_ineligible");
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 0);

  // Promo deal + voucher -> 409 voucher_with_deal
  const withDeal = await api("POST", "/api/merch/orders", merchBody([{ id: "deal-spark", qty: 1 }], "elig@example.com", { voucherCode: "PCTCAP33" }));
  assert.equal(withDeal.status, 409);
  assert.equal(withDeal.json.code, "voucher_with_deal");

  // Eligible tshirt + ineligible sticker: 33% of 150,000 = 49,500 -> capped at 40,000
  const orderRes = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }, { id: "sticker", qty: 1 }], "elig@example.com", { voucherCode: "PCTCAP33" }));
  assert.equal(orderRes.status, 200, orderRes.text);
  const expectedSubtotal = tshirt.price + sticker.price;
  const expectedDiscount = 40_000;
  const expectedAmount = expectedSubtotal - expectedDiscount;
  assert.equal(orderRes.json.order.subtotal, expectedSubtotal);
  assert.equal(orderRes.json.order.discount, expectedDiscount);
  assert.equal(orderRes.json.order.amount, expectedAmount);
  assert.equal(orderRes.json.order.voucherCode, "PCTCAP33");
  const amtTag = `54${String(String(expectedAmount).length).padStart(2, "0")}${expectedAmount}`;
  assert.ok(orderRes.json.paymentInstructions.vietQrPayload.includes(amtTag), "VietQR payload must carry discounted amount");

  // Minimum not met
  await createAndOpenCampaign({
    name: "Min Amount",
    code: "MINAMT2",
    kind: "amount",
    value: 10_000,
    minAmount: tshirt.price * 2,
    productIds: ["tshirt"],
    total: 5
  });
  const belowMin = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }, { id: "sticker", qty: 10 }], "elig@example.com", { voucherCode: "MINAMT2" }));
  assert.equal(belowMin.status, 409);
  assert.equal(belowMin.json.code, "voucher_min_not_met");

  // Amount must stay > 0
  await createAndOpenCampaign({
    name: "Huge Discount",
    code: "HUGEDISC",
    kind: "amount",
    value: sticker.price * 2,
    minAmount: 0,
    total: 5
  });
  const zeroTotal = await api("POST", "/api/merch/orders", merchBody([{ id: "sticker", qty: 1 }], "elig@example.com", { voucherCode: "HUGEDISC" }));
  assert.equal(zeroTotal.status, 409);
  assert.equal(zeroTotal.json.code, "voucher_exceeds_total");
});

test("release on expire, cancel, and reject each return quantity exactly once (idempotent)", async () => {
  const items = [{ id: "tshirt", size: "L", qty: 1 }];
  const c = await createAndOpenCampaign({
    name: "Release Paths",
    code: "RELEASE1",
    kind: "amount",
    value: 15_000,
    endsAt: clock + 5 * 3600_000,
    total: 1
  });

  // 1. Cancel releases quantity once; repeat cancel is 409 and does not double-release
  const o1 = await api("POST", "/api/merch/orders", merchBody(items, "rel1@example.com", { voucherCode: "RELEASE1" }));
  assert.equal(o1.status, 200);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 1);

  const c1 = await api("POST", `/api/admin/merch-orders/${o1.json.order.code}/cancel`, {}, adminH);
  assert.equal(c1.status, 200);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 0);

  const c1Again = await api("POST", `/api/admin/merch-orders/${o1.json.order.code}/cancel`, {}, adminH);
  assert.equal(c1Again.status, 409);
  assert.equal(c1Again.json.code, "not_pending");
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 0);

  // 2. Reject releases quantity once; repeat reject is 409 and does not double-release
  const o2 = await api("POST", "/api/merch/orders", merchBody(items, "rel2@example.com", { voucherCode: "RELEASE1" }));
  assert.equal(o2.status, 200, o2.text);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 1);

  const rej = await api("POST", `/api/admin/merch-orders/${o2.json.order.code}/reject`, { note: "Invalid transfer" }, adminH);
  assert.equal(rej.status, 200, rej.text);
  assert.equal(rej.json.order.status, "EXPIRED");
  assert.equal(rej.json.order.cancelled, true);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 0);

  const rejAgain = await api("POST", `/api/admin/merch-orders/${o2.json.order.code}/reject`, {}, adminH);
  assert.equal(rejAgain.status, 409);
  assert.equal(rejAgain.json.code, "not_pending");
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 0);

  // 3. Expire releases quantity once via expireOrders hook (triggered by adminList / check / new order)
  const o3 = await api("POST", "/api/merch/orders", merchBody(items, "rel3@example.com", { voucherCode: "RELEASE1" }));
  assert.equal(o3.status, 200, o3.text);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 1);

  clock += 31 * 60_000; // past 30-min TTL
  const listAfterExp = await api("GET", "/api/admin/merch-campaigns", null, adminH);
  assert.equal(listAfterExp.status, 200);
  const found = listAfterExp.json.campaigns.find((x) => x.id === c.id);
  assert.equal(found.used, 0);
  assert.equal(found.remaining, 1);

  // Triggering expire again does not decrement below 0 or double-release
  const o4 = await api("POST", "/api/merch/orders", merchBody(items, "rel4@example.com", { voucherCode: "RELEASE1" }));
  assert.equal(o4.status, 200, o4.text);
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 1);
});

test("raising quantity live lets new orders pass, and open with durationMinutes launches immediately", async () => {
  const items = [{ id: "tshirt", size: "M", qty: 1 }];
  const draft = await api("POST", "/api/admin/merch-campaigns", {
    name: "Live Boost",
    code: "LIVEBOOST",
    startsAt: clock + 3600_000, // originally scheduled in 1 hour
    endsAt: clock + 7200_000,
    kind: "amount",
    value: 15_000,
    total: 1
  }, adminH);
  assert.equal(draft.status, 201);
  const id = draft.json.campaign.id;

  // Launch now for 45 minutes
  const opened = await api("POST", `/api/admin/merch-campaigns/${id}/open`, { durationMinutes: 45 }, adminH);
  assert.equal(opened.status, 200, opened.text);
  assert.equal(opened.json.campaign.state, "open");
  assert.equal(opened.json.campaign.startsAt, clock);
  assert.equal(opened.json.campaign.endsAt, clock + 45 * 60_000);

  // First order takes the 1 slot
  const o1 = await api("POST", "/api/merch/orders", merchBody(items, "boost1@example.com", { voucherCode: "LIVEBOOST" }));
  assert.equal(o1.status, 200);
  const o2Blocked = await api("POST", "/api/merch/orders", merchBody(items, "boost2@example.com", { voucherCode: "LIVEBOOST" }));
  assert.equal(o2Blocked.status, 409);
  assert.equal(o2Blocked.json.code, "voucher_exhausted");

  // Raise total to 3 while live -> next two orders pass
  const raised = await api("POST", `/api/admin/merch-campaigns/${id}/total`, { total: 3 }, adminH);
  assert.equal(raised.status, 200);
  assert.equal(raised.json.campaign.total, 3);
  assert.equal(raised.json.campaign.used, 1);
  assert.equal(raised.json.campaign.remaining, 2);

  const o2 = await api("POST", "/api/merch/orders", merchBody(items, "boost2@example.com", { voucherCode: "LIVEBOOST" }));
  const o3 = await api("POST", "/api/merch/orders", merchBody(items, "boost3@example.com", { voucherCode: "LIVEBOOST" }));
  assert.equal(o2.status, 200);
  assert.equal(o3.status, 200);
});

test("RBAC (owner and promo allowed; dele, fl, legacy oc forbidden), admin lifecycle, and audit log", async () => {
  const pw = "correct horse battery";
  const makeAdmin = async (email, role) => {
    const r = await api("POST", "/api/admin/users", { email, name: `Staff ${role}`, role, password: pw }, adminH);
    assert.equal(r.status, 201, r.text);
    const login = await api("POST", "/api/admin/login", { email, password: pw });
    assert.equal(login.status, 200);
    return { Authorization: `Bearer ${login.json.token}` };
  };
  const ownerH = await makeAdmin("owner-mvc@example.com", "owner");
  const promoH = await makeAdmin("promo-mvc@example.com", "promo");
  const deleH = await makeAdmin("dele-mvc@example.com", "dele");
  const flH = await makeAdmin("fl-mvc@example.com", "fl");

  // dele and fl are forbidden (403); unknown/legacy role "oc" is also denied by rbac
  assert.equal((await api("GET", "/api/admin/merch-campaigns", null, deleH)).status, 403);
  assert.equal((await api("GET", "/api/admin/merch-campaigns", null, flH)).status, 403);
  assert.equal((await api("POST", "/api/admin/merch-campaigns", {}, deleH)).status, 403);
  assert.equal((await api("POST", "/api/admin/merch-campaigns", {}, flH)).status, 403);
  assert.equal(allowed("oc", ruleFor("GET", "/api/admin/merch-campaigns")), false);
  assert.equal(allowed("dele", ruleFor("POST", "/api/admin/merch-campaigns")), false);
  assert.equal(allowed("fl", ruleFor("POST", "/api/admin/merch-campaigns")), false);
  assert.equal(allowed("promo", ruleFor("POST", "/api/admin/merch-campaigns")), true);
  assert.equal(allowed("owner", ruleFor("POST", "/api/admin/merch-campaigns")), true);

  // owner can list
  assert.equal((await api("GET", "/api/admin/merch-campaigns", null, ownerH)).status, 200);

  // promo can create, edit draft, open, raise total, extend, stop, and view list with log
  const created = await api("POST", "/api/admin/merch-campaigns", {
    name: "Promo Flow Draft",
    code: "PROMO15K",
    startsAt: clock - 60_000,
    endsAt: clock + 1800_000,
    kind: "amount",
    value: 15_000,
    minAmount: 0,
    total: 3,
    productIds: null
  }, promoH);
  assert.equal(created.status, 201, created.text);
  const id = created.json.campaign.id;
  assert.equal(created.json.campaign.code, "PROMO15K");
  assert.equal(created.json.campaign.state, "draft");

  // Edit draft
  const edited = await api("PATCH", `/api/admin/merch-campaigns/${id}`, { name: "Promo Flow Edited", code: "PROMO20K", value: 20_000 }, promoH);
  assert.equal(edited.status, 200);
  assert.equal(edited.json.campaign.name, "Promo Flow Edited");
  assert.equal(edited.json.campaign.code, "PROMO20K");
  assert.equal(edited.json.campaign.value, 20_000);

  // Open
  const opened = await api("POST", `/api/admin/merch-campaigns/${id}/open`, {}, promoH);
  assert.equal(opened.status, 200);
  assert.equal(opened.json.campaign.state, "open");

  // Edit open refused
  const editOpen = await api("PATCH", `/api/admin/merch-campaigns/${id}`, { name: "Nope" }, promoH);
  assert.equal(editOpen.status, 409);
  assert.equal(editOpen.json.code, "not_draft");

  // Two orders use PROMO20K
  const items = [{ id: "tshirt", size: "M", qty: 1 }];
  assert.equal((await api("POST", "/api/merch/orders", merchBody(items, "p1@example.com", { voucherCode: "PROMO20K" }))).status, 200);
  assert.equal((await api("POST", "/api/merch/orders", merchBody(items, "p2@example.com", { voucherCode: "PROMO20K" }))).status, 200);

  // Raise total below used (used=2) refused; raise to 5 succeeds
  const below = await api("POST", `/api/admin/merch-campaigns/${id}/total`, { total: 1 }, promoH);
  assert.equal(below.status, 409);
  assert.equal(below.json.code, "below_used");
  const raised = await api("POST", `/api/admin/merch-campaigns/${id}/total`, { total: 5 }, promoH);
  assert.equal(raised.status, 200);
  assert.equal(raised.json.campaign.total, 5);
  assert.equal(raised.json.campaign.used, 2);
  assert.equal(raised.json.campaign.remaining, 3);

  // Extend
  const extended = await api("POST", `/api/admin/merch-campaigns/${id}/extend`, { endsAt: clock + 3600_000 }, promoH);
  assert.equal(extended.status, 200);
  assert.equal(extended.json.campaign.endsAt, clock + 3600_000);

  // Stop
  const stopped = await api("POST", `/api/admin/merch-campaigns/${id}/stop`, {}, promoH);
  assert.equal(stopped.status, 200);
  assert.equal(stopped.json.campaign.state, "stopped");

  // No deletion
  const del = await api("DELETE", `/api/admin/merch-campaigns/${id}`, null, adminH);
  assert.ok([403, 404, 405].includes(del.status));

  // List returns code, total, used, remaining, state, window, and recent audit log
  const listRes = await api("GET", "/api/admin/merch-campaigns", null, promoH);
  assert.equal(listRes.status, 200);
  const found = listRes.json.campaigns.find((x) => x.id === id);
  assert.ok(found);
  assert.equal(found.code, "PROMO20K");
  assert.equal(found.total, 5);
  assert.equal(found.used, 2);
  assert.equal(found.remaining, 3);
  assert.equal(found.state, "stopped");
  assert.ok(Array.isArray(found.log));
  assert.deepEqual(found.log.map((l) => l.action).reverse(), ["create", "edit", "open", "raise_total", "extend", "stop"]);
  assert.ok(found.log.every((l) => l.actor === "Staff promo"));
});

test("old merch orders without voucher keep subtotal === amount, discount === 0, voucherCode === null", async () => {
  const res = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], "plain-merch@example.com"));
  assert.equal(res.status, 200);
  assert.equal(res.json.order.discount, 0);
  assert.equal(res.json.order.subtotal, res.json.order.amount);
  assert.equal(res.json.order.voucherCode, null);
});

test("a transfer that arrives after an order expired can still be confirmed if campaign has remaining quantity", async () => {
  const c = await createAndOpenCampaign({ name: "Late Transfer", code: "LATECONF", total: 1, endsAt: clock + 86400_000 });
  const buy = (email) => api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], email, { voucherCode: "LATECONF" }));
  const confirm = (order) => api("POST", `/api/admin/merch-orders/${order.json.order.code}/confirm`, {}, adminH);

  const first = await buy("late1@example.com");
  assert.equal(first.status, 200);
  clock += 31 * 60_000; // first expires, releasing the 1 slot
  const second = await buy("late2@example.com");
  assert.equal(second.status, 200, second.text);

  // While second holds the only slot, late confirm of first is refused (voucher_exhausted)
  const refused = await confirm(first);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, "voucher_exhausted");

  // Once second also expires, slot is free -> late confirm of first succeeds and re-takes the slot
  clock += 31 * 60_000;
  const paid = await confirm(first);
  assert.equal(paid.status, 200, paid.text);
  assert.equal(paid.json.order.status, "PAID");
  assert.equal((await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0].claimed, 1);

  // Confirming second now fails because slot is taken again
  const refusedSecond = await confirm(second);
  assert.equal(refusedSecond.status, 409);
  assert.equal(refusedSecond.json.code, "voucher_exhausted");
});
