import crypto from "node:crypto";
import { SITE, productById, dealById } from "./catalog.js";
import { ts, ms } from "./db.js";
import { HttpError, normEmail } from "./service.js";
import { normalizeContent, buildMerchContent, merchType } from "./transfer.js";
import { vietqrConfig, vietQrPayload, qrMemo } from "./vietqr.js";
import { computeVoucherDiscount } from "./merch-vouchers.js";
import { detectType } from "./uploads.js";

const bad = (message) => new HttpError(400, message, "bad_request");
const missing = () => new HttpError(404, "Merch order not found.", "not_found");
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const cols = `*, ${ms("created_at")} AS created_ms, ${ms("expires_at")} AS expires_ms, ${ms("paid_at")} AS paid_ms, ${ms("proof_at")} AS proof_ms, ${ms("completed_at")} AS completed_ms`;
const MAX_PROOF_BYTES = 5 * 1024 * 1024, PROOF_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const one = async (q, sql, params) => (await q.query(sql, params)).rows[0];
export const MERCH_FUNCTIONS = ["YE (Youth Engagement)", "iGV (incoming Global Volunteer)", "iGT (incoming Global Talent/Teacher)", "oGV (outgoing Global Volunteer)", "oGTa (outgoing Global Talent)", "F&L (Finance & Legality)", "TM (Talent Management)", "ER/BD/BrD/PD (External Relations)", "EwA (Engagement with AIESEC)", "LC/OE President", "Conference Team / MC Vietnam"];
/* A product may carry its own size list (the jersey has no 3XL); the rest share the site list. */
const sizesOf = (p) => p.sizes ?? SITE.sizes;
/* VND added to the price of one piece in this size. */
const extraOf = (p, size) => p?.sizeExtra?.[size] ?? 0;
const COMBO_ID = /^combo_[a-z0-9]{6,20}$/;
const comboItems = (c) => JSON.parse(c.items_json).map((i) => ({ ...i, p: productById(i.id) })).filter((i) => i.p);
/* One entry per piece in the combo, in order; the shirt-like pieces take the sizes the customer chose. */
function comboPicks(c, sizes) {
  const units = comboItems(c).flatMap((i) => Array.from({ length: i.qty }, () => i.p)), shirts = units.filter((p) => p.type === "sizes"), need = shirts.length;
  if (need && (!Array.isArray(sizes) || sizes.length !== need || !sizes.every((x, k) => sizesOf(shirts[k]).includes(x)))) throw bad(`Choose a size for each shirt in ${c.name}.`);
  let n = 0;
  return units.map((p) => ({ id: p.id, name: p.name, ...(p.type === "sizes" ? { size: sizes[n++] } : {}) }));
}
const comboView = (c, admin = false) => {
  const items = comboItems(c), list = items.reduce((t, i) => t + i.p.price * i.qty, 0), left = c.slots == null ? null : Math.max(c.slots - c.sold, 0);
  return { id: c.id, name: c.name, blurb: c.blurb, image: c.image, price: c.price, listPrice: list, slots: c.slots, left, items: items.map((i) => ({ id: i.id, name: i.p.name, type: i.p.type, qty: i.qty })), ...(admin ? { active: c.active, sold: c.sold } : {}) };
};
function comboInput(body, old) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
  const name = String(body.name ?? old?.name ?? "").trim(), blurb = String(body.blurb ?? old?.blurb ?? "").trim();
  if (!name || name.length > 80) throw bad("Give the combo a name of up to 80 characters.");
  if (blurb.length > 200) throw bad("The description can be 200 characters at most.");
  const price = body.price ?? old?.price;
  if (!Number.isInteger(price) || price < 1000 || price > 50_000_000) throw bad("Enter the combo price in VND.");
  const raw = body.items ?? (old && JSON.parse(old.items_json));
  if (!Array.isArray(raw) || !raw.length || raw.length > 6) throw bad("A combo needs one to six products.");
  const ids = new Set(), items = raw.map((i) => {
    if (!i || !productById(i.id) || ids.has(i.id) || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 5) throw bad("Each product can be listed once, one to five pieces.");
    ids.add(i.id); return { id: i.id, qty: i.qty };
  });
  const slots = "slots" in body ? body.slots : old?.slots ?? null;
  if (slots !== null && (!Number.isInteger(slots) || slots < 0 || slots > 100_000)) throw bad("Slots is a whole number, or empty for no limit.");
  if (slots !== null && old && slots < old.sold) throw bad(`${old.sold} are already taken, so slots cannot go below that.`);
  const image = "image" in body ? body.image : old?.image ?? null;
  if (image !== null && !(typeof image === "string" && /^\/[A-Za-z0-9_\-/]+(\.[A-Za-z0-9]+)?$/.test(image) && !image.includes("//") && image.length <= 160)) throw bad("The picture is a path on the site, such as /merch/combo.webp.");
  return { name, blurb, price, items: JSON.stringify(items), slots, image };
}

export function createMerch({ db, storage = null, env = {}, now = () => Date.now() }) {
  const view = (o, admin = false) => {
    const discount = Number(o.discount || 0);
    const subtotal = o.amount + discount;
    return { code: o.code, kind: "merch", ...(admin ? { name: o.name, email: o.email, phone: o.phone, lc: o.lc, aiesecFunction: o.aiesec_function, facebook: o.facebook, registered: o.registered, vatInvoice: !!o.vat_invoice, vatAddress: o.vat_address, vatCompany: o.vat_company, vatTaxCode: o.vat_tax_code, vatEmail: o.vat_email, remark: o.remark, cancelled: !!o.cancelled_at, confirmedBy: o.confirmed_by, paidReference: o.paid_reference, paidNote: o.paid_note } : {}), items: JSON.parse(o.items_json), subtotal, discount, amount: o.amount, amountMinor: o.amount, voucherCode: o.voucher_code || null, orderCurrency: "VND", status: o.status, paymentMethod: o.payment_method, provider: o.provider, currency: o.provider_currency, chargeAmount: o.provider_amount ?? o.amount, transferContent: o.transfer_content || o.code, awaitingConfirmation: o.status === "PENDING", stage: o.status === "PAID" ? (o.completed_at ? "completed" : "paid") : o.status === "PENDING" ? (o.proof_at ? "proof" : "awaiting") : "cancelled", hasProof: !!o.proof_key, note: o.note, createdAt: o.created_ms, proofAt: o.proof_ms ?? null, paidAt: o.paid_ms, completedAt: o.completed_ms ?? null };
  };
  const comboRows = async (q, ids) => ids.length ? (await q.query("SELECT * FROM merch_combos WHERE id = ANY($1::text[])", [ids])).rows : [];
  const price = async (items) => {
    if (!Array.isArray(items) || !items.length || items.length > 30) throw bad("Cart is empty or too large.");
    let amount = 0, deals = 0; const lines = [], seen = new Set();
    const combos = new Map((await comboRows(db, items.map((it) => it?.id).filter((id) => typeof id === "string" && COMBO_ID.test(id)))).map((r) => [r.id, r]));
    for (const it of items) {
      if (!it || typeof it !== "object") throw bad("Invalid cart item.");
      const qty = Number(it.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw bad("Invalid quantity.");
      if (typeof it.id === "string" && COMBO_ID.test(it.id)) {
        const c = combos.get(it.id);
        if (!c || !c.active) throw new HttpError(409, "This combo is not on sale.", "combo_closed");
        if (qty !== 1 || seen.has(c.id)) throw bad("Each combo can be ordered once per order.");
        seen.add(c.id);
        const picks = comboPicks(c, it.sizes), price = c.price + picks.reduce((n, x) => n + extraOf(productById(x.id), x.size), 0);
        lines.push({ id: c.id, combo: true, limited: c.slots != null, name: c.name, price, qty, picks, detail: picks.map((x) => x.size ? `${x.name} ${x.size}` : x.name).join(", ") }); amount += price; continue;
      }
      const deal = dealById(it.id);
      if (deal) {
        if (qty !== 1 || ++deals > 1) throw bad("Only one promotion deal per order.");
        if (now() < Date.parse(SITE.promo.startsAt) || now() >= Date.parse(SITE.promo.endsAt)) throw new HttpError(409, "The promotion is not running.", "promo_closed");
        lines.push({ id: deal.id, deal: true, name: deal.name, price: deal.price, qty }); amount += deal.price; continue;
      }
      const p = productById(it.id);
      if (!p) throw bad(`Unknown product "${String(it.id).slice(0, 40)}".`);
      if (p.type === "sizes" && !sizesOf(p).includes(it.size)) throw bad(`Choose a valid size for ${p.name}.`);
      const size = p.type === "sizes" ? it.size : undefined, price = p.price + extraOf(p, size);
      lines.push({ id: p.id, name: p.name, size, price, qty }); amount += price * qty;
    }
    return { amount, lines };
  };
  async function release(q, rows) {
    const deals = new Map();
    const orderCodes = [];
    const combos = new Map();
    for (const row of rows) {
      if (row.code) orderCodes.push(row.code);
      for (const line of JSON.parse(row.items_json)) { if (line.deal) deals.set(line.id, (deals.get(line.id) || 0) + 1); if (line.combo) combos.set(line.id, (combos.get(line.id) || 0) + 1); }
    }
    for (const id of [...combos.keys()].sort()) await q.query("UPDATE merch_combos SET sold=GREATEST(sold-$2::int,0) WHERE id=$1", [id, combos.get(id)]);
    for (const id of [...deals.keys()].sort()) await q.query("UPDATE deal_slots SET sold=GREATEST(sold-$2::int,0) WHERE deal_id=$1", [id, deals.get(id)]);
    if (orderCodes.length) await q.query("UPDATE merch_vouchers SET used_order=NULL WHERE used_order = ANY($1::text[])", [orderCodes]);
  }
  async function create(body) {
    const method = String(body?.paymentMethod || "vietqr").toLowerCase();
    if (!["vietqr", "bank"].includes(method)) throw bad("Invalid payment method.");
    const customer = body?.customer || {}, email = normEmail(customer.email), name = String(customer.name || "").trim().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("A valid e-mail is required.");
    if (!name) throw bad("Name is required.");
    /* The finance form's questions. A client that sends none of them still works; the store asks for all of them. */
    const text = (v, n) => String(v ?? "").trim().slice(0, n);
    const lcText = text(customer.lc, 60), facebook = text(customer.facebook, 200), fn = text(customer.function, 80), remark = text(customer.remark, 1000), vatAddress = text(customer.vatAddress, 300);
    const vat = customer.vatInvoice === true;
    if (fn && !MERCH_FUNCTIONS.includes(fn)) throw bad("Choose your function from the list.");
    if (customer.registered !== undefined && typeof customer.registered !== "boolean") throw bad("Say whether you registered.");
    /* A VAT invoice cannot be corrected later, so every detail it needs is required and checked here. */
    const vatCompany = text(customer.vatCompany, 160), vatTaxCode = text(customer.vatTaxCode, 20).replace(/[\s.]/g, ""), vatEmail = normEmail(customer.vatEmail || customer.email);
    if (vat) {
      if (!vatCompany) throw bad("The company or buyer name is required for a VAT invoice.");
      /* An individual invoice, as in the registration, has no tax code; a company invoice needs one. */
      if (customer.vatIndividual !== true && !/^\d{10}(-?\d{3})?$/.test(vatTaxCode)) throw bad("Enter the tax code: 10 digits, or 13 digits for a branch.");
      if (!vatAddress) throw bad("An address is required for a VAT invoice.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vatEmail)) throw bad("A valid e-mail to send the VAT invoice to is required.");
    }
    let voucherCode = null;
    if (body?.voucherCode !== undefined && body?.voucherCode !== null && body?.voucherCode !== "") {
      if (typeof body.voucherCode !== "string") throw bad("Invalid voucher code.");
      voucherCode = body.voucherCode.trim().toUpperCase() || null;
    }
    const { amount, lines } = await price(body?.items);
    if (voucherCode) {
      if (lines.some((l) => l.combo)) throw new HttpError(409, "Vouchers cannot be combined with a combo.", "voucher_with_combo");
      if (lines.some((l) => l.deal)) throw new HttpError(409, "Vouchers cannot be combined with a promotion deal.", "voucher_with_deal");
    }
    const token = crypto.randomBytes(32).toString("hex"), t = now();
    const o = await db.tx(async (q) => {
      const deals = lines.filter((l) => l.deal);
      if (deals.length) {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:merch-email:${email}`]);
        const active = (await q.query("SELECT items_json FROM merch_orders WHERE email=$1 AND status='PENDING'", [email])).rows.some((r) => JSON.parse(r.items_json).some((l) => l.deal));
        if (active) throw new HttpError(409, "You already have a pending promotion order.", "promo_pending");
        for (const l of deals) if (!(await q.query("UPDATE deal_slots SET sold=sold+1 WHERE deal_id=$1 AND sold < total RETURNING deal_id", [l.id])).rowCount) throw new HttpError(409, "This deal is sold out.", "sold_out");
      }
      for (const l of lines.filter((l) => l.combo).sort((a, b) => a.id.localeCompare(b.id))) {
        if (!(await q.query("UPDATE merch_combos SET sold=sold+1 WHERE id=$1 AND active AND (slots IS NULL OR sold < slots) RETURNING id", [l.id])).rowCount) throw new HttpError(409, "This combo is sold out.", "sold_out");
      }
      let finalAmount = amount, discount = 0, appliedVoucher = null;
      if (voucherCode) {
        const v = await one(q, `
          SELECT v.code, v.campaign_id, v.email, ${ms("v.expires_at")} AS expires_ms, v.used_order,
                 c.kind, c.value, c.max_discount, c.min_amount, c.product_ids
          FROM merch_vouchers v
          JOIN merch_voucher_campaigns c ON c.id = v.campaign_id
          WHERE v.code = $1
          FOR UPDATE OF v
        `, [voucherCode]);
        if (!v) throw new HttpError(404, "Voucher not found.", "voucher_not_found");
        if (v.used_order) throw new HttpError(409, "This voucher has already been used.", "voucher_used");
        if (t >= v.expires_ms) throw new HttpError(409, "This voucher has expired.", "voucher_expired");
        const calc = computeVoucherDiscount(v, lines);
        discount = calc.discount;
        finalAmount = calc.amount;
        appliedVoucher = v.code;
      }
      let code; do { code = "ILM" + Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join(""); } while (await one(q, "SELECT 1 FROM merch_orders WHERE code=$1", [code]));
      /* The memo follows the finance policy ("ILEAD 2027 Merch <type> <name> <LC>"). The internal code stays the lookup key and is
         appended only when another open order already has the same content, so two payments can still be told apart. */
      let content = buildMerchContent({ type: merchType(lines), name, lc: lcText }).content;
      const open = (await q.query("SELECT match_keys FROM merch_orders WHERE status='PENDING'")).rows.flatMap((r) => { try { return JSON.parse(r.match_keys); } catch { return []; } });
      if (open.includes(normalizeContent(content))) content = `${content} ${code}`;
      await q.query(`INSERT INTO merch_orders (code,email,name,phone,items_json,amount,status,created_at,expires_at,payment_method,provider,provider_currency,provider_amount,poll_token_hash,transfer_content,match_keys,voucher_code,discount,lc,aiesec_function,facebook,registered,vat_invoice,vat_address,remark,vat_company,vat_tax_code,vat_email) VALUES ($1,$2,$3,$4,$5,$6,'PENDING',${ts(7)},${ts(8)},'bank','manual','vnd',$6,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`, [code,email,name,String(customer.phone || "").slice(0,30),JSON.stringify(lines),finalAmount,t,t,hash(token),content,JSON.stringify([normalizeContent(content)]),appliedVoucher,discount,lcText || null,fn || null,facebook || null,typeof customer.registered === "boolean" ? customer.registered : null,vat,vat ? vatAddress : null,remark || null,vat ? vatCompany : null,vat ? vatTaxCode : null,vat ? vatEmail : null]);
      if (appliedVoucher) await q.query("UPDATE merch_vouchers SET used_order=$1 WHERE code=$2", [code, appliedVoucher]);
      return one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1`, [code]);
    });
    const bank = vietqrConfig(env, SITE), memo = qrMemo(o.transfer_content || o.code, undefined, o.code);
    return { order: view(o, true), pollToken: token, paymentInstructions: { bankId: bank.bankId, accountNo: bank.accountNo, accountName: bank.accountName, memo, vietQrPayload: vietQrPayload({ bankId: bank.bankId, accountNo: bank.accountNo, amount: o.amount, memo }) }, next: "Your order is awaiting payment confirmation." };
  }
  /* What a typed voucher code is worth, so the order can show the discount before it is placed. The code is the whole credential: it is
     random, used once and expires, so nothing else is asked. Wrong, used and expired codes answer alike enough to give nothing away. */
  async function voucherRule(codeRaw) {
    const code = String(codeRaw || "").trim().toUpperCase();
    const v = code.length > 40 ? null : await one(db, `
      SELECT v.code, v.used_order, ${ms("v.expires_at")} AS expires_ms, c.kind, c.value, c.max_discount, c.min_amount, c.product_ids
      FROM merch_vouchers v JOIN merch_voucher_campaigns c ON c.id = v.campaign_id WHERE v.code = $1`, [code]);
    if (!v) throw new HttpError(404, "Voucher not found.", "voucher_not_found");
    if (v.used_order) throw new HttpError(409, "This voucher has already been used.", "voucher_used");
    if (now() >= v.expires_ms) throw new HttpError(409, "This voucher has expired.", "voucher_expired");
    let productIds = v.product_ids; if (typeof productIds === "string") { try { productIds = JSON.parse(productIds); } catch { productIds = null; } }
    return { code: v.code, rule: { kind: v.kind, value: Number(v.value), maxDiscount: v.max_discount == null ? null : Number(v.max_discount), minAmount: Number(v.min_amount || 0), productIds: productIds?.length ? productIds : null } };
  }
  /* The poll token is the buyer's key to an order; a wrong code and a wrong token answer alike. */
  async function owned(code, token, q = db, lock = false) {
    const o = await one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1${lock ? " FOR UPDATE" : ""}`, [String(code || "").toUpperCase()]);
    if (!o || !o.poll_token_hash || !/^[0-9a-f]{64}$/i.test(String(token || ""))) throw missing();
    const a = Buffer.from(o.poll_token_hash, "hex"), b = Buffer.from(hash(token), "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw missing();
    return o;
  }
  async function status(code, token) {
    const { items, ...result } = view(await owned(code, token)); return result;
  }
  /* The buyer's proof of transfer: a photo or a PDF of the receipt, kept until an admin has looked at it. A new one replaces the old. */
  async function proof(code, token, buf, declaredType) {
    if (!storage) throw new HttpError(503, "File storage not configured.", "unconfigured");
    if (!buf?.length) throw new HttpError(400, "The file is empty.", "empty_file");
    if (buf.length > MAX_PROOF_BYTES) throw new HttpError(413, "File too large (5 MB maximum).", "file_too_large");
    const found = detectType(buf);
    if (!found || !PROOF_TYPES.includes(found.type)) throw new HttpError(415, "Send a photo or a PDF of the transfer receipt.", "unsupported_media_type");
    if (String(declaredType || "").split(";")[0].trim().toLowerCase() !== found.type) throw new HttpError(415, "File content does not match its Content-Type.", "type_mismatch");
    const key = `merch-proof/${crypto.randomBytes(24).toString("hex")}.${found.ext}`;
    const before = await owned(code, token);
    if (before.status !== "PENDING") throw new HttpError(409, "This order no longer takes a proof.", "not_pending");
    await storage.put(key, buf, found.type);
    let old = null;
    try {
      old = await db.tx(async (q) => {
        const o = await owned(code, token, q, true);
        if (o.status !== "PENDING") throw new HttpError(409, "This order no longer takes a proof.", "not_pending");
        await q.query(`UPDATE merch_orders SET proof_key=$2, proof_type=$3, proof_at=${ts(4)} WHERE code=$1`, [o.code, key, found.type, now()]);
        return o.proof_key;
      });
    } catch (e) { await storage.delete(key).catch(() => {}); throw e; }
    if (old) await storage.delete(old).catch(() => {});
    return status(code, token);
  }
  /* Admin: a short-lived link to the proof. */
  async function proofLink(code) {
    if (!storage) throw new HttpError(503, "File storage not configured.", "unconfigured");
    const o = await one(db, "SELECT code, proof_key, proof_type FROM merch_orders WHERE code=$1", [String(code || "").toUpperCase()]);
    if (!o) throw missing();
    if (!o.proof_key) throw new HttpError(404, "No proof was uploaded for this order.", "not_found");
    return { url: await storage.signedGetUrl(o.proof_key, 300, `${o.code}-proof`, { inline: true, contentType: o.proof_type }), contentType: o.proof_type, expiresInSeconds: 300 };
  }
  /* Admin: a paid order is handed over and closed. */
  async function complete(code, actor) {
    return db.tx(async (q) => {
      const o = await one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1 FOR UPDATE`, [String(code || "").toUpperCase()]);
      if (!o) throw missing();
      if (o.status !== "PAID") throw new HttpError(409, "Only a paid order can be completed.", "not_paid");
      if (!o.completed_at) await q.query(`UPDATE merch_orders SET completed_at=${ts(2)}, completed_by=$3 WHERE code=$1`, [o.code, now(), actor]);
      return view(await one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1`, [o.code]), true);
    });
  }
  async function list() { return (await db.query(`SELECT ${cols} FROM merch_orders ORDER BY created_at DESC`)).rows.map((o) => view(o, true)); }
  async function change(code, body, actor, cancel) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["by", "reference", "note"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    for (const [k, max] of [["reference",120],["note",500]]) if (body[k] != null && (typeof body[k] !== "string" || body[k].trim().length > max)) throw bad(`Invalid ${k}.`);
    return db.tx(async (q) => {
      const o = await one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1 FOR UPDATE`, [String(code || "").toUpperCase()]);
      if (!o) throw missing();
      /* A transfer can arrive after the order ran out: it can still be confirmed, unless someone cancelled it or its deal slot went back on sale. */
      const late = !cancel && o.status === "EXPIRED" && !o.cancelled_at && !JSON.parse(o.items_json).some((l) => l.deal || (l.combo && l.limited));
      if (o.status !== "PENDING" && !late) throw new HttpError(409, "This order is no longer pending.", "not_pending");
      if (late && o.voucher_code && !(await q.query("UPDATE merch_vouchers SET used_order=$1 WHERE code=$2 AND used_order IS NULL", [o.code, o.voucher_code])).rowCount) throw new HttpError(409, "The voucher of this order was used in another order since.", "voucher_used");
      if (cancel) { await q.query(`UPDATE merch_orders SET status='EXPIRED', cancelled_at=${ts(2)}, cancelled_by=$3, note='Cancelled by an admin.' WHERE code=$1`, [o.code, now(), actor]); await release(q, [o]); }
      else await q.query(`UPDATE merch_orders SET status='PAID', paid_at=${ts(2)}, confirmed_by=$3, paid_method='manual', paid_reference=$4, paid_note=$5 WHERE code=$1`, [o.code,now(),actor,body.reference?.trim() || null,body.note?.trim() || null]);
      return view(await one(q, `SELECT ${cols} FROM merch_orders WHERE code=$1`, [o.code]), true);
    });
  }
  async function comboList(admin) { const rows = (await db.query(`SELECT * FROM merch_combos ${admin ? "" : "WHERE active"} ORDER BY sort, created_at`)).rows; return rows.map((c) => comboView(c, admin)); }
  async function comboSave(id, body, actor) {
    return db.tx(async (q) => {
      const old = id ? await one(q, "SELECT * FROM merch_combos WHERE id=$1 FOR UPDATE", [id]) : null;
      if (id && !old) throw new HttpError(404, "Combo not found.", "not_found");
      const v = comboInput(body, old), by = String(actor || "admin").slice(0, 80);
      if (old) await q.query("UPDATE merch_combos SET name=$2, blurb=$3, image=$4, items_json=$5, price=$6, slots=$7, updated_at=now(), updated_by=$8 WHERE id=$1", [id, v.name, v.blurb, v.image, v.items, v.price, v.slots, by]);
      else { id = "combo_" + Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join("").toLowerCase(); await q.query("INSERT INTO merch_combos (id,name,blurb,image,items_json,price,slots,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [id, v.name, v.blurb, v.image, v.items, v.price, v.slots, by]); }
      return comboView(await one(q, "SELECT * FROM merch_combos WHERE id=$1", [id]), true);
    });
  }
  async function comboActive(id, on, actor) {
    const c = await one(db, "UPDATE merch_combos SET active=$2, updated_at=now(), updated_by=$3 WHERE id=$1 RETURNING *", [id, !!on, String(actor || "admin").slice(0, 80)]);
    if (!c) throw new HttpError(404, "Combo not found.", "not_found");
    return comboView(c, true);
  }
  return { combos: comboList, comboSave, comboActive, create, voucherRule, status, list, proof, proofLink, complete, confirm: (code, body, actor) => change(code, body, actor, false), cancel: (code, body, actor) => change(code, body, actor, true) };
}
