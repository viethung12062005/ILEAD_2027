import crypto from "node:crypto";
import { productById } from "./catalog.js";
import { ts, ms } from "./db.js";
import { HttpError, normEmail } from "./service.js";

const bad = (message) => new HttpError(400, message, "bad_request");
const missing = () => new HttpError(404, "Campaign not found.", "not_found");
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const one = async (q, sql, params) => (await q.query(sql, params)).rows[0];

const CAMPAIGN_COLS = [
  "c.id", "c.name",
  `${ms("c.starts_at")} AS starts_ms`,
  `${ms("c.ends_at")} AS ends_ms`,
  "c.kind", "c.value", "c.max_discount", "c.min_amount",
  "c.total", "c.claimed", "c.product_ids",
  `${ms("c.voucher_valid_until")} AS voucher_valid_until_ms`,
  "c.state", "c.created_by",
  `${ms("c.created_at")} AS created_ms`,
  `${ms("c.updated_at")} AS updated_ms`
].join(", ");

const VOUCHER_COLS = [
  "code", "campaign_id", "email",
  `${ms("claimed_at")} AS claimed_ms`,
  `${ms("expires_at")} AS expires_ms`,
  "used_order"
].join(", ");

const EDITABLE_FIELDS = new Set([
  "name", "startsAt", "endsAt", "kind", "value", "maxDiscount", "minAmount", "total", "productIds", "voucherValidUntil"
]);

function parseTimeMs(v, label) {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && v.trim()) {
    const parsed = Date.parse(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw bad(`Invalid ${label}.`);
}

function parseIntField(v, label, { min = 0, max = Number.MAX_SAFE_INTEGER, nullable = false } = {}) {
  if (v === null || v === undefined) {
    if (nullable) return null;
    throw bad(`Invalid ${label}.`);
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`Invalid ${label}.`);
  return n;
}

function parseProductIds(v) {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v) || !v.length || v.length > 100) throw bad("productIds must be null or a non-empty array of product IDs.");
  const seen = new Set();
  for (const raw of v) {
    if (typeof raw !== "string" || !raw.trim()) throw bad("Invalid product ID in productIds.");
    const id = raw.trim();
    if (!productById(id)) throw bad(`Unknown product "${id.slice(0, 40)}".`);
    seen.add(id);
  }
  return [...seen];
}

function validateCampaignInput(input) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 120) throw bad("Name must be 1 to 120 characters.");
  const startsAt = parseTimeMs(input.startsAt, "startsAt");
  const endsAt = parseTimeMs(input.endsAt, "endsAt");
  if (endsAt <= startsAt) throw bad("endsAt must be after startsAt.");
  const voucherValidUntil = parseTimeMs(input.voucherValidUntil, "voucherValidUntil");
  if (voucherValidUntil < endsAt) throw bad("voucherValidUntil cannot be before endsAt.");
  const kind = String(input.kind || "");
  if (kind !== "amount" && kind !== "percent") throw bad("kind must be \"amount\" or \"percent\".");
  const value = parseIntField(input.value, "value", { min: 1, max: kind === "percent" ? 100 : 1_000_000_000 });
  const maxDiscount = parseIntField(input.maxDiscount, "maxDiscount", { min: 1, max: 1_000_000_000, nullable: true });
  if (kind === "amount" && maxDiscount !== null) throw bad("maxDiscount is only valid for percent vouchers.");
  const minAmount = input.minAmount === undefined ? 0 : parseIntField(input.minAmount, "minAmount", { min: 0, max: 1_000_000_000 });
  const total = parseIntField(input.total, "total", { min: 1, max: 1_000_000 });
  const productIds = parseProductIds(input.productIds);
  return { name, startsAt, endsAt, kind, value, maxDiscount, minAmount, total, productIds, voucherValidUntil };
}

function assertObject(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
  for (const k of Object.keys(body)) {
    if (!allowed.has(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
  }
}

export function computeVoucherDiscount(voucher, lines) {
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  const eligible = voucher.product_ids
    ? lines.filter((l) => voucher.product_ids.includes(l.id))
    : lines;
  const eligibleSubtotal = eligible.reduce((sum, l) => sum + l.price * l.qty, 0);
  if (eligibleSubtotal <= 0) {
    throw new HttpError(409, "No items in your cart are eligible for this voucher.", "voucher_ineligible");
  }
  if (eligibleSubtotal < voucher.min_amount) {
    throw new HttpError(409, "Eligible items do not reach the minimum order amount for this voucher.", "voucher_min_not_met");
  }
  let rawDiscount = voucher.kind === "percent"
    ? Math.round((eligibleSubtotal * voucher.value) / 100)
    : voucher.value;
  if (voucher.kind === "percent" && voucher.max_discount != null) {
    rawDiscount = Math.min(rawDiscount, voucher.max_discount);
  }
  const discount = Math.min(rawDiscount, eligibleSubtotal);
  const amount = subtotal - discount;
  if (amount <= 0) {
    throw new HttpError(409, "Order total after discount must be greater than zero.", "voucher_exceeds_total");
  }
  return { subtotal, discount, amount };
}

export function createMerchVouchers({ db, now = () => Date.now(), expireOrders = null }) {
  const voucherView = (v, t) => ({
    code: v.code,
    campaignId: v.campaign_id,
    claimedAt: v.claimed_ms,
    expiresAt: v.expires_ms,
    usedOrder: v.used_order || null,
    used: Boolean(v.used_order),
    expired: !v.used_order && t >= v.expires_ms
  });

  const publicCampaignView = (c, myVoucher, t) => {
    const remaining = Math.max(0, c.total - c.claimed);
    return {
      id: c.id,
      name: c.name,
      startsAt: c.starts_ms,
      endsAt: c.ends_ms,
      kind: c.kind,
      value: c.value,
      maxDiscount: c.max_discount,
      minAmount: c.min_amount,
      productIds: c.product_ids,
      voucherValidUntil: c.voucher_valid_until_ms,
      total: c.total,
      remaining,
      hasRemaining: remaining > 0,
      myVoucher: myVoucher ? voucherView(myVoucher, t) : null
    };
  };

  const adminCampaignView = (c) => ({
    id: c.id,
    name: c.name,
    startsAt: c.starts_ms,
    endsAt: c.ends_ms,
    kind: c.kind,
    value: c.value,
    maxDiscount: c.max_discount,
    minAmount: c.min_amount,
    productIds: c.product_ids,
    voucherValidUntil: c.voucher_valid_until_ms,
    total: c.total,
    claimed: c.claimed,
    remaining: Math.max(0, c.total - c.claimed),
    state: c.state,
    counts: {
      taken: Number(c.taken_count ?? c.claimed ?? 0),
      used: Number(c.used_count ?? 0),
      expired: Number(c.expired_count ?? 0)
    },
    createdBy: c.created_by,
    createdAt: c.created_ms,
    updatedAt: c.updated_ms
  });

  async function logAudit(q, campaignId, action, actor, detail = {}) {
    await q.query(
      `INSERT INTO merch_voucher_campaign_log (campaign_id, action, actor, detail, at) VALUES ($1,$2,$3,$4,${ts(5)})`,
      [campaignId, action, String(actor || "admin").slice(0, 80), JSON.stringify(detail), now()]
    );
  }

  async function fetchAdminCampaign(q, id, t) {
    return one(q, `
      SELECT ${CAMPAIGN_COLS},
        COUNT(v.code)::int AS taken_count,
        COUNT(v.code) FILTER (WHERE v.used_order IS NOT NULL)::int AS used_count,
        COUNT(v.code) FILTER (WHERE v.used_order IS NULL AND v.expires_at <= ${ts(2)})::int AS expired_count
      FROM merch_voucher_campaigns c
      LEFT JOIN merch_vouchers v ON v.campaign_id = c.id
      WHERE c.id = $1
      GROUP BY c.id
    `, [id, t]);
  }

  async function publicCampaigns(emailRaw) {
    if (expireOrders) await expireOrders();
    const email = normEmail(emailRaw);
    const t = now();
    const current = await one(db, `
      SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c
      WHERE c.state = 'open' AND c.starts_at <= ${ts(1)} AND c.ends_at > ${ts(1)}
      ORDER BY c.starts_at ASC, c.id ASC LIMIT 1
    `, [t]);
    const next = await one(db, `
      SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c
      WHERE c.state = 'open' AND c.starts_at > ${ts(1)}
      ORDER BY c.starts_at ASC, c.id ASC LIMIT 1
    `, [t]);
    const currentVoucher = current && email
      ? await one(db, `SELECT ${VOUCHER_COLS} FROM merch_vouchers WHERE campaign_id=$1 AND email=$2`, [current.id, email])
      : null;
    /* The voucher the next order can use: the newest one that is not used and still valid, also from a round that is over. */
    const usable = email
      ? await one(db, `
          SELECT ${VOUCHER_COLS} FROM merch_vouchers
          WHERE email=$1 AND used_order IS NULL AND expires_at > ${ts(2)}
          ORDER BY claimed_at DESC LIMIT 1
        `, [email, t])
      : null;
    const mine = usable || currentVoucher;
    const terms = mine && await one(db, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1`, [mine.campaign_id]);
    return {
      serverTime: t,
      current: current ? publicCampaignView(current, currentVoucher, t) : null,
      next: next ? publicCampaignView(next, null, t) : null,
      myVoucher: mine ? { ...voucherView(mine, t), campaign: publicCampaignView(terms, null, t) } : null
    };
  }

  async function claim(campaignId, emailRaw) {
    const id = String(campaignId || "").trim();
    const email = normEmail(emailRaw);
    if (!id) throw missing();
    const t = now();
    return db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:merch-voucher:${id}:${email}`]);
      const existing = await one(q, `SELECT ${VOUCHER_COLS} FROM merch_vouchers WHERE campaign_id=$1 AND email=$2`, [id, email]);
      if (existing) {
        return { voucher: voucherView(existing, t), alreadyClaimed: true, serverTime: t };
      }
      const updated = await one(q, `
        UPDATE merch_voucher_campaigns c
        SET claimed = c.claimed + 1, updated_at = ${ts(2)}
        WHERE c.id = $1
          AND c.state = 'open'
          AND c.starts_at <= ${ts(2)}
          AND c.ends_at > ${ts(2)}
          AND c.claimed < c.total
        RETURNING ${CAMPAIGN_COLS}
      `, [id, t]);
      if (!updated) {
        const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1`, [id]);
        if (!c) throw missing();
        if (c.state === "stopped") throw new HttpError(409, "This campaign has been stopped.", "stopped");
        if (c.state === "draft" || t < c.starts_ms) throw new HttpError(409, "This campaign has not started yet.", "not_started");
        if (t >= c.ends_ms) throw new HttpError(409, "This campaign has ended.", "ended");
        if (c.claimed >= c.total) throw new HttpError(409, "All vouchers for this campaign have been claimed.", "sold_out");
        throw new HttpError(409, "Unable to claim a voucher right now.", "claim_unavailable");
      }
      let code;
      do {
        code = "MV" + Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
      } while (await one(q, "SELECT 1 FROM merch_vouchers WHERE code=$1", [code]));
      await q.query(
        `INSERT INTO merch_vouchers (code, campaign_id, email, claimed_at, expires_at) VALUES ($1,$2,$3,${ts(4)},${ts(5)})`,
        [code, updated.id, email, t, updated.voucher_valid_until_ms]
      );
      const created = await one(q, `SELECT ${VOUCHER_COLS} FROM merch_vouchers WHERE code=$1`, [code]);
      return { voucher: voucherView(created, t), alreadyClaimed: false, serverTime: t };
    });
  }

  async function adminList() {
    if (expireOrders) await expireOrders();
    const t = now();
    const rows = (await db.query(`
      SELECT ${CAMPAIGN_COLS},
        COUNT(v.code)::int AS taken_count,
        COUNT(v.code) FILTER (WHERE v.used_order IS NOT NULL)::int AS used_count,
        COUNT(v.code) FILTER (WHERE v.used_order IS NULL AND v.expires_at <= ${ts(1)})::int AS expired_count
      FROM merch_voucher_campaigns c
      LEFT JOIN merch_vouchers v ON v.campaign_id = c.id
      GROUP BY c.id
      ORDER BY c.created_at DESC, c.id DESC
    `, [t])).rows;
    return rows.map(adminCampaignView);
  }

  async function adminCreate(body, actor) {
    assertObject(body, EDITABLE_FIELDS);
    const v = validateCampaignInput(body);
    const t = now();
    const id = `mvc_${crypto.randomBytes(6).toString("hex")}`;
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      await q.query(`
        INSERT INTO merch_voucher_campaigns
          (id, name, starts_at, ends_at, kind, value, max_discount, min_amount, total, product_ids, voucher_valid_until, state, created_by, created_at, updated_at)
        VALUES ($1,$2,${ts(3)},${ts(4)},$5,$6,$7,$8,$9,$10,${ts(11)},'draft',$12,${ts(13)},${ts(13)})
      `, [id, v.name, v.startsAt, v.endsAt, v.kind, v.value, v.maxDiscount, v.minAmount, v.total, v.productIds, v.voucherValidUntil, by, t]);
      await logAudit(q, id, "create", by, v);
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  async function adminEdit(id, body, actor) {
    assertObject(body, EDITABLE_FIELDS);
    if (!Object.keys(body).length) throw bad("No fields to update.");
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state !== "draft") throw new HttpError(409, "Only draft campaigns can be edited.", "not_draft");
      const merged = {
        name: body.name !== undefined ? body.name : c.name,
        startsAt: body.startsAt !== undefined ? body.startsAt : c.starts_ms,
        endsAt: body.endsAt !== undefined ? body.endsAt : c.ends_ms,
        kind: body.kind !== undefined ? body.kind : c.kind,
        value: body.value !== undefined ? body.value : c.value,
        maxDiscount: body.maxDiscount !== undefined ? body.maxDiscount : c.max_discount,
        minAmount: body.minAmount !== undefined ? body.minAmount : c.min_amount,
        total: body.total !== undefined ? body.total : c.total,
        productIds: body.productIds !== undefined ? body.productIds : c.product_ids,
        voucherValidUntil: body.voucherValidUntil !== undefined ? body.voucherValidUntil : c.voucher_valid_until_ms
      };
      const v = validateCampaignInput(merged);
      await q.query(`
        UPDATE merch_voucher_campaigns
        SET name=$2, starts_at=${ts(3)}, ends_at=${ts(4)}, kind=$5, value=$6, max_discount=$7,
            min_amount=$8, total=$9, product_ids=$10, voucher_valid_until=${ts(11)}, updated_at=${ts(12)}
        WHERE id=$1
      `, [id, v.name, v.startsAt, v.endsAt, v.kind, v.value, v.maxDiscount, v.minAmount, v.total, v.productIds, v.voucherValidUntil, t]);
      await logAudit(q, id, "edit", by, body);
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  async function adminOpen(id, actor) {
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state !== "draft") throw new HttpError(409, "Only draft campaigns can be opened.", "wrong_state");
      await q.query(`UPDATE merch_voucher_campaigns SET state='open', updated_at=${ts(2)} WHERE id=$1`, [id, t]);
      await logAudit(q, id, "open", by, { from: c.state, to: "open" });
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  async function adminStop(id, actor) {
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state !== "open") throw new HttpError(409, "Only open campaigns can be stopped.", "wrong_state");
      await q.query(`UPDATE merch_voucher_campaigns SET state='stopped', updated_at=${ts(2)} WHERE id=$1`, [id, t]);
      await logAudit(q, id, "stop", by, { from: c.state, to: "stopped" });
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  async function adminExtend(id, body, actor) {
    assertObject(body, new Set(["endsAt", "voucherValidUntil"]));
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state === "stopped") throw new HttpError(409, "Stopped campaigns cannot be extended.", "wrong_state");
      const newEndsAt = parseTimeMs(body.endsAt, "endsAt");
      if (newEndsAt <= c.ends_ms) throw bad("New endsAt must be after the current endsAt.");
      const newValidUntil = body.voucherValidUntil !== undefined
        ? parseTimeMs(body.voucherValidUntil, "voucherValidUntil")
        : Math.max(c.voucher_valid_until_ms, newEndsAt);
      if (newValidUntil < c.voucher_valid_until_ms) throw bad("New voucherValidUntil cannot be earlier than the current value.");
      if (newValidUntil < newEndsAt) throw bad("voucherValidUntil cannot be before endsAt.");
      await q.query(
        `UPDATE merch_voucher_campaigns SET ends_at=${ts(2)}, voucher_valid_until=${ts(3)}, updated_at=${ts(4)} WHERE id=$1`,
        [id, newEndsAt, newValidUntil, t]
      );
      // Everyone in the campaign gets the longer validity, including vouchers already claimed.
      await q.query(`UPDATE merch_vouchers SET expires_at=${ts(2)} WHERE campaign_id=$1 AND expires_at < ${ts(2)}`, [id, newValidUntil]);
      await logAudit(q, id, "extend", by, {
        oldEndsAt: c.ends_ms,
        newEndsAt,
        oldVoucherValidUntil: c.voucher_valid_until_ms,
        newVoucherValidUntil: newValidUntil
      });
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  async function adminRaiseTotal(id, body, actor) {
    assertObject(body, new Set(["total"]));
    const newTotal = parseIntField(body.total, "total", { min: 1, max: 1_000_000 });
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state === "stopped") throw new HttpError(409, "Stopped campaigns cannot be modified.", "wrong_state");
      if (newTotal < c.claimed) throw new HttpError(409, "Total cannot be below the number of claimed vouchers.", "below_claimed");
      if (newTotal < c.total) throw bad("New total cannot be less than the current total.");
      await q.query(`UPDATE merch_voucher_campaigns SET total=$2, updated_at=${ts(3)} WHERE id=$1`, [id, newTotal, t]);
      await logAudit(q, id, "raise_total", by, { oldTotal: c.total, newTotal });
      return adminCampaignView(await fetchAdminCampaign(q, id, t));
    });
  }

  return {
    publicCampaigns,
    claim,
    adminList,
    adminCreate,
    adminEdit,
    adminOpen,
    adminStop,
    adminExtend,
    adminRaiseTotal
  };
}
