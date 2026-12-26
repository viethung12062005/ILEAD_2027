import crypto from "node:crypto";
import { productById } from "./catalog.js";
import { ts, ms } from "./db.js";
import { HttpError } from "./service.js";

const bad = (message) => new HttpError(400, message, "bad_request");
const missing = () => new HttpError(404, "Campaign not found.", "not_found");
const codeTaken = () => new HttpError(409, "This voucher code is already in use.", "code_taken");
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_RE = /^[A-Z0-9]{4,20}$/;
const one = async (q, sql, params) => (await q.query(sql, params)).rows[0];

const CAMPAIGN_COLS = [
  "c.id", "c.name", "c.code",
  `${ms("c.starts_at")} AS starts_ms`,
  `${ms("c.ends_at")} AS ends_ms`,
  "c.kind", "c.value", "c.max_discount", "c.min_amount",
  "c.total", "c.claimed", "c.product_ids",
  `${ms("c.voucher_valid_until")} AS voucher_valid_until_ms`,
  "c.state", "c.created_by",
  `${ms("c.created_at")} AS created_ms`,
  `${ms("c.updated_at")} AS updated_ms`
].join(", ");

const EDITABLE_FIELDS = new Set([
  "name", "code", "startsAt", "endsAt", "kind", "value", "maxDiscount", "minAmount", "total", "productIds", "voucherValidUntil"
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

function parseCode(raw, { required = false } = {}) {
  if (raw === undefined || raw === null || raw === "") {
    if (required) throw bad("Code must be 4 to 20 letters and digits (A-Z, 0-9).");
    return null;
  }
  if (typeof raw !== "string") throw bad("Code must be 4 to 20 letters and digits (A-Z, 0-9).");
  const norm = raw.trim().toUpperCase();
  if (!CODE_RE.test(norm)) throw bad("Code must be 4 to 20 letters and digits (A-Z, 0-9).");
  return norm;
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

function validateCampaignInput(input, { codeRequired = false } = {}) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 120) throw bad("Name must be 1 to 120 characters.");
  const code = parseCode(input.code, { required: codeRequired });
  const startsAt = parseTimeMs(input.startsAt, "startsAt");
  const endsAt = parseTimeMs(input.endsAt, "endsAt");
  if (endsAt <= startsAt) throw bad("endsAt must be after startsAt.");
  const voucherValidUntil = input.voucherValidUntil !== undefined && input.voucherValidUntil !== null
    ? parseTimeMs(input.voucherValidUntil, "voucherValidUntil")
    : endsAt;
  if (voucherValidUntil < endsAt) throw bad("voucherValidUntil cannot be before endsAt.");
  const kind = String(input.kind || "");
  if (kind !== "amount" && kind !== "percent") throw bad("kind must be \"amount\" or \"percent\".");
  const value = parseIntField(input.value, "value", { min: 1, max: kind === "percent" ? 100 : 1_000_000_000 });
  const maxDiscount = parseIntField(input.maxDiscount, "maxDiscount", { min: 1, max: 1_000_000_000, nullable: true });
  if (kind === "amount" && maxDiscount !== null) throw bad("maxDiscount is only valid for percent vouchers.");
  const minAmount = input.minAmount === undefined ? 0 : parseIntField(input.minAmount, "minAmount", { min: 0, max: 1_000_000_000 });
  const total = parseIntField(input.total, "total", { min: 1, max: 1_000_000 });
  const productIds = parseProductIds(input.productIds);
  return { name, code, startsAt, endsAt, kind, value, maxDiscount, minAmount, total, productIds, voucherValidUntil };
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

export function createMerchVouchers({ db, now = () => Date.now(), expireOrders = null, priceItems = null }) {
  const adminCampaignView = (c, log = []) => ({
    id: c.id,
    name: c.name,
    code: c.code,
    startsAt: c.starts_ms,
    endsAt: c.ends_ms,
    kind: c.kind,
    value: c.value,
    maxDiscount: c.max_discount,
    minAmount: c.min_amount,
    productIds: c.product_ids,
    total: c.total,
    used: c.claimed,
    remaining: Math.max(0, c.total - c.claimed),
    state: c.state,
    createdBy: c.created_by,
    createdAt: c.created_ms,
    updatedAt: c.updated_ms,
    log
  });

  async function logAudit(q, campaignId, action, actor, detail = {}) {
    await q.query(
      `INSERT INTO merch_voucher_campaign_log (campaign_id, action, actor, detail, at) VALUES ($1,$2,$3,$4,${ts(5)})`,
      [campaignId, action, String(actor || "admin").slice(0, 80), JSON.stringify(detail), now()]
    );
  }

  async function fetchLogs(q, campaignIds, limit = 10) {
    const map = new Map();
    if (!campaignIds.length) return map;
    const rows = (await q.query(`
      SELECT id, campaign_id, action, actor, detail, ${ms("at")} AS at_ms
      FROM (
        SELECT id, campaign_id, action, actor, detail, at,
               ROW_NUMBER() OVER (PARTITION BY campaign_id ORDER BY id DESC) AS rn
        FROM merch_voucher_campaign_log
        WHERE campaign_id = ANY($1::text[])
      ) sub
      WHERE rn <= $2
      ORDER BY campaign_id, id DESC
    `, [campaignIds, limit])).rows;
    for (const r of rows) {
      let list = map.get(r.campaign_id);
      if (!list) { list = []; map.set(r.campaign_id, list); }
      list.push({ id: r.id, action: r.action, actor: r.actor, detail: r.detail, at: r.at_ms });
    }
    return map;
  }

  async function fetchAdminCampaign(q, id) {
    const row = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id = $1`, [id]);
    if (!row) return null;
    const logs = await fetchLogs(q, [id]);
    return adminCampaignView(row, logs.get(id) || []);
  }

  async function generateUniqueCode(q) {
    let code;
    do {
      code = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
    } while (await one(q, "SELECT 1 FROM merch_voucher_campaigns WHERE upper(code)=$1", [code]));
    return code;
  }

  async function checkVoucher(body) {
    assertObject(body, new Set(["code", "items"]));
    if (typeof body.code !== "string" || !body.code.trim()) throw bad("Enter a voucher code.");
    const code = body.code.trim().toUpperCase();
    if (!priceItems) throw new HttpError(500, "Pricing service unavailable.", "internal_error");
    const { lines } = priceItems(body.items);
    if (lines.some((l) => l.deal)) {
      throw new HttpError(409, "Vouchers cannot be combined with a promotion deal.", "voucher_with_deal");
    }
    if (expireOrders) await expireOrders();
    const t = now();
    const c = await one(db, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE upper(c.code) = $1`, [code]);
    if (!c || c.state !== "open" || t < c.starts_ms || t >= c.ends_ms) {
      throw new HttpError(409, "This voucher code is not valid or not active right now.", "voucher_invalid");
    }
    if (c.claimed >= c.total) {
      throw new HttpError(409, "All uses of this voucher have been claimed.", "voucher_exhausted");
    }
    const calc = computeVoucherDiscount(c, lines);
    return {
      code: c.code,
      name: c.name,
      kind: c.kind,
      value: c.value,
      maxDiscount: c.max_discount,
      minAmount: c.min_amount,
      productIds: c.product_ids,
      subtotal: calc.subtotal,
      discount: calc.discount,
      amount: calc.amount,
      remaining: Math.max(0, c.total - c.claimed)
    };
  }

  async function adminList() {
    if (expireOrders) await expireOrders();
    const rows = (await db.query(`
      SELECT ${CAMPAIGN_COLS}
      FROM merch_voucher_campaigns c
      ORDER BY c.created_at DESC, c.id DESC
    `)).rows;
    const logs = await fetchLogs(db, rows.map((r) => r.id));
    return rows.map((r) => adminCampaignView(r, logs.get(r.id) || []));
  }

  async function adminCreate(body, actor) {
    assertObject(body, EDITABLE_FIELDS);
    const v = validateCampaignInput(body, { codeRequired: false });
    const t = now();
    const id = `mvc_${crypto.randomBytes(6).toString("hex")}`;
    const by = String(actor || "admin").slice(0, 80);
    try {
      return await db.tx(async (q) => {
        const code = v.code || await generateUniqueCode(q);
        if (v.code && await one(q, "SELECT 1 FROM merch_voucher_campaigns WHERE upper(code)=$1", [code])) {
          throw codeTaken();
        }
        await q.query(`
          INSERT INTO merch_voucher_campaigns
            (id, name, code, starts_at, ends_at, kind, value, max_discount, min_amount, total, product_ids, voucher_valid_until, state, created_by, created_at, updated_at)
          VALUES ($1,$2,$3,${ts(4)},${ts(5)},$6,$7,$8,$9,$10,$11,${ts(12)},'draft',$13,${ts(14)},${ts(14)})
        `, [id, v.name, code, v.startsAt, v.endsAt, v.kind, v.value, v.maxDiscount, v.minAmount, v.total, v.productIds, v.voucherValidUntil, by, t]);
        await logAudit(q, id, "create", by, { ...v, code });
        return fetchAdminCampaign(q, id);
      });
    } catch (e) {
      if (e?.code === "23505") throw codeTaken();
      throw e;
    }
  }

  async function adminEdit(id, body, actor) {
    assertObject(body, EDITABLE_FIELDS);
    if (!Object.keys(body).length) throw bad("No fields to update.");
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    try {
      return await db.tx(async (q) => {
        const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
        if (!c) throw missing();
        if (c.state !== "draft") throw new HttpError(409, "Only draft campaigns can be edited.", "not_draft");
        const nextEndsAt = body.endsAt !== undefined ? body.endsAt : c.ends_ms;
        const merged = {
          name: body.name !== undefined ? body.name : c.name,
          code: body.code !== undefined ? body.code : c.code,
          startsAt: body.startsAt !== undefined ? body.startsAt : c.starts_ms,
          endsAt: nextEndsAt,
          kind: body.kind !== undefined ? body.kind : c.kind,
          value: body.value !== undefined ? body.value : c.value,
          maxDiscount: body.maxDiscount !== undefined ? body.maxDiscount : c.max_discount,
          minAmount: body.minAmount !== undefined ? body.minAmount : c.min_amount,
          total: body.total !== undefined ? body.total : c.total,
          productIds: body.productIds !== undefined ? body.productIds : c.product_ids,
          voucherValidUntil: body.voucherValidUntil !== undefined ? body.voucherValidUntil : nextEndsAt
        };
        const v = validateCampaignInput(merged, { codeRequired: true });
        if (v.code !== c.code && await one(q, "SELECT 1 FROM merch_voucher_campaigns WHERE upper(code)=$1 AND id<>$2", [v.code, id])) {
          throw codeTaken();
        }
        await q.query(`
          UPDATE merch_voucher_campaigns
          SET name=$2, code=$3, starts_at=${ts(4)}, ends_at=${ts(5)}, kind=$6, value=$7, max_discount=$8,
              min_amount=$9, total=$10, product_ids=$11, voucher_valid_until=${ts(12)}, updated_at=${ts(13)}
          WHERE id=$1
        `, [id, v.name, v.code, v.startsAt, v.endsAt, v.kind, v.value, v.maxDiscount, v.minAmount, v.total, v.productIds, v.voucherValidUntil, t]);
        await logAudit(q, id, "edit", by, body);
        return fetchAdminCampaign(q, id);
      });
    } catch (e) {
      if (e?.code === "23505") throw codeTaken();
      throw e;
    }
  }

  async function adminOpen(id, body, actor) {
    const payload = body === undefined || body === null ? {} : body;
    assertObject(payload, new Set(["durationMinutes"]));
    const durationMinutes = payload.durationMinutes !== undefined && payload.durationMinutes !== null
      ? parseIntField(payload.durationMinutes, "durationMinutes", { min: 1, max: 43200 })
      : null;
    const t = now();
    const by = String(actor || "admin").slice(0, 80);
    return db.tx(async (q) => {
      const c = await one(q, `SELECT ${CAMPAIGN_COLS} FROM merch_voucher_campaigns c WHERE c.id=$1 FOR UPDATE`, [id]);
      if (!c) throw missing();
      if (c.state !== "draft") throw new HttpError(409, "Only draft campaigns can be opened.", "wrong_state");
      if (durationMinutes !== null) {
        const newStartsAt = t;
        const newEndsAt = t + durationMinutes * 60_000;
        await q.query(
          `UPDATE merch_voucher_campaigns SET state='open', starts_at=${ts(2)}, ends_at=${ts(3)}, voucher_valid_until=${ts(3)}, updated_at=${ts(2)} WHERE id=$1`,
          [id, newStartsAt, newEndsAt]
        );
        await logAudit(q, id, "open", by, { from: c.state, to: "open", durationMinutes, startsAt: newStartsAt, endsAt: newEndsAt });
      } else {
        await q.query(`UPDATE merch_voucher_campaigns SET state='open', updated_at=${ts(2)} WHERE id=$1`, [id, t]);
        await logAudit(q, id, "open", by, { from: c.state, to: "open" });
      }
      return fetchAdminCampaign(q, id);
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
      return fetchAdminCampaign(q, id);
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
      const newValidUntil = body.voucherValidUntil !== undefined && body.voucherValidUntil !== null
        ? parseTimeMs(body.voucherValidUntil, "voucherValidUntil")
        : Math.max(c.voucher_valid_until_ms || 0, newEndsAt);
      if (newValidUntil < newEndsAt) throw bad("voucherValidUntil cannot be before endsAt.");
      await q.query(
        `UPDATE merch_voucher_campaigns SET ends_at=${ts(2)}, voucher_valid_until=${ts(3)}, updated_at=${ts(4)} WHERE id=$1`,
        [id, newEndsAt, newValidUntil, t]
      );
      await logAudit(q, id, "extend", by, { oldEndsAt: c.ends_ms, newEndsAt });
      return fetchAdminCampaign(q, id);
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
      if (newTotal < c.claimed) throw new HttpError(409, "Total cannot be below the number of used vouchers.", "below_used");
      if (newTotal < c.total) throw bad("New total cannot be less than the current total.");
      await q.query(`UPDATE merch_voucher_campaigns SET total=$2, updated_at=${ts(3)} WHERE id=$1`, [id, newTotal, t]);
      await logAudit(q, id, "raise_total", by, { oldTotal: c.total, newTotal });
      return fetchAdminCampaign(q, id);
    });
  }

  return {
    checkVoucher,
    adminList,
    adminCreate,
    adminEdit,
    adminOpen,
    adminStop,
    adminExtend,
    adminRaiseTotal
  };
}
