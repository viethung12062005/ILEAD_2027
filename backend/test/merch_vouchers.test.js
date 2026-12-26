import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createApp } from "../src/server.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { createMailer } from "../src/mail.js";
import { SITE } from "../src/catalog.js";
import { computeVoucherDiscount } from "../src/merch-vouchers.js";

const ADMIN_TOKEN = "test-merch-voucher-admin";
const adminH = { Authorization: `Bearer ${ADMIN_TOKEN}` };
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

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

async function makeUserSession(email) {
  const norm = email.trim().toLowerCase();
  const token = crypto.randomBytes(32).toString("hex");
  await db.query("INSERT INTO users (email, created_at) VALUES ($1, to_timestamp($2::bigint / 1000.0)) ON CONFLICT (email) DO NOTHING", [norm, clock]);
  await db.query("INSERT INTO sessions (token_hash, email, expires_at) VALUES ($1, $2, to_timestamp($3::bigint / 1000.0))", [sha(token), norm, clock + 30 * 86400_000]);
  return { email: norm, headers: { Authorization: `Bearer ${token}` } };
}

async function createAndOpenCampaign(overrides = {}) {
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
    voucherValidUntil: clock + 7200_000,
    ...overrides
  };
  const created = await api("POST", "/api/admin/merch-campaigns", baseBody, adminH);
  assert.equal(created.status, 201, created.text);
  const opened = await api("POST", `/api/admin/merch-campaigns/${created.json.campaign.id}/open`, {}, adminH);
  assert.equal(opened.status, 200, opened.text);
  return opened.json.campaign;
}

const merchBody = (items, email, extra = {}) => ({
  customer: { name: "Test Buyer", email },
  items,
  ...extra
});

test("computeVoucherDiscount rounds percent to whole VND and enforces cap", () => {
  const r1 = computeVoucherDiscount(
    { kind: "percent", value: 33, max_discount: null, min_amount: 0, product_ids: null },
    [{ id: "x", price: 10_001, qty: 1 }]
  );
  assert.equal(r1.subtotal, 10_001);
  assert.equal(r1.discount, 3300); // Math.round(10001 * 33 / 100) = Math.round(3300.33) = 3300
  assert.equal(r1.amount, 6701);

  const r2 = computeVoucherDiscount(
    { kind: "percent", value: 33, max_discount: null, min_amount: 0, product_ids: null },
    [{ id: "x", price: 10_002, qty: 1 }]
  );
  assert.equal(r2.discount, 3301); // Math.round(10002 * 33 / 100) = Math.round(3300.66) = 3301

  const capped = computeVoucherDiscount(
    { kind: "percent", value: 50, max_discount: 25_000, min_amount: 0, product_ids: null },
    [{ id: "x", price: 100_000, qty: 1 }]
  );
  assert.equal(capped.discount, 25_000);
  assert.equal(capped.amount, 75_000);
});

test("anyone can see the campaign, only a signed-in person can claim", async () => {
  const open = await api("GET", "/api/merch/campaigns");
  assert.equal(open.status, 200);
  assert.equal(open.json.myVoucher, null);
  assert.equal((await api("POST", "/api/merch/campaigns/mvc_missing/claim", {})).status, 401);
});

test("before start, after end, stopped, and sold out return clear errors", async () => {
  const u1 = await makeUserSession("window1@example.org");
  const u2 = await makeUserSession("window2@example.org");

  // Upcoming campaign: starts in 10 minutes
  const upcoming = await createAndOpenCampaign({
    name: "Upcoming Drop",
    startsAt: clock + 600_000,
    endsAt: clock + 1200_000,
    voucherValidUntil: clock + 3600_000,
    total: 1
  });

  const viewBefore = await api("GET", "/api/merch/campaigns", null, u1.headers);
  assert.equal(viewBefore.status, 200);
  assert.equal(viewBefore.json.serverTime, clock);
  assert.equal(viewBefore.json.current, null);
  assert.equal(viewBefore.json.next.id, upcoming.id);
  assert.equal(viewBefore.json.next.hasRemaining, true);
  assert.equal(viewBefore.json.next.remaining, 1);

  const beforeStart = await api("POST", `/api/merch/campaigns/${upcoming.id}/claim`, {}, u1.headers);
  assert.equal(beforeStart.status, 409);
  assert.equal(beforeStart.json.code, "not_started");

  // Advance into window
  clock += 700_000;
  const viewDuring = await api("GET", "/api/merch/campaigns", null, u1.headers);
  assert.equal(viewDuring.json.current.id, upcoming.id);

  // Claim the only voucher
  const claimed = await api("POST", `/api/merch/campaigns/${upcoming.id}/claim`, {}, u1.headers);
  assert.equal(claimed.status, 200);
  assert.equal(claimed.json.alreadyClaimed, false);
  assert.match(claimed.json.voucher.code, /^MV[2-9A-HJ-NP-Z]{8}$/);

  // Second user hits sold_out
  const soldOut = await api("POST", `/api/merch/campaigns/${upcoming.id}/claim`, {}, u2.headers);
  assert.equal(soldOut.status, 409);
  assert.equal(soldOut.json.code, "sold_out");

  // First user is idempotent even when sold out
  const idem = await api("POST", `/api/merch/campaigns/${upcoming.id}/claim`, {}, u1.headers);
  assert.equal(idem.status, 200);
  assert.equal(idem.json.alreadyClaimed, true);
  assert.equal(idem.json.voucher.code, claimed.json.voucher.code);

  // View shows myVoucher and remaining=0
  const viewAfterClaim = await api("GET", "/api/merch/campaigns", null, u1.headers);
  assert.equal(viewAfterClaim.json.current.remaining, 0);
  assert.equal(viewAfterClaim.json.current.hasRemaining, false);
  assert.equal(viewAfterClaim.json.current.myVoucher.code, claimed.json.voucher.code);

  // Advance past end
  clock += 600_000;
  const afterEnd = await api("POST", `/api/merch/campaigns/${upcoming.id}/claim`, {}, u2.headers);
  assert.equal(afterEnd.status, 409);
  assert.equal(afterEnd.json.code, "ended");

  // Stopped campaign
  const toStop = await createAndOpenCampaign({ name: "Stoppable", total: 5 });
  const stoppedRes = await api("POST", `/api/admin/merch-campaigns/${toStop.id}/stop`, {}, adminH);
  assert.equal(stoppedRes.status, 200);
  assert.equal(stoppedRes.json.campaign.state, "stopped");
  const claimStopped = await api("POST", `/api/merch/campaigns/${toStop.id}/claim`, {}, u2.headers);
  assert.equal(claimStopped.status, 409);
  assert.equal(claimStopped.json.code, "stopped");
});

test("200 parallel claims by different people for 20 vouchers give exactly 20", async () => {
  const c = await createAndOpenCampaign({ name: "Race 200", total: 20 });
  const users = await Promise.all(
    Array.from({ length: 200 }, (_, i) => makeUserSession(`racer${i}@example.org`))
  );
  const results = await Promise.all(
    users.map((u) => api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, u.headers))
  );
  const won = results.filter((r) => r.status === 200);
  const soldOut = results.filter((r) => r.status === 409 && r.json?.code === "sold_out");
  assert.equal(won.length, 20);
  assert.equal(soldOut.length, 180);
  const uniqueCodes = new Set(won.map((r) => r.json.voucher.code));
  assert.equal(uniqueCodes.size, 20);

  const row = (await db.query("SELECT claimed, total FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0];
  assert.equal(row.claimed, 20);
  assert.equal(row.total, 20);
});

test("the same person claiming in parallel gets exactly one voucher and consumes one slot", async () => {
  const c = await createAndOpenCampaign({ name: "Parallel Same User", total: 10 });
  const u = await makeUserSession("doubleclick@example.org");
  const results = await Promise.all(
    Array.from({ length: 12 }, () => api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, u.headers))
  );
  for (const r of results) assert.equal(r.status, 200);
  const codes = new Set(results.map((r) => r.json.voucher.code));
  assert.equal(codes.size, 1);

  const row = (await db.query("SELECT claimed FROM merch_voucher_campaigns WHERE id=$1", [c.id])).rows[0];
  assert.equal(row.claimed, 1);
});

test("voucher redemption: ownership, percent cap, minimum, product eligibility, deal refusal, VietQR, and amount > 0", async () => {
  const owner = await makeUserSession("buyer@example.org");
  const thief = await makeUserSession("other@example.org");
  const tshirt = SITE.products.find((p) => p.id === "tshirt");
  const sticker = SITE.products.find((p) => p.id === "sticker");
  assert.ok(tshirt && sticker);

  // Campaign: 33% off tshirt only, capped at 40,000, min 150,000
  const c = await createAndOpenCampaign({
    name: "Percent Capped Tshirt",
    kind: "percent",
    value: 33,
    maxDiscount: 40_000,
    minAmount: tshirt.price,
    productIds: ["tshirt"],
    total: 5
  });
  const claimed = await api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, owner.headers);
  const vcode = claimed.json.voucher.code;

  // Unauthenticated cannot use voucher
  const unauth = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], owner.email, { voucherCode: vcode }));
  assert.equal(unauth.status, 401);

  // Another person's code refused
  const stolen = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], thief.email, { voucherCode: vcode }), thief.headers);
  assert.equal(stolen.status, 403);
  assert.equal(stolen.json.code, "voucher_not_yours");

  // Ineligible product only -> refused
  const inelig = await api("POST", "/api/merch/orders", merchBody([{ id: "sticker", qty: 5 }], owner.email, { voucherCode: vcode }), owner.headers);
  assert.equal(inelig.status, 409);
  assert.equal(inelig.json.code, "voucher_ineligible");

  // Promo deal + voucher -> refused
  const withDeal = await api("POST", "/api/merch/orders", merchBody([{ id: "deal-spark", qty: 1 }], owner.email, { voucherCode: vcode }), owner.headers);
  assert.equal(withDeal.status, 409);
  assert.equal(withDeal.json.code, "voucher_with_deal");

  // Eligible tshirt + ineligible sticker: 33% of 150,000 = 49,500 -> capped at 40,000
  const orderRes = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }, { id: "sticker", qty: 1 }], owner.email, { voucherCode: vcode }), owner.headers);
  assert.equal(orderRes.status, 200, orderRes.text);
  const expectedSubtotal = tshirt.price + sticker.price;
  const expectedDiscount = 40_000;
  const expectedAmount = expectedSubtotal - expectedDiscount;
  assert.equal(orderRes.json.order.subtotal, expectedSubtotal);
  assert.equal(orderRes.json.order.discount, expectedDiscount);
  assert.equal(orderRes.json.order.amount, expectedAmount);
  assert.equal(orderRes.json.order.voucherCode, vcode);
  const amtTag = `54${String(String(expectedAmount).length).padStart(2, "0")}${expectedAmount}`;
  assert.ok(orderRes.json.paymentInstructions.vietQrPayload.includes(amtTag), "VietQR payload must carry discounted amount");

  // Minimum not met test (need 2 tshirts)
  const cMin = await createAndOpenCampaign({
    name: "Min Amount",
    kind: "amount",
    value: 10_000,
    minAmount: tshirt.price * 2,
    productIds: ["tshirt"],
    total: 5
  });
  const vMin = (await api("POST", `/api/merch/campaigns/${cMin.id}/claim`, {}, owner.headers)).json.voucher.code;
  const belowMin = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }, { id: "sticker", qty: 10 }], owner.email, { voucherCode: vMin }), owner.headers);
  assert.equal(belowMin.status, 409);
  assert.equal(belowMin.json.code, "voucher_min_not_met");

  // Amount must stay > 0
  const cHuge = await createAndOpenCampaign({
    name: "Huge Discount",
    kind: "amount",
    value: sticker.price * 2,
    minAmount: 0,
    total: 5
  });
  const vHuge = (await api("POST", `/api/merch/campaigns/${cHuge.id}/claim`, {}, owner.headers)).json.voucher.code;
  const zeroTotal = await api("POST", "/api/merch/orders", merchBody([{ id: "sticker", qty: 1 }], owner.email, { voucherCode: vHuge }), owner.headers);
  assert.equal(zeroTotal.status, 409);
  assert.equal(zeroTotal.json.code, "voucher_exceeds_total");
});

test("voucher release on order expiry and on admin cancel, still subject to voucher expiry", async () => {
  const u = await makeUserSession("release@example.org");
  const c = await createAndOpenCampaign({
    name: "Release Test",
    kind: "amount",
    value: 15_000,
    endsAt: clock + 3600_000,
    voucherValidUntil: clock + 90 * 60_000,
    total: 5
  });
  const vcode = (await api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, u.headers)).json.voucher.code;

  // Order 1 -> cancel by admin -> voucher released
  const o1 = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "L", qty: 1 }], u.email, { voucherCode: vcode }), u.headers);
  assert.equal(o1.status, 200);
  const cancelled = await api("POST", `/api/admin/merch-orders/${o1.json.order.code}/cancel`, {}, adminH);
  assert.equal(cancelled.status, 200);

  // Reuse immediately in Order 2
  const o2 = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "L", qty: 1 }], u.email, { voucherCode: vcode }), u.headers);
  assert.equal(o2.status, 200, o2.text);

  // Let Order 2 expire (31 min) while voucher is still valid (90 min)
  clock += 31 * 60_000;
  const o3 = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "L", qty: 1 }], u.email, { voucherCode: vcode }), u.headers);
  assert.equal(o3.status, 200, o3.text);

  // Let Order 3 expire AND pass voucher expiry (another 70 min -> total 101 min > 90 min)
  clock += 70 * 60_000;
  const o4 = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "L", qty: 1 }], u.email, { voucherCode: vcode }), u.headers);
  assert.equal(o4.status, 409);
  assert.equal(o4.json.code, "voucher_expired");
});

test("no double use in two parallel orders", async () => {
  const u = await makeUserSession("parallel-order@example.org");
  const c = await createAndOpenCampaign({ name: "No Double Use", kind: "amount", value: 10_000, total: 5 });
  const vcode = (await api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, u.headers)).json.voucher.code;

  const [r1, r2] = await Promise.all([
    api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], u.email, { voucherCode: vcode }), u.headers),
    api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], u.email, { voucherCode: vcode }), u.headers)
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const failed = r1.status === 409 ? r1 : r2;
  assert.equal(failed.json.code, "voucher_used");
});

test("admin lifecycle, counts (taken, used, expired), RBAC, audit log, and no deletion", async () => {
  const pw = "correct horse battery";
  const makeAdmin = async (email, role) => {
    const r = await api("POST", "/api/admin/users", { email, name: `Staff ${role}`, role, password: pw }, adminH);
    assert.equal(r.status, 201, r.text);
    const login = await api("POST", "/api/admin/login", { email, password: pw });
    assert.equal(login.status, 200);
    return { Authorization: `Bearer ${login.json.token}` };
  };
  const deleH = await makeAdmin("dele-mvc@example.org", "dele");
  const promoH = await makeAdmin("promo-mvc@example.org", "promo");
  const flH = await makeAdmin("fl-mvc@example.org", "fl");

  // promo and fl are refused (orders.manage required)
  assert.equal((await api("GET", "/api/admin/merch-campaigns", null, promoH)).status, 403);
  assert.equal((await api("GET", "/api/admin/merch-campaigns", null, flH)).status, 403);

  // dele can create draft, edit draft, open, extend, raise total, stop
  const created = await api("POST", "/api/admin/merch-campaigns", {
    name: "Admin Flow Draft",
    startsAt: clock - 60_000,
    endsAt: clock + 1800_000,
    kind: "amount",
    value: 15_000,
    minAmount: 0,
    total: 3,
    productIds: null,
    voucherValidUntil: clock + 2400_000
  }, deleH);
  assert.equal(created.status, 201);
  const id = created.json.campaign.id;
  assert.equal(created.json.campaign.state, "draft");

  // Edit draft
  const edited = await api("PATCH", `/api/admin/merch-campaigns/${id}`, { name: "Admin Flow Edited", value: 20_000 }, deleH);
  assert.equal(edited.status, 200);
  assert.equal(edited.json.campaign.name, "Admin Flow Edited");
  assert.equal(edited.json.campaign.value, 20_000);

  // Open
  const opened = await api("POST", `/api/admin/merch-campaigns/${id}/open`, {}, deleH);
  assert.equal(opened.status, 200);
  assert.equal(opened.json.campaign.state, "open");

  // Edit open refused
  const editOpen = await api("PATCH", `/api/admin/merch-campaigns/${id}`, { name: "Nope" }, deleH);
  assert.equal(editOpen.status, 409);
  assert.equal(editOpen.json.code, "not_draft");

  // Two users claim; one uses it, one lets it expire
  const uUsed = await makeUserSession("counts-used@example.org");
  const uExp = await makeUserSession("counts-exp@example.org");
  const v1 = (await api("POST", `/api/merch/campaigns/${id}/claim`, {}, uUsed.headers)).json.voucher.code;
  await api("POST", `/api/merch/campaigns/${id}/claim`, {}, uExp.headers);
  const ord = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], uUsed.email, { voucherCode: v1 }), uUsed.headers);
  assert.equal(ord.status, 200);
  assert.equal((await api("POST", `/api/admin/merch-orders/${ord.json.order.code}/confirm`, {}, adminH)).status, 200);

  // Raise total below claimed (claimed=2) refused; raise to 5 succeeds
  const below = await api("POST", `/api/admin/merch-campaigns/${id}/total`, { total: 1 }, deleH);
  assert.equal(below.status, 409);
  assert.equal(below.json.code, "below_claimed");
  const raised = await api("POST", `/api/admin/merch-campaigns/${id}/total`, { total: 5 }, deleH);
  assert.equal(raised.status, 200);
  assert.equal(raised.json.campaign.total, 5);

  // Extend end
  const extended = await api("POST", `/api/admin/merch-campaigns/${id}/extend`, { endsAt: clock + 3600_000 }, deleH);
  assert.equal(extended.status, 200);
  assert.equal(extended.json.campaign.endsAt, clock + 3600_000);
  // The validity moves with the end, also for vouchers already claimed
  assert.equal(extended.json.campaign.voucherValidUntil, clock + 3600_000);
  const held = (await db.query("SELECT DISTINCT expires_at FROM merch_vouchers WHERE campaign_id=$1", [id])).rows;
  assert.deepEqual(held.map((r) => new Date(r.expires_at).getTime()), [clock + 3600_000]);

  // Stop
  const stopped = await api("POST", `/api/admin/merch-campaigns/${id}/stop`, {}, deleH);
  assert.equal(stopped.status, 200);
  assert.equal(stopped.json.campaign.state, "stopped");

  // No deletion
  const del = await api("DELETE", `/api/admin/merch-campaigns/${id}`, null, adminH);
  assert.ok([403, 404, 405].includes(del.status));

  // Advance past voucherValidUntil so uExp's unused voucher becomes expired
  clock += 3700_000;
  const listRes = await api("GET", "/api/admin/merch-campaigns", null, deleH);
  assert.equal(listRes.status, 200);
  const found = listRes.json.campaigns.find((x) => x.id === id);
  assert.ok(found);
  assert.deepEqual(found.counts, { taken: 2, used: 1, expired: 1 });

  // Audit log recorded every admin action
  const actions = (await db.query("SELECT action, actor FROM merch_voucher_campaign_log WHERE campaign_id=$1 ORDER BY id ASC", [id])).rows;
  assert.deepEqual(actions.map((a) => a.action), ["create", "edit", "open", "raise_total", "extend", "stop"]);
  assert.ok(actions.every((a) => a.actor === "Staff dele"));
});

test("old merch orders without voucher keep subtotal === amount, discount === 0, voucherCode === null", async () => {
  const res = await api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], "plain-merch@example.org"));
  assert.equal(res.status, 200);
  assert.equal(res.json.order.discount, 0);
  assert.equal(res.json.order.subtotal, res.json.order.amount);
  assert.equal(res.json.order.voucherCode, null);
});

test("a transfer that arrives after the order ran out can still be confirmed", async () => {
  const late = await makeUserSession("late-transfer@example.org");
  const c = await createAndOpenCampaign({ voucherValidUntil: clock + 30 * 86400_000, endsAt: clock + 86400_000 });
  const code = (await api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, late.headers)).json.voucher.code;
  const buy = (extra) => api("POST", "/api/merch/orders", merchBody([{ id: "tshirt", size: "M", qty: 1 }], late.email, extra), late.headers);
  const confirm = (order) => api("POST", `/api/admin/merch-orders/${order.json.order.code}/confirm`, {}, adminH);
  const first = await buy({ voucherCode: code });
  clock += 31 * 60_000;
  const second = await buy({ voucherCode: code });
  assert.equal(second.status, 200, second.text);
  const refused = await confirm(first);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, "voucher_used");
  clock += 31 * 60_000;
  const paid = await confirm(first);
  assert.equal(paid.status, 200, paid.text);
  assert.equal(paid.json.order.status, "PAID");
  assert.equal((await confirm(second)).json.code, "voucher_used");

  const cancelled = await buy({});
  await api("POST", `/api/admin/merch-orders/${cancelled.json.order.code}/cancel`, {}, adminH);
  assert.equal((await confirm(cancelled)).json.code, "not_pending");
});

test("a voucher from a round that is over still comes with its terms", async () => {
  const u = await makeUserSession("after-the-round@example.org");
  const c = await createAndOpenCampaign({ name: "Short round", endsAt: clock + 60_000, voucherValidUntil: clock + 86400_000 });
  await api("POST", `/api/merch/campaigns/${c.id}/claim`, {}, u.headers);
  clock += 120_000;
  const r = await api("GET", "/api/merch/campaigns", undefined, u.headers);
  assert.equal(r.json.myVoucher.campaignId, c.id);
  assert.equal(r.json.myVoucher.campaign.value, c.value);
  assert.equal(r.json.myVoucher.campaign.name, "Short round");
});
