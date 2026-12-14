import crypto from "node:crypto";
import { SITE, productById, dealById, packageById } from "./catalog.js";
import { ts, ms, ORDER_COLS } from "./db.js";
import { createAdjustments } from "./adjustments.js";
import { dueAtFor, paidState } from "./paid.js";
import { buildTransferContent, normalizeContent, contentMatches } from "./transfer.js";
import { qrGif, vietQrPayload, vietqrConfig, qrMemo } from "./vietqr.js";
import { renderMail, formatVnd } from "./mail_template.js";
import {
  createPayosCheckout,
  createStripeCheckout,
  staticVietQrPayment,
  vndToUsdCents
} from "./payments.js";

export class HttpError extends Error {
  constructor(status, message, code, fields) { super(message); this.status = status; this.code = code; if (fields) this.fields = fields; }
}
const bad = (m) => new HttpError(400, m, "bad_request");

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I: safe to read out and type
export const CODE_RE = /ILD[23456789A-HJ-NP-Z]{8}/g;
const newCode = () => "ILD" + Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normEmail = (e) => String(e || "").trim().toLowerCase();

const REG_FIELDS = [
  "consent", "full_name", "date_of_birth", "gender", "phone", "email", "social_link",
  "entity", "role", "tshirt_size", "package", "why_attend", "contribution",
  "food_preference", "arrival", "departure", "vat_invoice", "vat_information", "message",
  "half", "group_code", "nation",
  /* Registration form v2 (design/REGISTRATION.md) */
  "form", "ack_english", "gender_other", "id_number", "function", "expected_role", "agenda_expectation", "tribe_expectation",
  "organizing_expectation", "medical", "room_arrangement", "emergency_contact", "night_expectation", "night_suggestion",
  /* International delegate (IDG) form, design/REGISTRATION.md "IDG form" */
  "first_name", "surname", "social_platform", "social_platform_other", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "newbie_letter",
  "join_fully", "join_fully_reason", "transport_support", "needs_visa", "needs_invitation_letter", "visa_apply_place", "accompany_preference",
  "arrive_date", "arrive_time", "leave_date", "leave_time"
];
/* Answers that describe one person; each extra member of a group carries them (same rules as the lead). */
const MEMBER_FIELDS = REG_FIELDS.filter((k) => !["package", "group_code", "form", "half", "vat_invoice", "vat_information", "message"].includes(k));

/* Full registration form (form: "v2", sent by the website): required fields, option lists from SITE.registrationForm.
   The older minimal payload (no "form") is still accepted, so integrations and tests that predate the form keep working. */
const FORM = SITE.registrationForm || {};
const expectedRoleList = () => [...(FORM.roles || []), ...(FORM.expectedRoleExtra || [])];
const normId = (v) => String(v || "").replace(/[\s.-]/g, "").toLowerCase();
const isSouthEntity = (e) => (FORM.southEntities || []).some((x) => x.toLowerCase() === String(e || "").trim().toLowerCase());
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const validTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
function dobError(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || "")) return "Enter your date of birth.";
  const t = Date.parse(v + "T00:00:00Z"), y = new Date().getUTCFullYear();
  const yr = new Date(t).getUTCFullYear();
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v || yr < y - 100 || yr > y - 14) return "Enter a valid date of birth.";
  return "";
}
function formErrors(d, pkg, customer) {
  const f = {};
  const req = (k, label) => { if (!String(d[k] ?? "").trim()) f[k] = `${label} is required.`; };
  const oneOf = (k, list, label) => { if (!d[k]) f[k] = `${label} is required.`; else if (!list.includes(d[k])) f[k] = `Choose a valid ${label.toLowerCase()}.`; };
  if (!String(customer.name || "").trim()) f.full_name = "Full name is required.";
  const dobMsg = dobError(d.date_of_birth);
  if (dobMsg) f.date_of_birth = dobMsg;
  oneOf("gender", FORM.genders || [], "Gender");
  if (d.gender === "Other") req("gender_other", "Please describe your gender");
  if (!/^\+?[0-9 ().-]{7,20}$/.test(String(customer.phone || d.phone || ""))) f.phone = "Enter a valid phone number.";
  if (!/^[A-Za-z0-9][A-Za-z0-9 .-]{3,29}$/.test(String(d.id_number || ""))) f.id_number = "Enter your national ID number (4 to 30 letters or digits).";
  if (!/^https?:\/\/[^\s]{4,}$/i.test(String(d.social_link || ""))) f.social_link = "Enter the link to your Facebook profile (starting with https://).";
  oneOf("function", FORM.functions || [], "Function");
  oneOf("role", FORM.roles || [], "Role");
  oneOf("expected_role", expectedRoleList(), "Expected role");
  if (pkg.tshirt) oneOf("tshirt_size", FORM.tshirtSizes || [], "T-shirt size");
  if (pkg.delegateType === "idg") req("nation", "Nation");
  else oneOf("entity", SITE.entities || [], "LC / OE");
  for (const [k, l] of [["why_attend", "This answer"], ["contribution", "This answer"], ["agenda_expectation", "This answer"], ["tribe_expectation", "This answer"],
    ["food_preference", "Food preference"], ["medical", "Medical conditions (write N/A if none)"], ["night_expectation", "This answer"], ["emergency_contact", "Emergency contact"]]) req(k, l);
  oneOf("room_arrangement", FORM.rooms || [], "Room arrangement");
  if (d.consent !== true) f.consent = "You need to accept the consent notice.";
  if (d.ack_english !== true) f.ack_english = "Please confirm that you filled in the form in English.";
  if (pkg.delegateType !== "idg" && (pkg.region === "north" || pkg.region === "south") && d.entity && (pkg.region === "south") !== isSouthEntity(d.entity) && d.entity !== "International entity") {
    f.package = "This package does not match the region of your LC. Choose the package for your region.";
  }
  return f;
}

/* International delegates (IDG): the form mirrors the IDG Google Form (design/REGISTRATION.md, "IDG form"). Option lists come from
   SITE.registrationForm.idg. The photos are uploaded after the order exists, so the only file rule checked here is the Newbie letter:
   the delegate declares it (field newbie_letter = "yes") and the admin file list shows what really arrived. */
const IDG_FORM = FORM.idg || {};
const isNewbie = (role) => String(role || "") === (IDG_FORM.newbieRole || "Newbie");
function idgErrors(d, customer) {
  const f = {};
  const req = (k, label) => { if (!String(d[k] ?? "").trim()) f[k] = `${label} is required.`; };
  const oneOf = (k, list, label) => { if (!d[k]) f[k] = `${label} is required.`; else if (!list.includes(d[k])) f[k] = `Choose a valid ${label.toLowerCase()}.`; };
  req("first_name", "First name"); req("surname", "Surname");
  const dm = dobError(d.date_of_birth); if (dm) f.date_of_birth = dm;
  oneOf("gender", IDG_FORM.genders || ["Male", "Female"], "Gender");
  oneOf("social_platform", IDG_FORM.socialPlatforms || [], "Social media platform");
  if (d.social_platform === "Other") req("social_platform_other", "The platform name");
  req("social_link", "Social media link");
  if (!/^\+?[0-9 ().-]{7,20}$/.test(String(customer.phone || d.phone || ""))) f.phone = "Enter a valid phone number.";
  req("aiesec_country", "AIESEC country"); req("citizenship", "Country of citizenship"); req("lc_oe_ig", "Your LC/OE/IG");
  oneOf("function", IDG_FORM.functions || [], "Function");
  oneOf("role", IDG_FORM.roles || [], "Role");
  oneOf("commission", IDG_FORM.commissions || [], "Commission");
  if (isNewbie(d.role) && d.newbie_letter !== "yes") f.newbie_letter = "Upload the confirmation letter from your VP or your probation result (required for a Newbie).";
  oneOf("tshirt_size", IDG_FORM.tshirtSizes || FORM.tshirtSizes || [], "T-shirt size");
  oneOf("join_fully", ["yes", "other"], "This answer");
  if (d.join_fully === "other") req("join_fully_reason", "The reason");
  req("transport_support", "This answer");
  for (const k of ["why_attend", "contribution", "agenda_expectation"]) req(k, "This answer");
  oneOf("needs_visa", ["Yes", "No"], "This answer"); oneOf("needs_invitation_letter", ["Yes", "No"], "This answer");
  req("visa_apply_place", "This answer");
  for (const [k, l] of [["organizing_expectation", "This answer"], ["food_preference", "Food preference"], ["medical", "Medical conditions (write N/A if none)"],
    ["tribe_expectation", "This answer"], ["accompany_preference", "This answer"], ["emergency_contact", "Emergency contact"], ["night_expectation", "This answer"]]) req(k, l);
  oneOf("room_arrangement", IDG_FORM.rooms || [], "Room arrangement");
  for (const w of ["arrive", "leave"]) {
    if (!validDate(d[`${w}_date`])) f[`${w}_date`] = "Enter a valid date.";
    if (!validTime(d[`${w}_time`])) f[`${w}_time`] = "Enter a valid time (HH:MM).";
  }
  if (!f.arrive_date && !f.arrive_time && !f.leave_date && !f.leave_time && `${d.leave_date}T${d.leave_time}` <= `${d.arrive_date}T${d.arrive_time}`) f.leave_date = "Your departure must be after your arrival.";
  if (d.consent !== true) f.consent = "You need to accept the consent notice.";
  if (d.ack_english !== true) f.ack_english = "Please confirm that you filled in the form in English.";
  return f;
}
function validateRegistrationForm(d, pkg, customer, extra = {}) {
  const f = { ...(pkg.delegateType === "idg" ? idgErrors(d, customer) : formErrors(d, pkg, customer)), ...extra };
  if (Object.keys(f).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", f);
}

/* Group of 3 (one order, one payment): the person who registers is member 1; "members" holds the other two. */
export const GROUP_SIZE = 3;
const newGroupCode = () => "GRP" + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");

function sanitizeRegistration(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("Invalid registration payload.");
  const clean = {};
  for (const k of REG_FIELDS) {
    if (raw[k] === undefined || raw[k] === null) continue;
    if (typeof raw[k] === "boolean") clean[k] = raw[k];
    else if (typeof raw[k] === "string" || typeof raw[k] === "number") clean[k] = String(raw[k]).trim().slice(0, 2000);
  }
  /* Group of 3: the member names, as a list or as one string separated by new lines, commas or semicolons. */
  const gm = Array.isArray(raw.group_members) ? raw.group_members : (typeof raw.group_members === "string" ? raw.group_members.split(/[\n,;]+/) : null);
  if (gm) clean.group_members = gm.filter((x) => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, 120)).filter(Boolean).slice(0, 10);
  /* Group of 3 (form v2): the two other members, full details each. Anything but a list of objects is kept as an empty list. */
  if (Array.isArray(raw.members)) {
    clean.members = raw.members.slice(0, 5).map((m) => {
      const o = {};
      if (m && typeof m === "object") for (const k of MEMBER_FIELDS) {
        if (m[k] === undefined || m[k] === null) continue;
        if (typeof m[k] === "boolean") o[k] = m[k]; else if (typeof m[k] === "string" || typeof m[k] === "number") o[k] = String(m[k]).trim().slice(0, 2000);
      }
      return o;
    });
  }
  return clean;
}

export function isProdEnv(env = {}) {
  return env.NODE_ENV !== "development" && env.NODE_ENV !== "test";
}

export function createService({
  db,
  mailer,
  mailTemplates = null,
  secret,
  env = {},
  fetchImpl = fetch,
  now = () => Date.now(),
  siteUrl = "http://localhost:5170",
  orderTtlMin = 30,
  roundsNow = null
}) {
  /* Round windows and voucher validity use the server clock only. Non-production overrides (tests): opts.roundsNow,
     env.ROUNDS_NOW_OVERRIDE or SITE.roundsNowOverride (ISO date-time). */
  const ruleNow = () => {
    if (typeof roundsNow === "function") return roundsNow();
    if (!isProdEnv(env)) {
      const o = Date.parse(env.ROUNDS_NOW_OVERRIDE || SITE.roundsNowOverride || "");
      if (Number.isFinite(o)) return o;
    }
    return now();
  };
  const prod = isProdEnv(env);
  const tx = (fn) => db.tx(fn);
  const SELECT_ORDER = `SELECT ${ORDER_COLS} FROM orders`;
  /* First row of a statement on the pool or on a transaction client. */
  const one = async (q, text, params) => (await q.query(text, params)).rows[0];

  function vietqrProvider() {
    const forced = String(env.PAYMENT_PROVIDER || "").toLowerCase();
    if (["payos", "sepay", "mock"].includes(forced)) return forced;
    if (env.PAYOS_CLIENT_ID && env.PAYOS_API_KEY && env.PAYOS_CHECKSUM_KEY) return "payos";
    if (env.SEPAY_API_KEY) return "sepay";
    return "mock";
  }

  /* ---------- pricing: always computed on the server ---------- */
  function priceMerch(items) {
    if (!Array.isArray(items) || !items.length || items.length > 30) throw bad("Cart is empty or too large.");
    let amount = 0, deals = 0; const lines = [];
    for (const it of items) {
      if (!it || typeof it !== "object") throw bad("Invalid cart item.");
      const qty = Number(it.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw bad("Invalid quantity.");
      const deal = dealById(it.id);
      if (deal) {
        if (qty !== 1 || ++deals > 1) throw bad("Only one promotion deal per registration.");
        const t = now();
        if (t < Date.parse(SITE.promo.startsAt) || t >= Date.parse(SITE.promo.endsAt)) throw new HttpError(409, "The promotion is not running.", "promo_closed");
        lines.push({ id: deal.id, deal: true, name: deal.name, price: deal.price, qty });
        amount += deal.price;
        continue;
      }
      const p = productById(it.id);
      if (!p) throw bad(`Unknown product "${String(it.id).slice(0, 40)}".`);
      if (p.type === "sizes" && !SITE.sizes.includes(it.size)) throw bad(`Choose a valid size for ${p.name}.`);
      lines.push({ id: p.id, name: p.name, size: p.type === "sizes" ? it.size : undefined, price: p.price, qty });
      amount += p.price * qty;
    }
    return { amount, lines };
  }
  /* ---------- rounds ---------- */
  function assertPackageOpen(pkg) {
    if (!SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    const t = ruleNow();
    if (!SITE.packageOnSale(pkg, t)) {
      throw new HttpError(409, `${pkg.name} is not open for registration at the moment.`, "round_closed");
    }
  }
  function roundsStatus(audience) {
    const t = ruleNow(), open = SITE.registrationOpen ? SITE.openRoundIds(t) : [];
    const mine = (id) => { const p = packageById(id); return !audience || (p && pkgAudience(p) === audience); };
    return {
      serverTime: new Date(now()).toISOString(), rulesTime: new Date(t).toISOString(), registrationOpen: !!SITE.registrationOpen,
      rounds: SITE.rounds.map((r) => ({ id: r.id, name: r.name, from: r.from, to: r.to, label: r.label, open: open.includes(r.id), packages: audience ? (r.packages || []).filter(mine) : r.packages })).filter((r) => !audience || (r.packages || []).length),
      ...(audience === "vn" ? {} : { idgMethods: { bank: !!(SITE.idg.methods || {}).bank, card: false } }),
      openPackages: SITE.packages.filter((p) => (!audience || pkgAudience(p) === audience) && SITE.registrationOpen && SITE.packageOnSale(p, t)).map((p) => p.id)
    };
  }

  /* ---------- currency helpers ----------
     Orders are stored in minor units of the package currency. Every package, IDG included, is priced in VND (minorUnit 1).
     The API shows price / amount fields in major units and always adds the currency. No USD rate is ever applied to a package price. */
  const pkgCurrency = (pkg) => (pkg && pkg.currency) || "VND";
  const pkgMinor = (pkg) => (pkg && pkg.minorUnit) || 1;
  const priceMinorOf = (pkg) => (pkg.priceMinor != null ? pkg.priceMinor : pkg.price);
  const toMajor = (minor, pkg) => Math.round(minor) / pkgMinor(pkg);
  const isIdgPkg = (pkg) => !!pkg && pkg.delegateType === "idg";
  /* Audience split: IDG packages belong to "intl", every other package to "vn". A request for the other audience's package is refused. */
  const pkgAudience = (pkg) => (isIdgPkg(pkg) ? "intl" : "vn");
  const assertAudience = (pkg, audience) => {
    if (audience && pkg && pkgAudience(pkg) !== audience) throw new HttpError(403, "region_mismatch", "region_mismatch");
  };
  const fmtMoney = (minor, pkg) => pkgCurrency(pkg) === "USD" ? `USD ${toMajor(minor, pkg).toFixed(2)}` : `${minor} VND`;

  async function checkGroup(cleanReg) {
    const members = cleanReg.group_members || [];
    const code = String(cleanReg.group_code || "").toUpperCase().replace(/\s+/g, "");
    if (members.length) {
      const distinct = new Set(members.map((m) => normalizeContent(m)));
      if (members.length !== 3 || distinct.size !== 3) throw new HttpError(400, "A Group of 3 needs exactly 3 different member names.", "group_invalid");
      return;
    }
    if (!code) throw new HttpError(400, "A Group of 3 needs a group code or the names of the 3 members.", "group_required");
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new HttpError(400, "The group code must be 4 to 20 letters or digits.", "group_invalid");
    cleanReg.group_code = code;
    await assertGroupHasRoom(db, code); // early, cheap refusal; the binding check is repeated inside the order transaction
  }
  async function assertGroupHasRoom(q, code) {
    const used = (await one(q,
      `SELECT COUNT(*)::int AS n FROM registrations r JOIN orders o ON o.code=r.order_code
       WHERE o.status <> 'EXPIRED' AND o.package_id LIKE 'group3%' AND (r.data_json::jsonb)->>'group_code' = $1`,
      [code])).n;
    if (used >= 3) throw new HttpError(409, "This group already has 3 members.", "group_full");
  }

  /* group = true: a Group of 3 order (form v2). One order for three people: the amount is three times the per-person price
     and the group code is made by the server. */
  async function priceRegistration(data, { group = false, early = false } = {}) {
    const pkg = packageById(data?.package);
    if (!pkg) throw bad("Choose a valid package.");
    assertPackageOpen(pkg);
    const groupOrder = group && pkg.groupSize === GROUP_SIZE;
    if (pkg.standalone) {
      for (const k of ["tshirt_size", "half", "group_code", "group_members"]) delete data[k];
    }
    if (pkg.halfChoice) {
      if (!SITE.halves.some((h) => h.id === data.half)) throw new HttpError(400, "Choose the first half or the second half.", "half_required");
    } else delete data.half;
    if (groupOrder) { delete data.group_code; delete data.group_members; }
    else if (pkg.groupSize) await checkGroup(data);
    else { delete data.group_code; delete data.group_members; }
    if (!groupOrder) delete data.members;

    /* IDG Early Bird: `early` is decided by the caller (the order claims a slot in its own transaction, the quote only looks). */
    const earlyBird = early && isIdgPkg(pkg) && SITE.idg.earlyBird ? SITE.idg.earlyBird : null;
    const amount = earlyBird ? earlyBird.feeVnd : priceMinorOf(pkg); // minor units
    const perPerson = amount, qty = groupOrder ? GROUP_SIZE : 1;
    const line = { id: pkg.id, name: pkg.name, price: toMajor(perPerson, pkg), currency: pkgCurrency(pkg), qty };
    if (earlyBird) { line.earlyBird = true; line.basePrice = toMajor(priceMinorOf(pkg), pkg); }
    if (data.half) line.half = data.half;
    return { amount: perPerson * qty, perPerson, lines: [line], pkg, earlyBird: !!earlyBird, groupOrder };
  }

  /* ---------- IDG Early Bird slots ----------
     The first SITE.idg.earlyBird.slots IDG registrations get the Early Bird price. A slot is a number 1..slots held in orders.idg_early_slot
     (partial UNIQUE index, migration 023) and set back to NULL when the order expires or is cancelled. Without the key in the private
     pricing config the feature is off: no price, field or slot changes anywhere. */
  const earlyBirdCfg = () => SITE.idg.earlyBird || null;
  async function earlyBirdLeft(q) {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    const used = (await one(q, "SELECT COUNT(*)::int AS n FROM orders WHERE idg_early_slot IS NOT NULL")).n;
    return Math.max(eb.slots - used, 0);
  }
  /* Takes the lowest free slot inside the order's transaction (null when none is left). The per-feature advisory lock serialises
     claims, so two concurrent orders never choose the same number; the unique index is the backstop. Released with the transaction. */
  async function claimEarlySlot(q) {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:idg-early-bird"]);
    const r = await one(q,
      `SELECT s FROM generate_series(1, $1::int) s WHERE s NOT IN (SELECT idg_early_slot FROM orders WHERE idg_early_slot IS NOT NULL) ORDER BY s LIMIT 1`,
      [eb.slots]);
    return r ? Number(r.s) : null;
  }
  /* What the website may show for the IDG audience only. */
  async function idgEarlyBirdInfo() {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    const remaining = await earlyBirdLeft(db);
    return { slots: eb.slots, remaining, amount: eb.feeVnd, baseAmount: SITE.idg.feeVnd, currency: "VND", active: remaining > 0 };
  }

  /* Public price quote: the same pricing code as createOrder (priceRegistration), without creating anything or taking a slot.
     Send the registration the way an order would carry it: { registration: { package, form: "v2", entity, half } }.
     For IDG the Early Bird price is quoted while a slot is left; nothing is claimed.
     A Group of 3 is priced as a group only with form "v2" (exactly like the order). */
  async function quote(body, audience) {
    const reg = sanitizeRegistration(body?.registration);
    const p0 = packageById(reg.package);
    if (!p0) throw bad("Choose a valid package.");
    assertAudience(p0, audience);
    const group = reg.form === "v2" && p0.groupSize === GROUP_SIZE;
    delete reg.form;
    const left = isIdgPkg(p0) ? await earlyBirdLeft(db) : null;
    const r = await priceRegistration(reg, { group, early: left != null && left > 0 });
    const pkg = r.pkg, base = priceMinorOf(pkg), people = r.groupOrder ? GROUP_SIZE : 1;
    return {
      package: pkg.id, name: pkg.name, currency: pkgCurrency(pkg), minorUnit: pkgMinor(pkg), people, group: r.groupOrder,
      basePerPerson: toMajor(base, pkg), perPerson: toMajor(r.perPerson, pkg), discountPerPerson: toMajor(base - r.perPerson, pkg),
      amount: toMajor(r.amount, pkg), amountMinor: r.amount,
      ...(isIdgPkg(pkg) && SITE.idg.earlyBird ? { earlyBird: r.earlyBird, earlyBirdRemaining: left } : {}),
      lines: r.lines
    };
  }

  /* ---------- orders ---------- */
  async function releaseOrder(code) {
    await tx(async (q) => {
      const o = await one(q, "SELECT code, status, items_json FROM orders WHERE code=$1 FOR UPDATE", [code]);
      if (!o || o.status !== "PENDING") return;
      await q.query("UPDATE orders SET status='EXPIRED', idg_early_slot=NULL, note='Payment gateway initialization failed.' WHERE code=$1", [code]);
      await releaseHolds(q, [o]);
    });
  }

  /* Give back the promo slots held by orders. Call inside a transaction, after the orders were set to EXPIRED by this same
     transaction (so a held order is released exactly once). Rows are touched in sorted key order, so two concurrent releases
     and a concurrent claim can never deadlock. */
  async function releaseHolds(q, orders) {
    const deals = new Map();
    for (const o of orders) {
      for (const l of JSON.parse(o.items_json)) if (l.deal) deals.set(l.id, (deals.get(l.id) || 0) + 1);
    }
    for (const id of [...deals.keys()].sort()) {
      await q.query("UPDATE deal_slots SET sold = GREATEST(sold - $2::int, 0) WHERE deal_id=$1", [id, deals.get(id)]);
    }
  }

  async function expireStale() {
    const t = now();
    await tx(async (q) => {
      /* One statement flips and returns the stale orders: a concurrent expiry or payment cannot take the same row twice. */
      const stale = (await q.query(
        `UPDATE orders SET status='EXPIRED', idg_early_slot=NULL WHERE status='PENDING' AND expires_at < ${ts(1)}
           AND NOT (payment_method='bank' AND EXISTS (SELECT 1 FROM order_files f WHERE f.order_code = orders.code AND f.kind='payment_proof'))
         RETURNING code, items_json`, [t]
      )).rows;
      if (stale.length) await releaseHolds(q, stale);
    });
  }

  /* Computed stage (orders.status keeps its vocabulary): in_review (PENDING, the OC has not approved the form yet), awaiting_payment
     (approved, no proof), proof_submitted, paid (confirmed), expired, review. */
  const stageOf = (o) => {
    if (o.status === "PENDING" && o.payment_method === "bank") return o.has_proof ? "proof_submitted" : (o.reviewed_at != null ? "awaiting_payment" : "in_review");
    return String(o.status).toLowerCase();
  };
  const orderPkg = (o) => (o.package_id ? packageById(o.package_id) : null);
  /* Payment deadline and how the order was paid. OC (admin) output only: never part of a public or delegate answer (publicOrder adds
     it only for ops: true, which the admin routes set; /api/me uses admin: true for its own orders and must not show it). */
  const dueMsOf = (o) => dueAtFor(o, orderPkg(o), { site: SITE, idgDays: Number(SITE.idg?.bankHoldDays) || 7 });
  const opsFields = (o) => {
    const due = dueMsOf(o), { overdue, latePaid } = paidState(o, due, ruleNow());
    return {
      dueAt: due == null ? null : new Date(due).toISOString(), overdue, latePaid,
      paidMethod: o.paid_method || null, paidReference: o.paid_reference || null, paidNote: o.paid_note || null,
      cancelRequestedAt: isoOrNull(o.cancel_requested_at), cancelRequestReason: o.cancel_request_reason || null, cancelRequestStatus: cancelStatusOf(o),
      cancelRequestDecidedAt: isoOrNull(o.cancel_request_decided_at), cancelRequestDecidedBy: o.cancel_request_decided_by || null, cancelRequestNote: o.cancel_request_note || null
    };
  };
  const isoOrNull = (v) => (v == null ? null : new Date(Number(v)).toISOString());
  /* What the delegate sees of the OC review: in_review, approved (reviewed, not paid yet) or paid (PAID, also after the host submission). */
  const reviewOf = (o) => ({
    state: o.status === "PAID" ? "paid" : (o.reviewed_at != null ? "approved" : "in_review"),
    reviewedAt: isoOrNull(o.reviewed_at)
  });
  /* Cancellation request as the delegate sees it: only the state and the two moments. The reason, the OC's note and who decided stay
     internal, and no amount, fee or fine is ever part of it. cancelled = the OC recorded a cancellation case (orders.cancelled_at). */
  const cancelOf = (o) => ({
    state: o.cancelled_at != null ? "cancelled" : (o.cancel_requested_at == null ? "none" : (o.cancel_request_decision || "requested")),
    requestedAt: isoOrNull(o.cancel_requested_at),
    decidedAt: isoOrNull(o.cancel_request_decided_at)
  });
  const cancelStatusOf = (o) => (o.cancel_requested_at == null ? null : (o.cancel_request_decision || "pending"));
  const publicOrder = (o, { includeCheckIn = false, admin = false, ops = false } = {}) => ({
    code: o.code,
    kind: o.kind,
    name: o.name,
    email: o.email,
    items: JSON.parse(o.items_json),
    amount: toMajor(o.amount, orderPkg(o)),
    amountMinor: o.amount,
    orderCurrency: pkgCurrency(orderPkg(o)),
    packageId: o.package_id || null,
    /* IDG only: true when the order was priced at the Early Bird amount (stays true after a cancellation; the slot itself is given back). */
    ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true) } : {}),
    half: o.half_choice || null,
    transferContent: (o.payment_method === "card" || o.provider === "payos" || (o.kind === "registration" && !admin)) ? null : (o.transfer_content || o.code),
    paymentMethod: o.payment_method || "vietqr",
    provider: o.provider || "mock",
    currency: o.provider_currency || "vnd",
    chargeAmount: o.provider_amount ?? o.amount,
    status: o.status,
    awaitingConfirmation: o.status === "PENDING" && o.payment_method === "bank",
    stage: stageOf(o),
    review: reviewOf(o),
    cancel: cancelOf(o),
    ...(admin ? { reviewedBy: o.reviewed_by || null } : {}),
    ...(ops ? opsFields(o) : {}),
    proofSubmitted: Boolean(o.has_proof),
    note: o.note,
    createdAt: o.created_at,
    paidAt: o.paid_at,
    expiresAt: o.expires_at,
    checkIn: (includeCheckIn && o.kind === "registration" && o.status === "PAID" && o.checkin_token)
      ? { code: o.code, qrPayload: `ILEAD27:${o.code}:${o.checkin_token}` }
      : null
  });

  /* The registering person's e-mail and ID number against the members (2 and 3) of other live group orders. */
  async function assertNotAnotherGroupsMember(q, live, email, idKey) {
    if (idKey && await one(q, `SELECT 1 FROM order_members om JOIN orders o ON o.code=om.order_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [idKey])) {
      throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number");
    }
  }

  async function createOrder(body, audience) {
    const kind = body?.kind;
    const paymentMethod = String(body?.paymentMethod || "vietqr").toLowerCase();
    if (!["vietqr", "card", "bank"].includes(paymentMethod)) throw bad("Invalid payment method.");
    const c = body?.customer || {};
    const email = normEmail(c.email);
    let name = String(c.name || "").trim().slice(0, 120);
    if (!EMAIL_RE.test(email)) throw bad("A valid e-mail is required.");
    if (!name) throw bad("Name is required.");
    if (!["merch", "registration"].includes(kind)) throw bad("Unknown order kind.");
    if (kind === "registration" && !SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    /* Honeypot: a hidden field that people never fill in. Bots that do get the same plain refusal as any bad request. */
    if (typeof body?.website === "string" && body.website.trim()) throw bad("Invalid request.");

    await expireStale();
    const cleanReg = kind === "registration" ? sanitizeRegistration(body.registration) : null;
    if (cleanReg) assertAudience(packageById(cleanReg.package), audience);
    const fullForm = Boolean(cleanReg && cleanReg.form === "v2");
    if (cleanReg) delete cleanReg.form;
    const p0 = fullForm ? packageById(cleanReg.package) : null;
    const groupOrder = Boolean(fullForm && p0 && p0.groupSize === GROUP_SIZE);
    if (fullForm && p0?.delegateType === "idg") {
      /* IDG: the name is first name + surname, the AIESEC country is the "nation" used in the transfer content, the arrival city is a
         snapshot of the config, and nothing of the Vietnam-only form (members, ID number) is kept. Times are stored as entered (no time zone). */
      delete cleanReg.members; delete cleanReg.id_number;
      const fn = [cleanReg.first_name, cleanReg.surname].filter(Boolean).join(" ").slice(0, 120);
      if (fn) { name = fn; c.name = fn; }
      cleanReg.nation = cleanReg.aiesec_country;
      cleanReg.arrival_city = IDG_FORM.arrivalCity || "";
      cleanReg.arrive_at = `${cleanReg.arrive_date}T${cleanReg.arrive_time}`;
      cleanReg.leave_at = `${cleanReg.leave_date}T${cleanReg.leave_time}`;
      if (cleanReg.social_platform !== "Other") delete cleanReg.social_platform_other;
      if (cleanReg.join_fully !== "other") delete cleanReg.join_fully_reason;
    }
    if (fullForm) {
      let extra = {};
      if (groupOrder) {
        const members = cleanReg.members || [];
        if (members.length !== GROUP_SIZE - 1) {
          throw new HttpError(400, "A Group of 3 needs the details of all 3 members.", "group_invalid", { members: "Add the other 2 members." });
        }
        /* The person who registers confirms consent and the English form for the whole group. */
        members.forEach((m, i) => {
          m.consent = cleanReg.consent === true; m.ack_english = cleanReg.ack_english === true; m.package = cleanReg.package;
          if (!EMAIL_RE.test(normEmail(m.email))) extra[`members.${i + 1}.email`] = "Enter a valid e-mail.";
          for (const [k, msg] of Object.entries(formErrors(m, p0, { name: m.full_name, phone: m.phone }))) {
            if (k !== "consent" && k !== "ack_english") extra[`members.${i + 1}.${k}`] = msg;
          }
          delete m.package; m.email = normEmail(m.email);
        });
        /* The three members must differ, by e-mail and by ID number (same normalisation as the order-wide check). */
        const keyOf = [email, ...members.map((m) => m.email)], idOf = [cleanReg.id_number, ...members.map((m) => m.id_number)].map(normId);
        for (let i = 1; i < GROUP_SIZE; i++) {
          if (keyOf.indexOf(keyOf[i]) !== i && keyOf[i]) extra[`members.${i}.email`] = "Each member needs a different e-mail.";
          if (idOf[i] && idOf.indexOf(idOf[i]) !== i) extra[`members.${i}.id_number`] = "Each member needs a different ID number.";
        }
      }
      if (p0) validateRegistrationForm(cleanReg, p0, { name, phone: c.phone }, extra);
      cleanReg.form = "v2";
      cleanReg.consent_at = new Date(now()).toISOString();
      cleanReg.full_name = name;
      cleanReg.email = email;
      if (c.phone) cleanReg.phone = String(c.phone).trim().slice(0, 30);
    }
    let { amount, lines, pkg } = kind === "merch" ? priceMerch(body.items) : await priceRegistration(cleanReg, { group: groupOrder });
    if (groupOrder) cleanReg.group_code = newGroupCode();
    const transferFor = (earlyTag) => (pkg
      ? buildTransferContent({ pkg, earlyTag, name, lc: cleanReg.entity, fn: cleanReg.function || cleanReg.role, nation: cleanReg.nation })
      : null);
    let transfer = transferFor(null);
    /* IDG Early Bird: this order tries to take a slot inside its transaction (below); the price is final only after that. */
    const tryEarly = kind === "registration" && isIdgPkg(pkg) && !!earlyBirdCfg();

    let provider, providerCurrency, providerAmount, initProviderRef = null;
    const hasPayos = Boolean(env.PAYOS_CLIENT_ID && env.PAYOS_API_KEY && env.PAYOS_CHECKSUM_KEY);
    const hasSepay = Boolean(env.SEPAY_API_KEY);
    const hasStripe = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);

    /* Registrations (Vietnam and IDG) never start a payment: the order waits PENDING for the OC to review the form. After approval the OC
       e-mails a VietQR code for the exact order (sendPaymentMail). No gateway or bank setting is read here, and no QR is in the response. */
    const review = kind === "registration";
    let storedMethod = paymentMethod;
    if (review) {
      storedMethod = "bank"; // keeps the admin confirm flow (manual confirmation of a received transfer)
      provider = "manual";
      providerCurrency = "vnd";
      providerAmount = amount;
    } else if (paymentMethod === "bank") {
      throw new HttpError(409, "Bank transfer is only for registrations.", "bank_idg_only");
    } else if (paymentMethod === "vietqr") {
      provider = vietqrProvider();
      if (prod && provider === "mock") throw new HttpError(503, "VietQR payment gateway is not configured.", "gateway_unconfigured");
      if (prod && provider === "payos" && !hasPayos) throw new HttpError(503, "payOS credentials are incomplete.", "gateway_unconfigured");
      if (prod && provider === "sepay" && !hasSepay) throw new HttpError(503, "SePay credentials are incomplete.", "gateway_unconfigured");
      providerCurrency = "vnd";
      providerAmount = amount;
      if (provider === "payos" && hasPayos) {
        initProviderRef = String(Math.floor(now() / 1000) * 100000 + crypto.randomInt(10000, 99999));
      }
    } else {
      if (prod && !hasStripe) throw new HttpError(503, "International card payment is not configured.", "card_unconfigured");
      provider = hasStripe ? "stripe" : "mock";
      providerCurrency = String(env.STRIPE_CURRENCY || "usd").toLowerCase() === "vnd" ? "vnd" : "usd";
      providerAmount = providerCurrency === "usd" ? vndToUsdCents(amount, env.USD_VND_RATE) : amount;
    }

    // Stripe requires >= 30 min session TTL (we set 31 min); hold DB order for 35 min so webhooks arrive before expiry.
    const ttlMin = review ? Math.round((Number(SITE.reviewHoldDays) || 60) * 1440)
      : paymentMethod === "card" ? Math.max(orderTtlMin, 35) : orderTtlMin;
    const t = now();
    const hasDeal = lines.some((l) => l.deal);

    const pollToken = crypto.randomBytes(32).toString("hex");
    const order = await tx(async (q) => {
      /* The old SQLite writer lock made these read-then-write checks safe. Here they are serialised per e-mail (pending-order
         limits) and, for policy transfer content, across all orders. Always taken in this order, so no deadlock.
         The slot claims themselves do not rely on these locks: each is one conditional UPDATE. */
      if (fullForm && !pkg.standalone) {
        /* Duplicate registrations (same e-mail or same national ID number, ignoring case, spaces, dots and dashes) among live orders.
           Locks are taken in sorted order; the messages never repeat the data. */
        const idKey = normId(cleanReg.id_number);
        const lockKeys = [`ilead:reg-email:${email}`];
        if (idKey) lockKeys.push(`ilead:reg-id:${idKey}`); // IDG has no ID number: only the e-mail is checked
        if (groupOrder) for (const m of cleanReg.members) lockKeys.push(`ilead:reg-email:${m.email}`, `ilead:reg-id:${normId(m.id_number)}`);
        for (const k of [...new Set(lockKeys)].sort()) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [k]);
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        /* One e-mail may register more than one person (an OC or a friend registers for others), so the e-mail is not checked. */
        if (idKey && await one(q, `SELECT 1 FROM registrations r JOIN orders o ON o.code=r.order_code WHERE ${live}
             AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [idKey])) {
          throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number");
        }
      }
      if (groupOrder) {
        /* Same checks for members 2 and 3, against lead orders and other groups' members. Locks sorted, taken before any read. */
        const mem = cleanReg.members.map((m, i) => ({ pos: i + 2, email: m.email, idKey: normId(m.id_number) }));
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        for (const m of mem) {
          const fi = `members.${m.pos - 1}.id_number`;
          if (await one(q, `SELECT 1 FROM registrations r JOIN orders o ON o.code=r.order_code WHERE ${live}
               AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [m.idKey])
            || await one(q, `SELECT 1 FROM order_members om JOIN orders o ON o.code=om.order_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [m.idKey])) {
            throw new HttpError(409, `Member ${m.pos - 1}: a registration with this ID number already exists.`, "duplicate_id_number", { [fi]: "A registration with this ID number already exists." });
          }
        }
        /* The lead's e-mail / ID against earlier groups' members too. */
        await assertNotAnotherGroupsMember(q, live, email, normId(cleanReg.id_number));
      } else if (fullForm && !pkg.standalone) {
        const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')";
        await assertNotAnotherGroupsMember(q, live, email, normId(cleanReg.id_number));
      }
      if (hasDeal) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:order-email:${email}`]);
      if (transfer) await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:transfer-content"]);
      if (pkg?.groupSize && cleanReg.group_code) {
        // The member cap must hold under concurrency: one lock per group code, then count on this transaction's connection.
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:group:${cleanReg.group_code}`]);
        await assertGroupHasRoom(q, cleanReg.group_code);
      }
      if (hasDeal) {
        // Limit to 1 active PENDING promo order per email to prevent trivial slot exhaustion.
        const activePromo = (await q.query("SELECT items_json FROM orders WHERE email=$1 AND status='PENDING'", [email])).rows
          .some((row) => JSON.parse(row.items_json).some((l) => l.deal));
        if (activePromo) throw new HttpError(409, "You already have a pending promotion registration. Complete it or wait for it to expire.", "promo_pending");
        for (const l of lines) if (l.deal) {
          // Atomic: the slot is taken only while sold < total, so concurrent orders can never oversell the deal.
          const r = await q.query("UPDATE deal_slots SET sold = sold + 1 WHERE deal_id=$1 AND sold < total RETURNING deal_id", [l.id]);
          if (!r.rowCount) throw new HttpError(409, "This deal is sold out.", "sold_out");
        }
      }
      let earlySlot = null;
      if (tryEarly) {
        earlySlot = await claimEarlySlot(q);
        if (earlySlot) {
          /* Got a slot: reprice this order at the Early Bird amount (same rules, same transaction as the insert). */
          const eb = await priceRegistration(cleanReg, { group: groupOrder, early: true });
          amount = eb.amount; lines = eb.lines; providerAmount = amount;
          transfer = transferFor(earlyBirdCfg().transferLabel);
        }
      }
      let code; do { code = newCode(); } while (await one(q, "SELECT 1 FROM orders WHERE code=$1", [code]));
      let tc = transfer;
      if (tc) {
        // Two pending orders with the same policy content (same name, package) could not be told apart: add the order code to the newer one.
        const taken = new Set();
        for (const r of (await q.query("SELECT match_keys FROM orders WHERE status='PENDING' AND match_keys IS NOT NULL")).rows) for (const k of JSON.parse(r.match_keys)) taken.add(k);
        if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
      }
      if (initProviderRef) {
        while (await one(q, "SELECT 1 FROM orders WHERE provider=$1 AND provider_ref=$2", [provider, initProviderRef])) {
          initProviderRef = String(Math.floor(now() / 1000) * 100000 + crypto.randomInt(10000, 99999));
        }
      }
      const reg = kind === "registration";
      await q.query(
        `INSERT INTO orders (code,kind,email,name,phone,items_json,amount,status,created_at,expires_at,payment_method,provider,provider_ref,provider_currency,provider_amount,poll_token_hash,package_id,voucher_code,half_choice,transfer_content,match_keys,idg_early_slot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',${ts(8)},${ts(9)},$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [code, kind, email, name, String(c.phone || "").slice(0, 30), JSON.stringify(lines), amount, t, t + ttlMin * 60000, storedMethod, provider,
          initProviderRef, providerCurrency, providerAmount, sha(pollToken),
          reg ? pkg.id : null, null, reg ? (cleanReg.half ?? null) : null,
          reg && tc ? tc.content : null, reg && tc ? JSON.stringify(tc.keys) : null, earlySlot]
      );
      if (reg) {
        await q.query(`INSERT INTO registrations (order_code,email,data_json,created_at) VALUES ($1,$2,$3,${ts(4)})`, [code, email, JSON.stringify(cleanReg), t]);
        if (groupOrder) {
          for (const [i, m] of cleanReg.members.entries()) {
            await q.query("INSERT INTO order_members (order_code, position, email, id_key) VALUES ($1,$2,$3,$4)", [code, i + 2, m.email, normId(m.id_number)]);
          }
        }
      }
      return one(q, `${SELECT_ORDER} WHERE code=$1`, [code]);
    });

    const NEXT = "Thank you. The OC team will review your registration form. If it passes, you will receive an e-mail with a QR code for your exact registration. Do not transfer any money before you receive that e-mail.";
    if (review) {
      const updated = await one(db, `${SELECT_ORDER} WHERE code=$1`, [order.code]);
      try {
        await mailer.send({
          to: email,
          subject: `We received your ILEAD 2027 registration ${order.code}`,
          text: `Hi ${name},\n\nWe received your registration ${order.code} (${pkg ? fmtMoney(order.amount, pkg) : `${order.amount} VND`} for the type you chose).\nThe OC team now reviews your form and confirms whether Early Bird or OCIP applies. If it passes, you will receive another e-mail with a QR code for your exact registration, the final amount and the payment deadline.\nDo not transfer any money before you receive that e-mail.\n`
        });
      } catch (mailErr) {
        console.error("[mail_error]", mailErr?.message || mailErr);
      }
      return { order: publicOrder(updated), pollToken, next: NEXT };
    }

    let pay;
    try {
      if (paymentMethod === "vietqr") {
        if (provider === "payos" && hasPayos) {
          pay = await createPayosCheckout(order, env, fetchImpl);
        } else {
          pay = staticVietQrPayment(order, provider, env);
        }
      } else if (provider === "stripe") {
        pay = await createStripeCheckout(order, env, now(), fetchImpl);
        await db.query("UPDATE orders SET provider_ref=$1 WHERE code=$2", [pay.sessionId, order.code]);
      } else {
        pay = {
          provider: "mock",
          method: "card",
          currency: providerCurrency,
          chargeAmount: providerAmount,
          amount: order.amount,
          transferContent: order.code,
          orderCode: order.code,
          checkoutUrl: null,
          expiresAt: order.expires_at
        };
      }
    } catch (err) {
      await releaseOrder(order.code);
      console.error("[gateway_error]", err?.message || err);
      throw new HttpError(502, "Could not create payment session. Please try again.", "gateway_error");
    }

    pay.orderCurrency = pkgCurrency(pkg);
    const updated = await one(db, `${SELECT_ORDER} WHERE code=$1`, [order.code]);
    const payLine = paymentMethod === "card"
      ? (pay.checkoutUrl ? `Complete payment by Card / Link: ${pay.checkoutUrl}` : `Order ${order.code} (card demo mode).`)
      : `Transfer to ${pay.bank} ${pay.accountNo} (${pay.accountName}) with this exact content: ${pay.transferContent}`;
    try {
      await mailer.send({
        to: email,
        subject: `Your ILEAD 2027 ${kind === "merch" ? "order" : "registration"} ${order.code}`,
        text: `Hi ${name},\n\n${kind === "merch" ? "Order" : "Registration"} ${order.code}: ${order.amount} VND.\n${payLine}\nThis ${kind === "merch" ? "order" : "registration"} is held for ${ttlMin} minutes and will be confirmed automatically once paid.\nTrack it: ${siteUrl}/#orders\n`
      });
    } catch (mailErr) {
      console.error("[mail_error]", mailErr?.message || mailErr);
    }
    return { order: publicOrder(updated), payment: pay, pollToken };
  }

  /* ---------- registration form: public config, owner and admin reads, export ---------- */
  /* Option lists, packages and rounds for the website. Prices are for display only; every order is priced again on the server. */
  async function getSettings() {
    const rows = (await db.query("SELECT key, value FROM app_settings WHERE key IN ('booklet_url_vn', 'booklet_url_idg')")).rows;
    const values = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { bookletUrlVn: values.booklet_url_vn || "", bookletUrlIdg: values.booklet_url_idg || env.IDG_BOOKLET_URL || IDG_FORM.bookletUrl || "" };
  }
  async function updateSettings(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Invalid settings payload.");
    const keys = { bookletUrlVn: "booklet_url_vn", bookletUrlIdg: "booklet_url_idg" };
    const fields = {};
    for (const [key, value] of Object.entries(body)) {
      if (!Object.hasOwn(keys, key)) { fields[key] = "Unknown field."; continue; }
      try {
        if (typeof value !== "string" || value.length > 500 || (value !== "" && (new URL(value).protocol !== "https:" || !/^https:\/\//i.test(value) || /\s/.test(value)))) throw new Error();
      } catch { fields[key] = "Enter an absolute HTTPS URL of at most 500 characters, or an empty string."; }
    }
    if (Object.keys(fields).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", fields);
    await db.tx(async (q) => {
      for (const [key, value] of Object.entries(body)) await q.query("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [keys[key], value]);
    });
    return getSettings();
  }
  /* Per audience: "vn" gets the Vietnam wizard config, "intl" the IDG form config. The other audience's form, packages, prices and policy links are never included. */
  async function registrationConfig(audience) {
    const settings = await getSettings();
    const rf = SITE.registrationForm || {};
    const packages = SITE.packages.filter((p) => !audience || pkgAudience(p) === audience).map((p) => ({
      id: p.id, base: p.base, name: p.name, region: p.region, price: p.price, currency: p.currency, note: p.note, needsVoucher: p.needsVoucher,
      halfChoice: p.halfChoice, groupSize: p.groupSize, tshirt: p.tshirt, standalone: p.standalone, delegateType: p.delegateType, rounds: p.rounds
    }));
    if (audience === "intl") {
      return {
        region: "intl",
        bookletUrls: { idg: settings.bookletUrlIdg },
        /* IDG form (design/REGISTRATION.md). Links: TODO placeholders unless IDG_BOOKLET_URL / IDG_FEE_POLICY_URL are set. */
        idgForm: {
          genders: IDG_FORM.genders || [], socialPlatforms: IDG_FORM.socialPlatforms || [], functions: IDG_FORM.functions || [], roles: IDG_FORM.roles || [],
          commissions: IDG_FORM.commissions || [], tshirtSizes: IDG_FORM.tshirtSizes || rf.tshirtSizes || [], rooms: IDG_FORM.rooms || [],
          newbieRole: IDG_FORM.newbieRole || "Newbie", arrivalCity: IDG_FORM.arrivalCity || "", timezoneNote: "Vietnam time, GMT+7",
          event: { name: SITE.event?.name || "", dates: SITE.event?.dates || "", nights: SITE.event?.nights || "", venue: SITE.event?.venue || "" },
          location: IDG_FORM.location || IDG_FORM.arrivalCity || "", intro: IDG_FORM.intro || [], signoff: IDG_FORM.signoff || [],
          deadline: SITE.idg?.deadline || SITE.idg?.registration || "",
          bookletUrl: settings.bookletUrlIdg, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || ""
        },
        packages,
        /* Information-only payment step: no bank, QR or account is ever sent. IDG pays after the OC review, using the confirmation e-mail. */
        /* IDG Early Bird (null when the feature is off): slots = how many in total, remaining = how many are left now, amount = Early Bird fee,
           baseAmount = normal fee, all VND. Discount codes no longer exist for registration: discountCodes is always false. */
        idgEarlyBird: await idgEarlyBirdInfo(),
        payment: { dueDaysAfterEmail: Number(SITE.idg.bankHoldDays) || 7, lateFineVnd: SITE.idg.lateFineVnd, lateFineUsdApprox: SITE.idg.lateFineUsdApprox || 0, feeVnd: SITE.idg.feeVnd, feeUsd: SITE.idg.feeUsd || 0, feePolicyUrl: env.IDG_FEE_POLICY_URL || IDG_FORM.feePolicyUrl || "" },
        uploads: { idg: { kinds: ["id_front", "passport", "portrait", "newbie_letter"], maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] }},
        ...roundsStatus("intl")
      };
    }
    if (audience === "vn") {
      /* A delegate sees the deadline of the round that is open now, not the other rounds. */
      const openNow = SITE.registrationOpen ? SITE.openRoundIds(ruleNow()) : [];
      return {
        region: "vn",
        bookletUrls: { vn: settings.bookletUrlVn },
        form: {
          functions: rf.functions || [], roles: rf.roles || [], expectedRoles: expectedRoleList(), expectedTerm: rf.expectedTerm || "",
          genders: rf.genders || [], rooms: rf.rooms || [], tshirtSizes: rf.tshirtSizes || [], entities: SITE.entities || [],
          southEntities: rf.southEntities || [], maxTextLength: rf.maxTextLength || 2000
        },
        packages,
        halves: SITE.halves.map((h) => ({ id: h.id, name: h.name, dates: h.dates })),
        /* Information-only payment step: deadlines per round (Delegation Fee Policy) and the late fine. No bank, QR or account is ever sent. */
        payment: { feeDeadlines: ((SITE.feeDeadlines || {}).rounds || []).map((r) => ({ id: r.id, name: r.name, roundIds: r.roundIds, deadline: r.deadline, label: r.label, open: (r.roundIds || []).some((id) => openNow.includes(id)) })), lateFineVnd: (SITE.feeDeadlines || {}).lateFineVnd || 0, feePolicyUrl: SITE.feePolicyUrlVn || "" },
        group: { size: GROUP_SIZE, memberFileKinds: { 2: ["id_front_2", "id_back_2"], 3: ["id_front_3", "id_back_3"] } },
        uploads: { idPhoto: { kinds: ["id_front", "id_back"], maxFiles: 5, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png", "application/pdf"] },
          portrait: { kind: "portrait", memberKinds: { 2: "portrait_2", 3: "portrait_3" }, maxFiles: 1, maxBytes: 10 * 1024 * 1024, types: ["image/jpeg", "image/png"] }},
        ...roundsStatus("vn")
      };
    }
    throw new HttpError(403, "region_required", "region_required");
  }

  /* Kept for the old web route GET /api/orders/:code/payment. Payment details (QR, bank account, transfer content) are never
     returned by a public endpoint: the OC e-mails the QR after the registration form is approved. */
  async function paymentDetails(code, pollToken) {
    const o = await orderByPollToken(code, pollToken);
    return { payment: null, order: publicOrder(o) };
  }

  /* The answers of one registration. Owner: poll token. Admin: the route checks the admin token first. Never logged. */
  async function registrationData(code) {
    const r = await one(db, "SELECT data_json FROM registrations WHERE order_code=$1", [String(code || "").toUpperCase()]);
    return r ? JSON.parse(r.data_json) : null;
  }
  async function registrationForOwner(code, pollToken) {
    const o = await orderByPollToken(code, pollToken);
    return { code: o.code, registration: await registrationData(o.code) };
  }
  async function registrationForAdmin(code) {
    const c = String(code || "").toUpperCase();
    if (!(await one(db, "SELECT 1 AS x FROM orders WHERE code=$1", [c]))) throw new HttpError(404, "Registration not found.", "not_found");
    return { code: c, registration: await registrationData(c) };
  }

  /* CSV for the organisers. Cells that a spreadsheet could read as a formula start with a quote. ID number, date of birth, emergency
     contact and medical conditions are included only with full=true. */
  const csvCell = (v) => {
    let t = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  async function exportRows({ stage = "all", full = false } = {}) {
    await expireStale();
    if (stage !== "all" && !Object.hasOwn(ADMIN_STAGES, stage)) throw bad("Unknown stage filter.");
    const where = stage === "all" ? "TRUE" : ADMIN_STAGES[stage];
    const rows = stageRows((await db.query(`${SELECT_ORDER} WHERE kind='registration' AND ${where} ORDER BY created_at ASC`)).rows, stage);
    const cols = ["order_code", "stage", "created_at", "paid_at", "package", "amount_vnd", "name", "email", "phone", "entity", "nation",
      "function", "role", "expected_role", "gender", "tshirt_size", "half", "food_preference", "room_arrangement", "facebook", "consent_at"];
    const tailCols = ["group_code", "member_no"];
    const payCols = ["paidMethod", "dueAt", "overdue", "latePaid"]; // appended after every older column, in the plain and the full export
    /* IDG answers. Visa answers and the itinerary (Vietnam time, GMT+7, as entered) are sensitive: only with full=1. */
    const idgCols = ["social_platform", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "join_fully", "join_fully_reason", "arrival_city"];
    const idgFullCols = ["needs_visa", "needs_invitation_letter", "visa_apply_place", "arrive_at", "leave_at"];
    const idgCells = (d) => idgCols.map((k) => (k === "social_platform" && d.social_platform === "Other" && d.social_platform_other ? `Other: ${d.social_platform_other}` : d[k]));
    const idgFullCells = (d) => idgFullCols.map((k) => d[k]);
    const fullCols = ["date_of_birth", "id_number", "emergency_contact", "medical"];
    const out = [full ? [...cols, ...idgCols, ...tailCols, ...fullCols, ...idgFullCols, ...payCols] : [...cols, ...idgCols, ...tailCols, ...payCols]];
    const iso = (v) => (v == null || v === "" ? "" : new Date(Number(v)).toISOString());
    const genderOf = (d) => (d.gender === "Other" && d.gender_other ? `Other: ${d.gender_other}` : d.gender);
    for (const o of rows) {
      const d = (await registrationData(o.code)) || {};
      const grp = Array.isArray(d.members) && d.members.length > 0;
      const cells = [o.code, stageOf(o), iso(o.created_at), iso(o.paid_at), o.package_id, o.amount, o.name, o.email, o.phone || d.phone,
        d.entity, d.nation, d.function || d.role, d.function ? d.role : "", d.expected_role, genderOf(d), d.tshirt_size, o.half_choice, d.food_preference, d.room_arrangement,
        d.social_link, d.consent_at, ...idgCells(d), d.group_code, grp ? 1 : ""];
      if (full) cells.push(d.date_of_birth, d.id_number, d.emergency_contact, d.medical, ...idgFullCells(d));
      const pf = opsFields(o);
      cells.push(pf.paidMethod, pf.dueAt, pf.overdue, pf.latePaid);
      out.push(cells.map((x) => (x instanceof Date ? x.toISOString() : x)));
      /* A group is one order and one amount: the other members follow as extra rows, with no amount of their own. */
      if (grp) d.members.forEach((m, i) => {
        const mc = [o.code, stageOf(o), iso(o.created_at), iso(o.paid_at), o.package_id, "", "", m.full_name, m.email, m.phone,
          m.entity, m.nation, m.function || m.role, m.function ? m.role : "", m.expected_role, genderOf(m), m.tshirt_size, "", m.food_preference, m.room_arrangement,
          m.social_link, d.consent_at, ...idgCells({}), d.group_code, i + 2];
        if (full) mc.push(m.date_of_birth, m.id_number, m.emergency_contact, m.medical, ...idgFullCells({}));
        mc.push("", "", "", ""); // the payment columns belong to the order row only
        out.push(mc);
      });
    }
    return out;
  }
  async function exportCsv(opts) {
    return (await exportRows(opts)).map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  async function lookupOrder(code, email) {
    await expireStale();
    const o = await one(db, `${SELECT_ORDER} WHERE code=$1`, [String(code || "").toUpperCase()]);
    // same answer for "missing" and "wrong e-mail": no way to probe which codes exist
    if (!o || o.email !== normEmail(email)) throw new HttpError(404, "Registration not found.", "not_found");
    // Unauthenticated lookup intentionally omits checkIn QR payload (delivered via /api/me & confirmation e-mail).
    return publicOrder(o, { includeCheckIn: false });
  }

  /* "Add documents": code + the registration e-mail give a one-hour upload ticket (only its hash is stored, apart from the poll token). */
  const DOCS_TICKET_MS = 60 * 60 * 1000;
  async function documentsTicket(code, email) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    const o = await one(db, `${SELECT_ORDER} WHERE code=$1`, [c]);
    const want = Buffer.from(String(o?.email || ""));
    const got = Buffer.from(normEmail(email));
    // same answer for a missing order, a merch order and a wrong e-mail
    if (!o || o.kind !== "registration" || want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new HttpError(404, "Registration not found.", "not_found");
    const ticket = crypto.randomBytes(32).toString("hex");
    const expires = Date.now() + DOCS_TICKET_MS;
    await db.query("UPDATE orders SET docs_token_hash=$1, docs_token_expires_at=to_timestamp($2::double precision / 1000) WHERE code=$3", [sha(ticket), expires, c]);
    return { code: c, ticket, expiresAt: new Date(expires).toISOString() };
  }
  /* The order's poll token or an unexpired upload ticket opens the order for uploads and the checklist. */
  async function orderByUploadToken(code, token) {
    const tok = String(token || "");
    const c = String(code || "").toUpperCase();
    if (/^[0-9a-f]{64}$/i.test(tok)) {
      const t = await one(db, "SELECT docs_token_hash AS h FROM orders WHERE code=$1 AND docs_token_expires_at > to_timestamp($2::double precision / 1000)", [c, Date.now()]);
      if (t?.h) {
        const want = Buffer.from(t.h, "hex");
        const got = Buffer.from(sha(tok), "hex");
        if (want.length === got.length && crypto.timingSafeEqual(want, got)) return one(db, `${SELECT_ORDER} WHERE code=$1`, [c]);
      }
    }
    return orderByPollToken(code, token);
  }

  async function orderByPollToken(code, pollToken) {
    await expireStale();
    const tok = String(pollToken || "");
    if (!/^[0-9a-f]{64}$/i.test(tok)) throw new HttpError(404, "Registration not found.", "not_found");
    const o = await one(db, `${SELECT_ORDER} WHERE code=$1`, [String(code || "").toUpperCase()]);
    if (!o || !o.poll_token_hash) throw new HttpError(404, "Registration not found.", "not_found");
    const want = Buffer.from(o.poll_token_hash, "hex");
    const got = Buffer.from(sha(tok), "hex");
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw new HttpError(404, "Registration not found.", "not_found");
    return o;
  }

  /* Customer cancels a still unpaid order: it expires at once and its promo slot is given back. */
  async function cancelOrder(code, pollToken) {
    const o0 = await orderByPollToken(code, pollToken);
    await tx(async (q) => {
      const o = await one(q, "SELECT code, status, items_json FROM orders WHERE code=$1 FOR UPDATE", [o0.code]);
      if (o.status !== "PENDING") throw new HttpError(409, "Only an unpaid registration can be cancelled.", "not_cancellable");
      await q.query("UPDATE orders SET status='EXPIRED', idg_early_slot=NULL, note='Cancelled by the customer.' WHERE code=$1", [o.code]);
      await releaseHolds(q, [o]);
    });
    return pollOrderStatus(code, pollToken);
  }

  async function pollOrderStatus(code, pollToken) {
    const o = await orderByPollToken(code, pollToken);
    // Minimal non-PII status payload for checkout live polling.
    return {
      code: o.code,
      status: o.status,
      awaitingConfirmation: o.status === "PENDING" && o.payment_method === "bank",
      stage: stageOf(o),
      review: reviewOf(o),
      cancel: cancelOf(o),
      proofSubmitted: Boolean(o.has_proof),
      amount: toMajor(o.amount, orderPkg(o)),
      amountMinor: o.amount,
      orderCurrency: pkgCurrency(orderPkg(o)),
      currency: o.provider_currency || "vnd",
      chargeAmount: o.provider_amount ?? o.amount,
      note: o.note,
      paidAt: o.paid_at,
      expiresAt: o.expires_at
    };
  }

  /* Device order list (no login): every { code, token } pair is checked like the poll route does (sha256 of the token against the stored
     hash, constant time). A pair that does not match is dropped without a trace, so the answer never says which codes exist. Only the
     registration orders of the caller's audience come back, and only what the delegate typed in: no ID photos, phone, amounts, bank,
     voucher or admin fields. */
  const LOOKUP_MAX = 20;
  async function lookupOrders(pairs, audience) {
    if (!Array.isArray(pairs)) throw bad("\"orders\" must be a list.");
    if (pairs.length > LOOKUP_MAX) throw new HttpError(400, `At most ${LOOKUP_MAX} registrations per request.`, "too_many_orders");
    await expireStale();
    const dummy = Buffer.alloc(32);
    const out = [];
    const seen = new Set();
    for (const p of pairs) {
      const code = typeof p?.code === "string" ? p.code.trim().toUpperCase() : "";
      const tok = typeof p?.token === "string" ? p.token : "";
      if (!/^[A-Z0-9]{1,40}$/.test(code) || !/^[0-9a-f]{64}$/i.test(tok) || seen.has(code)) continue;
      const o = await one(db, `${SELECT_ORDER} WHERE code=$1`, [code]);
      const want = o?.poll_token_hash && /^[0-9a-f]{64}$/i.test(o.poll_token_hash) ? Buffer.from(o.poll_token_hash, "hex") : dummy;
      const got = Buffer.from(sha(tok), "hex");
      const match = want.length === got.length && crypto.timingSafeEqual(want, got) && want !== dummy;
      if (!o || !match || o.kind !== "registration") continue;
      const pkg = orderPkg(o);
      if (audience && pkg && pkgAudience(pkg) !== audience) continue;
      seen.add(code);
      const d = (await registrationData(o.code)) || {};
      const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      let names = [d.full_name, ...(Array.isArray(d.members) ? d.members.map((m) => m?.full_name) : [])].map(clean).filter(Boolean);
      if (names.length === 1 && Array.isArray(d.group_members) && d.group_members.length) names = d.group_members.map(clean).filter(Boolean);
      if (!names.length) names = [clean(o.name)].filter(Boolean);
      names = names.slice(0, 3);
      out.push({
        code: o.code, state: stageOf(o), createdAt: isoOrNull(o.created_at), reviewedAt: isoOrNull(o.reviewed_at),
        cancel: cancelOf(o), packageName: pkg?.name || null, people: names.length, names, email: o.email
      });
    }
    return out;
  }

  /* ---------- payment webhook ---------- */
  function verifySignature(rawBody, signature) {
    if (!secret || typeof signature !== "string" || signature.length !== 64 || !/^[0-9a-f]+$/i.test(signature)) return false;
    const want = crypto.createHmac("sha256", secret).update(rawBody).digest();
    const got = Buffer.from(signature, "hex");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }
  const sign = (rawBody) => crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  /* Matches a bank transfer that carries no order code by the normalized policy content stored with each order
     (SITE.transfer formats). Same provider and payment method only. Pass 1 wants the exact amount, pass 2 any amount
     (the normal amount check then sends it to REVIEW). The longest matching key wins, so "... NGUYEN VAN AN" is not
     taken for "... NGUYEN VAN A". Several equally good orders = ambiguous = no match, a person decides. */
  async function matchByContent(q, provider, memoNorm, amount) {
    if (!memoNorm) return { order: null };
    const pick = (rows, requireAmount) => {
      const scored = [];
      for (const r of rows) {
        if (requireAmount && (r.provider_amount ?? r.amount) !== amount) continue;
        let best = 0;
        for (const k of JSON.parse(r.match_keys)) {
          if (contentMatches(memoNorm, k)) best = Math.max(best, memoNorm.includes(k) ? k.length : k.length - 1000);
        }
        if (best !== 0) scored.push({ r, best });
      }
      if (!scored.length) return { order: null };
      const top = Math.max(...scored.map((x) => x.best));
      const tops = scored.filter((x) => x.best === top);
      return tops.length === 1 ? { order: tops[0].r } : { order: null, ambiguous: true };
    };
    const candidates = async (isPending) => (await q.query(
      `${SELECT_ORDER} WHERE match_keys IS NOT NULL AND payment_method='vietqr' AND provider=$1 AND (status = 'PENDING') = $2`,
      [provider, isPending]
    )).rows;
    const pending = await candidates(true);
    let r = pick(pending, true);
    if (r.order || r.ambiguous) return r;
    r = pick(pending, false);
    if (r.order || r.ambiguous) return r;
    return pick(await candidates(false), false);
  }

  /* Provider-neutral transaction: { txnId, amount, content, providerRef?, currency? }.
     Enforces strict provider binding and provider_ref-first matching. */
  async function applyPayment(provider, txn) {
    await expireStale();
    const txnId = String(txn.txnId || "").slice(0, 100), amount = Number(txn.amount);
    if (!txnId || !Number.isSafeInteger(amount) || amount <= 0) throw bad("Invalid transaction.");
    const content = String(txn.content || "").toUpperCase().replace(/[\s\-_.]/g, "");
    const codes = [...new Set(content.match(CODE_RE) || [])];
    const code = codes.length === 1 ? codes[0] : null;
    const ambiguousCodes = codes.length > 1;
    const memoNorm = normalizeContent(txn.content);
    const providerRef = txn.providerRef ? String(txn.providerRef).slice(0, 120) : null;
    const paidCurrency = txn.currency ? String(txn.currency).toLowerCase() : null;

    const outcome = await tx(async (q) => {
      /* Payments are applied one at a time (this lock replaces the old SQLite writer lock): the same transaction id twice, or two
         payments for one order, can never both pass the checks below. Matched orders are also row-locked (FOR UPDATE), so a
         concurrent cancel or expiry cannot slip between the status check and the update. */
      await q.query("SET LOCAL lock_timeout = '15s'"); // one stuck transaction must not block every webhook forever
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:payments"]);
      if (await one(q, "SELECT 1 FROM payments WHERE provider=$1 AND txn_id=$2", [provider, txnId])) return { duplicate: true };

      // 1. Match by (provider, provider_ref) FIRST whenever providerRef is present (payOS, Stripe).
      const byRef = providerRef
        ? await one(q, `${SELECT_ORDER} WHERE provider=$1 AND provider_ref=$2 FOR UPDATE`, [provider, providerRef])
        : null;
      const byCode = code ? await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [code]) : null;

      let o = null;
      let result = null;
      let note = null;
      let mutateOrder = true;
      let matchedBy = "code";

      if (byRef) {
        o = byRef;
        if (byCode && byCode.code !== byRef.code) {
          result = "CONTENT_MISMATCH";
          note = `Gateway reference matched ${byRef.code} but transfer content named ${byCode.code}; manual review required.`;
        }
      } else if (provider === "stripe") {
        // Stripe MUST match a known Stripe session (provider_ref); never settle from arbitrary client_reference_id alone.
        result = "UNMATCHED";
        mutateOrder = false;
      } else if (ambiguousCodes) {
        result = "UNMATCHED";
        mutateOrder = false;
      } else if (byCode) {
        if (byCode.provider && byCode.provider !== provider) {
          // Cross-provider transfer: record in payments table without mutating the victim's order!
          result = "PROVIDER_MISMATCH";
          mutateOrder = false;
        } else if (byCode.provider_ref && providerRef && byCode.provider_ref !== providerRef) {
          result = "REF_MISMATCH";
          mutateOrder = false;
        } else {
          o = byCode;
        }
      } else {
        // 3. No order code in the memo: match by the policy transfer content (+ amount), see matchByContent.
        const hit = await matchByContent(q, provider, memoNorm, amount);
        if (hit.order) {
          o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [hit.order.code]);
          matchedBy = "content";
        } else {
          result = "UNMATCHED";
          mutateOrder = false;
          if (hit.ambiguous) note = "Transfer content matches several registrations; manual review required.";
        }
      }

      if (!result && o) {
        const expectedCurrency = (o.provider_currency || "vnd").toLowerCase();
        const expectedAmount = o.provider_amount ?? o.amount;
        if (o.status === "PAID") {
          result = "DUPLICATE_PAYMENT";
          note = `Second payment of ${amount} ${paidCurrency || expectedCurrency} received; refund needed.`;
        } else if (o.status === "EXPIRED") {
          // Keep status='EXPIRED' so released promo deal_slots can NEVER be bypassed by a second late payment.
          result = "LATE";
          note = "Paid after the hold expired; confirm stock, then mark paid or refund.";
        } else if (o.status === "REVIEW") {
          // Never auto-settle an order already flagged for manual finance review.
          result = "REVIEW_PENDING";
          note = `Additional payment of ${amount} ${paidCurrency || expectedCurrency} received while under review.`;
        } else if (!paidCurrency && expectedCurrency !== "vnd") {
          result = "CURRENCY_MISMATCH";
          note = `Missing payment currency, expected ${expectedCurrency}.`;
        } else if (paidCurrency && paidCurrency !== expectedCurrency) {
          result = "CURRENCY_MISMATCH";
          note = `Received ${paidCurrency}, expected ${expectedCurrency}.`;
        } else if (amount < expectedAmount) {
          result = "UNDERPAID";
          note = `Received ${amount} of ${expectedAmount} (${expectedCurrency}).`;
        } else if (amount > expectedAmount) {
          result = "OVERPAID";
          note = `Received ${amount}, expected ${expectedAmount} (${expectedCurrency}); refund the difference.`;
        } else {
          result = "OK";
        }
      }

      await q.query(
        `INSERT INTO payments (provider,txn_id,order_code,amount,content,result,raw_json,received_at) VALUES ($1,$2,$3,$4,$5,$6,$7,${ts(8)})`,
        [provider, txnId, o?.code ?? null, amount, String(txn.content || "").slice(0, 300), result, JSON.stringify(txn).slice(0, 4000), now()]
      );

      let checkinToken = o?.checkin_token || null;
      // Fixed-price Stripe orders require exact amount (OVERPAID -> REVIEW); VietQR bank transfers may auto-confirm OVERPAID with refund note.
      const autoPaid = result === "OK" || (result === "OVERPAID" && provider !== "stripe");
      if (mutateOrder && o) {
        const mergedNote = note || o.note || null;
        if (autoPaid) {
          if (o.kind === "registration" && !checkinToken) checkinToken = crypto.randomBytes(12).toString("hex");
          await q.query(`UPDATE orders SET status='PAID', paid_at=${ts(1)}, note=$2, checkin_token=$3, paid_method=$5 WHERE code=$4`, [now(), mergedNote, checkinToken, o.code, provider === "pay2s" ? "pay2s" : null]);
        } else if (result === "LATE" || result === "DUPLICATE_PAYMENT" || result === "REVIEW_PENDING") {
          await q.query("UPDATE orders SET note=$1 WHERE code=$2", [mergedNote, o.code]);
        } else {
          await q.query("UPDATE orders SET status='REVIEW', note=$1 WHERE code=$2", [mergedNote, o.code]);
        }
      }
      return { result, order: o, checkinToken, autoPaid };
    });

    if (outcome.duplicate) return { ok: true, duplicate: true };
    if (outcome.order && outcome.autoPaid) {
      const qrLine = outcome.checkinToken
        ? `\nYour personal check-in code: ILEAD27:${outcome.order.code}:${outcome.checkinToken}`
        : "";
      try {
        await mailer.send({
          to: outcome.order.email,
          subject: `Payment confirmed for ${outcome.order.code}`,
          text: `Hi ${outcome.order.name},\n\nWe received your payment for ${outcome.order.code}. Your registration is confirmed automatically — no receipt upload needed.${qrLine}\nView your account: ${siteUrl}/#orders\n`
        });
      } catch (mailErr) {
        console.error("[mail_error]", mailErr?.message || mailErr);
      }
    }
    return { ok: true, result: outcome.result };
  }

  /* ---------- passwordless sign-in ---------- */
  const attempts = new Map();
  async function requestLogin(emailRaw) {
    const email = normEmail(emailRaw);
    if (!EMAIL_RE.test(email)) throw bad("A valid e-mail is required.");
    const t = now(), recent = (attempts.get(email) || []).filter((x) => t - x < 10 * 60 * 1000);
    if (recent.length >= 5) throw new HttpError(429, "Too many requests. Try again in a few minutes.", "rate_limited");
    attempts.set(email, [...recent, t]);
    if (attempts.size > 5000) {
      for (const [k, v] of attempts) if (!v.some((x) => t - x < 10 * 60 * 1000)) attempts.delete(k);
    }
    const token = crypto.randomBytes(32).toString("hex");
    await db.query(`INSERT INTO magic_links (token_hash,email,expires_at) VALUES ($1,$2,${ts(3)})`, [sha(token), email, t + 15 * 60000]);
    const link = `${siteUrl}/#verify=${token}`;
    await mailer.send({ to: email, subject: "Your ILEAD 2027 sign-in link", text: `Sign in (valid 15 minutes, one use): ${link}\nIf you did not ask for this, ignore this e-mail.\n` });
    return { link };
  }
  async function verifyLogin(token) {
    const raw = String(token || "");
    if (!/^[0-9a-f]{64}$/i.test(raw)) throw new HttpError(400, "This sign-in link is invalid or has expired.", "bad_link");
    const t = now();
    const session = crypto.randomBytes(32).toString("hex");
    // Consume magic link AND create session atomically in a single transaction.
    const row = await tx(async (q) => {
      // One conditional UPDATE consumes the link: two parallel verifications of the same link cannot both succeed.
      const r = await one(q, `UPDATE magic_links SET used=true WHERE token_hash=$1 AND NOT used AND expires_at >= ${ts(2)} RETURNING email`, [sha(raw), t]);
      if (!r) return null;
      await q.query(`INSERT INTO users (email,created_at) VALUES ($1,${ts(2)}) ON CONFLICT (email) DO NOTHING`, [r.email, t]);
      await q.query(`INSERT INTO sessions (token_hash,email,expires_at) VALUES ($1,$2,${ts(3)})`, [sha(session), r.email, t + 30 * 86400000]);
      return r;
    });
    if (!row) throw new HttpError(400, "This sign-in link is invalid or has expired.", "bad_link");
    return { session, email: row.email };
  }
  async function userFromSession(session) {
    if (!session || !/^[0-9a-f]{64}$/i.test(session)) return null;
    const r = await one(db, `SELECT email FROM sessions WHERE token_hash=$1 AND expires_at > ${ts(2)}`, [sha(session), now()]);
    return r?.email ?? null;
  }
  async function revokeSession(session) {
    if (!session || !/^[0-9a-f]{64}$/i.test(session)) return false;
    const r = await db.query("DELETE FROM sessions WHERE token_hash=$1", [sha(session)]);
    return r.rowCount > 0;
  }
  async function me(email) {
    await expireStale();
    const orders = (await db.query(`${SELECT_ORDER} WHERE email=$1 ORDER BY created_at DESC`, [email])).rows
      .map((o) => publicOrder(o, { includeCheckIn: true, admin: true }));
    // Prioritize PAID registrations so an attacker's unpaid PENDING/EXPIRED order never shadows a paid registration.
    const reg = await one(db,
      `SELECT r.order_code, r.data_json FROM registrations r
       JOIN orders o ON o.code=r.order_code
       WHERE r.email=$1 AND o.status <> 'EXPIRED'
       ORDER BY CASE WHEN o.package_id='night' THEN 1 ELSE 0 END, CASE o.status WHEN 'PAID' THEN 0 WHEN 'REVIEW' THEN 1 ELSE 2 END, r.created_at DESC
       LIMIT 1`,
      [email]
    );
    const paidReg = orders.find((o) => o.kind === "registration" && o.status === "PAID" && o.checkIn);
    return {
      email,
      orders,
      registration: reg ? { orderCode: reg.order_code, data: JSON.parse(reg.data_json) } : null,
      checkIn: paidReg ? paidReg.checkIn : null
    };
  }

  /* ---------- manual confirmation (bank transfer, domestic and IDG) ---------- */
  const PROOF = "EXISTS (SELECT 1 FROM order_files f WHERE f.order_code = orders.code AND f.kind='payment_proof')";
  const ADMIN_STAGES = {
    in_review: `status='PENDING' AND NOT ${PROOF} AND reviewed_at IS NULL`,
    awaiting_payment: `status='PENDING' AND NOT ${PROOF} AND reviewed_at IS NOT NULL`,
    proof_submitted: `status='PENDING' AND ${PROOF}`,
    paid: "status='PAID'",
    expired: "status='EXPIRED'",
    /* PENDING, approved and past its due moment. The due moment depends on the round (VN) or the approval time (IDG), so SQL only
       pre-selects approved unpaid orders and STAGE_FILTER finishes the job. */
    overdue: "status='PENDING' AND reviewed_at IS NOT NULL",
    /* Pending cancellation requests, any stage, oldest request first (see ADMIN_ORDER). */
    cancel_requested: "cancel_requested_at IS NOT NULL AND cancel_request_decision IS NULL",
    awaiting_confirmation: "status='PENDING'" // legacy filter: every unpaid bank order
  };
  const STAGE_FILTER = { overdue: (o) => opsFields(o).overdue };
  const ADMIN_ORDER = { cancel_requested: "cancel_requested_at ASC, created_at ASC" };
  const stageRows = (rows, stage) => (STAGE_FILTER[stage] ? rows.filter(STAGE_FILTER[stage]) : rows);
  async function listAdminOrders(stage = "proof_submitted") {
    await expireStale();
    if (!Object.hasOwn(ADMIN_STAGES, stage)) throw bad("Unknown stage filter.");
    const rows = stageRows((await db.query(`${SELECT_ORDER} WHERE ${ADMIN_STAGES[stage]} AND payment_method='bank' ORDER BY ${ADMIN_ORDER[stage] || "created_at ASC"}`)).rows, stage);
    const counts = await adjustments.adjustmentCounts(rows.map((o) => o.code));
    return Promise.all(rows.map(async (o) => {
      const reg = o.kind === "registration" ? await one(db, "SELECT data_json FROM registrations WHERE order_code=$1", [o.code]) : null;
      const data = reg ? JSON.parse(reg.data_json) : {};
      return {
        code: o.code, status: stageOf(o), stage: stageOf(o), proofSubmitted: Boolean(o.has_proof), name: o.name, email: o.email, nation: data.nation || "",
        packageId: o.package_id || null, amount: o.amount, currency: "VND", amountMinor: o.amount,
        transferContent: o.transfer_content || o.code, createdAt: o.created_at, expiresAt: o.expires_at, paidAt: o.paid_at,
        reviewedAt: isoOrNull(o.reviewed_at), reviewedBy: o.reviewed_by || null,
        cancelledAt: o.cancelled_at || null,
        ...(o.package_id === "idg" ? { earlyBird: JSON.parse(o.items_json).some((l) => l.earlyBird === true) } : {}),
        adjustments: counts.get(o.code) || { total: 0, active: 0, cancellations: 0 }, confirmedBy: o.confirmed_by || null, note: o.note,
        ...opsFields(o)
      };
    }));
  }

  /* body: { by (80), reference (120), note (500), override }. Unknown fields are refused. A plain string is read as "by" (older callers). */
  const CONFIRM_FIELDS = ["by", "reference", "note", "override"];
  const optText = (v, name, max) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "string" || v.trim().length > max) throw bad(`"${name}" must be text of at most ${max} characters.`);
    return v.trim() || null;
  };
  async function confirmManual(code, body) {
    const b = typeof body === "string" ? { by: body } : (body ?? {});
    if (typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!CONFIRM_FIELDS.includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const confirmedBy = optText(b.by, "by", 80), reference = optText(b.reference, "reference", 120), payNote = optText(b.note, "note", 500);
    if (b.override !== undefined && typeof b.override !== "boolean") throw bad("\"override\" must be true or false.");
    await expireStale();
    const result = await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [String(code || "").toUpperCase()]);
      if (!o || o.payment_method !== "bank") throw new HttpError(404, "Registration not found.", "not_found");
      if (o.status === "PAID") throw new HttpError(409, "This registration is already paid.", "already_paid");
      if (o.status !== "PENDING") throw new HttpError(409, "This registration is no longer pending (expired or under review).", "not_pending");
      if (o.kind === "registration" && o.reviewed_at == null && b.override !== true) {
        throw new HttpError(409, "This registration was never approved. Approve it first, or send override: true.", "not_approved");
      }
      const token = o.kind === "registration" ? crypto.randomBytes(16).toString("hex") : null;
      await q.query(`UPDATE orders SET status='PAID', paid_at=${ts(1)}, checkin_token=$2, note=$3, confirmed_by=$5, paid_method='manual', paid_reference=$6, paid_note=$7 WHERE code=$4`,
        [now(), token, "Confirmed manually by an administrator.", o.code, confirmedBy, reference, payNote]);
      return { o, token };
    });
    const { o, token } = result;
    const qrLine = token ? `\nYour personal check-in code: ILEAD27:${o.code}:${token}` : "";
    try {
      await mailer.send({
        to: o.email,
        subject: `Payment confirmed for ${o.code}`,
        text: `Hi ${o.name},\n\nWe received your payment for ${o.code}. Your registration is confirmed.${qrLine}\nView your account: ${siteUrl}/#orders\n`
      });
    } catch (mailErr) {
      console.error("[mail_error]", mailErr?.message || mailErr);
    }
    return publicOrder(await one(db, `${SELECT_ORDER} WHERE code=$1`, [o.code]), { admin: true, ops: true });
  }

  /* Payment mail is a separate, confirmed admin action for approved registrations. */
  async function sendPaymentMail(code, by) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    return tx(async (q) => {
    const o = await one(q, "SELECT code, kind, status, reviewed_at, cancelled_at, name, email, amount, package_id, transfer_content FROM orders WHERE code=$1 FOR UPDATE", [c]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    if (o.kind !== "registration" || o.status !== "PENDING" || o.cancelled_at != null) throw new HttpError(409, "This registration cannot receive a payment e-mail.", "mail_not_applicable");
    if (o.reviewed_at == null) throw new HttpError(409, "This registration must be approved before a payment link can be sent.", "not_approved");
    /* The QR is built here from our own bank account, the amount and the registration's transfer content. No network call, no gateway. */
    if (!mailTemplates) throw new HttpError(409, "The mail templates are not set up.", "mail_off");
    const cfg = vietqrConfig(env, SITE.bank);
    if (!cfg.bin || !cfg.accountNo) throw new HttpError(409, "Set BANK_ACCOUNT_NO (and BANK_ID if the bank is not the one in the site config) to e-mail a payment QR.", "bank_unconfigured");
    const memo = qrMemo(o.transfer_content || o.code, Number(SITE.transfer?.qrMaxLength) || 50, o.code);
    const qrData = vietQrPayload({ bankId: cfg.bankId, accountNo: cfg.accountNo, amount: o.amount, memo });
    if (!qrData) throw new HttpError(409, "The bank account or the amount cannot be used for a QR.", "bank_unconfigured");
    const bank = cfg.bankId, account = cfg.accountNo;
    const tpl = await mailTemplates.get("payment_request");
    const mail = renderMail(tpl, { name: o.name, code: o.code, amount: formatVnd(o.amount), memo, bank, account }, { qr: qrData ? qrGif(qrData) : null, siteUrl });
    await mailer.send({ to: o.email, subject: mail.subject, text: mail.text, html: mail.html, images: mail.images });
    const sentAt = now();
    await q.query(`UPDATE orders SET payment_mail_at=${ts(1)} WHERE code=$2`, [sentAt, o.code]);
    await q.query(`INSERT INTO order_edits (order_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'payment_mail',$4)`, [o.code, sentAt, String(by || "admin").slice(0, 80), JSON.stringify({ sent: true })]);
    return { sent: true, to: o.email, memo, sentAt: new Date(sentAt).toISOString() };
    });
  }
  const reviewerName = (by) => {
    if (by !== undefined && by !== null && (typeof by !== "string" || by.trim().length > 80)) throw bad("\"by\" must be text of at most 80 characters.");
    return by ? by.trim() || null : null;
  };
  async function approveOrder(code, by) {
    const reviewedBy = reviewerName(by);
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.kind !== "registration") throw new HttpError(409, "Only a registration can be reviewed.", "not_registration");
      if (o.status === "PAID") throw new HttpError(409, "This registration is already paid.", "already_paid");
      if (o.status !== "PENDING") throw new HttpError(409, "This registration is no longer pending (expired or under review).", "not_pending");
      if (o.reviewed_at != null) throw new HttpError(409, "This registration is already approved.", "already_reviewed");
      await q.query(`UPDATE orders SET reviewed_at=${ts(1)}, reviewed_by=$3 WHERE code=$2`, [now(), o.code, reviewedBy]);
    });
    return publicOrder(await one(db, `${SELECT_ORDER} WHERE code=$1`, [c]), { admin: true, ops: true });
  }
  /* Undo a mistaken approval while nothing depends on it: still PENDING and no payment proof yet. */
  async function unapproveOrder(code) {
    await expireStale();
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.kind !== "registration") throw new HttpError(409, "Only a registration can be reviewed.", "not_registration");
      if (o.status !== "PENDING") throw new HttpError(409, "Only a pending registration can be taken back to review.", "not_pending");
      if (o.has_proof) throw new HttpError(409, "A payment proof is already uploaded.", "has_proof");
      if (o.reviewed_at == null) throw new HttpError(409, "This registration is not approved.", "not_reviewed");
      await q.query("UPDATE orders SET reviewed_at=NULL, reviewed_by=NULL WHERE code=$1", [o.code]);
    });
    return publicOrder(await one(db, `${SELECT_ORDER} WHERE code=$1`, [c]), { admin: true, ops: true });
  }

  /* ---------- admin edit of a registration ----------
     The OC may correct any answer and move the order to another package at every stage (pending or paid). Rules:
     - the package must have the same delegate type and may not be, or become, a group package (those carry members and a x3 price);
     - while the order is pending its amount, items and transfer content follow the new package; once it is paid
       the amount follows the new package too and the difference lands in the adjustments backlog (package_topup / package_refund)
       for the OC to settle by hand - the system never moves money;
     - every change is logged in order_edits (sensitive answers are logged by key name only). */
  const EDIT_BLOCKED = new Set(["package", "half", "group_code", "group_members", "form", "consent", "consent_at", "members"]);
  const SENSITIVE_KEYS = new Set(["id_number", "date_of_birth", "medical", "emergency_contact"]);
  const LEAD_EDITABLE = new Set([...REG_FIELDS].filter((k) => !EDIT_BLOCKED.has(k)));
  const MEMBER_EDITABLE = new Set([...MEMBER_FIELDS]);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  async function idTaken(q, key, code) {
    if (!key) return false;
    const live = "o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW') AND o.code <> $2";
    return Boolean(await one(q, `SELECT 1 FROM registrations r JOIN orders o ON o.code=r.order_code WHERE ${live}
         AND lower(regexp_replace(COALESCE((r.data_json::jsonb)->>'id_number',''), '[\\s.-]', '', 'g')) = $1 LIMIT 1`, [key, code])
      || await one(q, `SELECT 1 FROM order_members om JOIN orders o ON o.code=om.order_code WHERE ${live} AND om.id_key=$1 LIMIT 1`, [key, code]));
  }

  /* What the edit window offers: packages the order may move to (same delegate type, no group package) and the half choices. */
  async function adminEditChoices(codeRaw) {
    const o = await one(db, `SELECT ${ORDER_COLS}, idg_early_slot FROM orders WHERE code=$1`, [String(codeRaw || "").toUpperCase()]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    const cur = packageById(o.package_id);
    const type = cur?.delegateType || "vn";
    const fixed = !cur || cur.groupSize === GROUP_SIZE;
    const packages = fixed || type === "idg" ? [] : SITE.packages.filter((p) => (p.delegateType || "vn") === type && p.groupSize !== GROUP_SIZE)
      .map((p) => ({ id: p.id, name: p.name, price: toMajor(priceMinorOf(p), p), currency: pkgCurrency(p), halfChoice: Boolean(p.halfChoice), standalone: Boolean(p.standalone) }));
    /* IDG Early Bird on this order: only for a live (pending or paid, not cancelled) international order, never in the Vietnam payload. */
    let earlyBird;
    const eb = earlyBirdCfg();
    if (isIdgPkg(cur) && eb) {
      const active = o.idg_early_slot != null;
      const remaining = await earlyBirdLeft(db);
      const live = ["PENDING", "PAID"].includes(o.status) && o.cancelled_at == null && o.kind === "registration";
      earlyBird = { eligible: live && (active || remaining > 0), active, remaining, amount: toMajor(eb.feeVnd, cur), baseAmount: toMajor(priceMinorOf(cur), cur) };
    }
    return { packages, halves: SITE.halves.map((h) => ({ id: h.id, name: h.name })), packageLocked: fixed, ...(cur?.groupSize === GROUP_SIZE ? { lockReason: "group" } : {}), ...(earlyBird ? { earlyBird } : {}), editableFields: [...LEAD_EDITABLE], memberFields: [...MEMBER_EDITABLE] };
  }

  async function adminEditOrder(codeRaw, body, by) {
    const code = String(codeRaw || "").toUpperCase();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["fields", "members", "package", "half", "earlyBird", "note"].includes(k)) throw bad(`Unknown field "${String(k).slice(0, 40)}".`);
    const actor = String(by || "admin").slice(0, 80);
    const note = body.note == null ? null : (String(body.note).trim().slice(0, 500) || null);
    await expireStale();
    const warnings = [];
    let adjustmentId = null, finalData = null;
    await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [code]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.kind !== "registration") throw new HttpError(409, "Only a registration can be edited.", "not_registration");
      if (!["PENDING", "PAID"].includes(o.status) || (await one(q, "SELECT cancelled_at FROM orders WHERE code=$1", [code])).cancelled_at) {
        throw new HttpError(409, "This registration is expired or cancelled and can no longer be edited.", "not_editable");
      }
      const regRow = await one(q, "SELECT data_json FROM registrations WHERE order_code=$1 FOR UPDATE", [code]);
      const before = regRow?.data_json ? JSON.parse(regRow.data_json) : {};
      const data = structuredClone(before);
      const fieldLog = {};
      const patch = (target, src, allowed, prefix) => {
        if (src == null) return;
        if (typeof src !== "object" || Array.isArray(src)) throw bad("Send the answers as an object.");
        for (const [k, v] of Object.entries(src)) {
          if (!allowed.has(k)) throw bad(`"${String(k).slice(0, 40)}" cannot be edited here.`);
          if (v !== null && !["string", "number", "boolean"].includes(typeof v)) throw bad(`"${k}" has an unsupported value.`);
          let nv = typeof v === "string" ? v.trim().slice(0, 2000) : v;
          if (typeof nv === "number") nv = String(nv);
          if ((k === "full_name" || k === "email") && !nv) throw bad(`"${k}" cannot be empty.`);
          if (k === "email") { nv = nv.toLowerCase(); if (!EMAIL_RE.test(nv)) throw bad("Enter a valid e-mail address."); }
          const was = target[k];
          if (String(was ?? "") === String(nv ?? "")) continue;
          fieldLog[prefix + k] = SENSITIVE_KEYS.has(k) ? "changed" : { from: String(was ?? "").slice(0, 200), to: String(nv ?? "").slice(0, 200) };
          if (nv === null || nv === "") delete target[k]; else target[k] = nv;
        }
      };
      patch(data, body.fields, LEAD_EDITABLE, "");
      const memberIds = [];
      if (body.members != null) {
        if (!Array.isArray(body.members) || !Array.isArray(data.members)) throw bad("This registration has no group members to edit.");
        if (body.members.length > data.members.length) throw bad("Too many members.");
        body.members.forEach((m, i) => { if (m) { patch(data.members[i], m, MEMBER_EDITABLE, `members.${i + 1}.`); memberIds.push(i); } });
      }

      /* Package and half. */
      const cur = packageById(o.package_id);
      const wantPkg = body.package !== undefined && body.package !== o.package_id;
      const wantPrice = wantPkg || body.half !== undefined;
      let target = cur, amount = Number(o.amount), lines = JSON.parse(o.items_json), priced = false;
      let earlyChange = null;
      if (wantPrice) {
        if (!cur || cur.groupSize === GROUP_SIZE || (cur.delegateType || "vn") === "idg") throw new HttpError(409, "The price of a group or international registration cannot be changed here.", "package_change_not_supported");
        target = wantPkg ? packageById(body.package) : cur;
        if (!target) throw bad("Choose a valid package.");
        if ((target.delegateType || "vn") !== (cur.delegateType || "vn") || target.groupSize === GROUP_SIZE) throw new HttpError(409, "This package cannot be chosen for this registration.", "package_change_not_supported");
        if (target.standalone) for (const k of ["tshirt_size", "half", "group_code", "group_members"]) delete data[k];
        if (target.halfChoice) {
          const half = body.half !== undefined ? body.half : data.half;
          if (!SITE.halves.some((h) => h.id === half)) throw new HttpError(400, "Choose the first half or the second half.", "half_required");
          data.half = half;
        } else delete data.half;
        amount = priceMinorOf(target);
        const line = { id: target.id, name: target.name, price: toMajor(amount, target), currency: pkgCurrency(target), qty: 1 };
        if (data.half) line.half = data.half;
        lines = [line];
        priced = target.id !== cur.id || amount !== Number(o.amount) || (data.half || null) !== (before.half || null);
      }

      /* IDG Early Bird on an existing order: apply (claims a slot under the same advisory lock as order creation) or remove (frees the slot).
         The order is repriced; a paid order gets a package_refund / package_topup adjustment below. */
      if (body.earlyBird !== undefined) {
        if (typeof body.earlyBird !== "boolean") throw bad("\"earlyBird\" must be true or false.");
        if (wantPrice) throw bad("Change the Early Bird price on its own, without a package change.");
        if (!isIdgPkg(cur)) throw new HttpError(409, "The Early Bird price applies to international registrations only.", "early_bird_not_supported");
        const eb = earlyBirdCfg();
        if (!eb) throw new HttpError(409, "The Early Bird price is not configured.", "early_bird_unavailable");
        const held = (await one(q, "SELECT idg_early_slot FROM orders WHERE code=$1", [code])).idg_early_slot;
        const base = priceMinorOf(cur), qty = Math.max(Number(lines[0]?.qty) || 1, 1);
        const line = { ...lines[0] };
        if (body.earlyBird) {
          if (held != null) throw new HttpError(409, "This registration already has the Early Bird price.", "already_early_bird");
          const slot = await claimEarlySlot(q);
          if (!slot) throw new HttpError(409, "No Early Bird slot is left.", "early_bird_full");
          await q.query("UPDATE orders SET idg_early_slot=$2 WHERE code=$1", [code, slot]);
          amount = eb.feeVnd * qty;
          line.price = toMajor(eb.feeVnd, cur); line.earlyBird = true; line.basePrice = toMajor(base, cur);
          earlyChange = { applied: true, slot };
        } else {
          if (held == null) throw new HttpError(409, "This registration does not have the Early Bird price.", "not_early_bird");
          await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:idg-early-bird"]);
          await q.query("UPDATE orders SET idg_early_slot=NULL WHERE code=$1", [code]);
          amount = base * qty;
          line.price = toMajor(base, cur); delete line.earlyBird; delete line.basePrice;
          earlyChange = { applied: false, slot: held };
        }
        lines = [line, ...lines.slice(1)];
        priced = true;
      }

      /* The ID number must stay unique among live registrations (and members of group orders). */
      const idChanged = normId(data.id_number) !== normId(before.id_number);
      if (!target?.standalone && normId(data.id_number) && (idChanged || (priced && cur?.standalone))) {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ilead:reg-id:${normId(data.id_number)}`]);
        if (await idTaken(q, normId(data.id_number), code)) throw new HttpError(409, "A registration with this ID number already exists.", "duplicate_id_number", { id_number: "A registration with this ID number already exists." });
      }
      for (const i of memberIds) {
        const m = data.members[i], was = before.members[i] || {};
        if (normId(m.id_number) !== normId(was.id_number) && await idTaken(q, normId(m.id_number), code)) {
          throw new HttpError(409, `Member ${i + 1}: a registration with this ID number already exists.`, "duplicate_id_number");
        }
      }

      const touched = Object.keys(fieldLog).length > 0 || priced;
      if (!touched) throw bad("Nothing to change.");
      const idg = (cur?.delegateType || "vn") === "idg";
      if (idg && (fieldLog.first_name || fieldLog.surname)) data.full_name = `${data.first_name || ""} ${data.surname || ""}`.trim();
      const name = String(data.full_name || o.name).trim();
      await q.query("UPDATE registrations SET data_json=$2, email=$3 WHERE order_code=$1", [code, JSON.stringify(data), data.email || o.email]);
      await q.query("UPDATE orders SET name=$2, email=$3, phone=$4 WHERE code=$1", [code, name, data.email || o.email, String(data.phone || "").slice(0, 30)]);
      for (const i of memberIds) await q.query("UPDATE order_members SET email=$3, id_key=$4 WHERE order_code=$1 AND position=$2", [code, i + 2, data.members[i].email, normId(data.members[i].id_number)]);

      const edits = [];
      if (Object.keys(fieldLog).length) edits.push(["fields", fieldLog]);
      if (priced) {
        const diff = amount - Number(o.amount);
        let tcSql = "";
        const params = [code, target.id, data.half || null, amount, JSON.stringify(lines)];
        if (o.status === "PENDING") {
          const taken = new Set();
          for (const r of (await q.query("SELECT match_keys FROM orders WHERE status='PENDING' AND match_keys IS NOT NULL AND code <> $1", [code])).rows) for (const k of JSON.parse(r.match_keys)) taken.add(k);
          let tc = buildTransferContent({ pkg: target, earlyTag: earlyChange?.applied ? earlyBirdCfg().transferLabel : null, name, lc: data.entity, fn: data.function || data.role, nation: data.nation });
          if (tc.keys.some((k) => taken.has(k))) tc = { content: `${tc.content} ${code}`, keys: tc.keys.map((k) => k + code) };
          params.push(tc.content, JSON.stringify(tc.keys));
          tcSql = ", transfer_content=$6, match_keys=$7";
          if (diff !== 0 && o.reviewed_at != null) warnings.push("approved_amount_changed");
        }
        await q.query(`UPDATE orders SET package_id=$2, half_choice=$3, amount=$4, provider_amount=$4, items_json=$5${tcSql} WHERE code=$1`, params);
        if (diff !== 0 && o.status === "PAID") {
          adjustmentId = "adj_" + crypto.randomBytes(16).toString("hex");
          const vnd = toMajor(Math.abs(diff), target);
          const kind = diff > 0 ? "package_topup" : "package_refund";
          await q.query(
            `INSERT INTO order_adjustments (id, order_code, kind, amount, suggested_amount, reason, created_at, created_by, updated_at, updated_by)
             VALUES ($1,$2,$3,$4,$4,$5,${ts(6)},$7,${ts(6)},$7)`,
            [adjustmentId, code, kind, vnd, earlyChange
              ? `Early Bird price ${earlyChange.applied ? "applied" : "removed"} (${cur.id}): ${diff > 0 ? "delegate pays" : "refund"} ${vnd} VND`
              : `Package change ${cur.id} -> ${target.id}: ${diff > 0 ? "delegate pays" : "refund"} ${vnd} VND`, now(), actor]
          );
          warnings.push(diff > 0 ? "topup_needed" : "refund_needed");
        } else if (o.status === "PENDING" && (wantPkg || earlyChange)) {
          adjustmentId = "adj_" + crypto.randomBytes(16).toString("hex");
          const details = { package: { from: cur.id, to: target.id }, amount: { from: toMajor(Number(o.amount), cur), to: toMajor(amount, target) }, difference: toMajor(diff, target), note, ...(earlyChange ? { earlyBird: { applied: earlyChange.applied } } : {}) };
          await q.query(
            `INSERT INTO order_adjustments (id, order_code, kind, amount, suggested_amount, reason, status, change_details, created_at, created_by, updated_at, updated_by)
             VALUES ($1,$2,'package_change',$3,$3,$4,'waived',$5,${ts(6)},$7,${ts(6)},$7)`,
            [adjustmentId, code, toMajor(Math.abs(diff), target), earlyChange ? `Early Bird ${earlyChange.applied ? "applied" : "removed"} (${cur.id})` : `Package change ${cur.id} -> ${target.id}`, JSON.stringify(details), now(), actor]
          );
          if (diff !== 0) warnings.push("amount_changed");
        } else if (diff !== 0 && o.status === "PENDING") warnings.push("amount_changed");
        edits.push(["package", { package: { from: cur.id, to: target.id }, amount: { from: Number(o.amount), to: amount }, half: { from: before.half || null, to: data.half || null }, adjustment: adjustmentId, ...(earlyChange ? { earlyBird: earlyChange } : {}) }]);
      }
      for (const [kind, changes] of edits) {
        await q.query(`INSERT INTO order_edits (order_code, at, by_user, kind, changes, note) VALUES ($1,${ts(2)},$3,$4,$5,$6)`, [code, now(), actor, kind, JSON.stringify(changes), note]);
      }
      finalData = data;
    });
    return { order: publicOrder(await one(db, `${SELECT_ORDER} WHERE code=$1`, [code]), { admin: true, ops: true }), registration: finalData, warnings, adjustmentId };
  }

  /* ---------- cancellation request (the delegate asks, the OC decides) ----------
     Nothing here cancels an order or touches money: an approval is only recorded. The OC then records the cancellation case through
     the adjustments endpoint, which is what sets orders.cancelled_at, the fee and any refund. */
  async function requestCancel(code, pollToken, body, audience) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (k !== "reason") throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 500) throw bad("\"reason\" must be text of 1 to 500 characters.");
    const o0 = await orderByPollToken(code, pollToken);
    const pkg = orderPkg(o0);
    if (audience && pkg && pkgAudience(pkg) !== audience) throw new HttpError(403, "region_mismatch", "region_mismatch");
    const requestedAt = now();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [o0.code]);
      if (o.kind !== "registration") throw new HttpError(409, "Only a registration can be cancelled.", "not_registration");
      if (o.cancelled_at != null) throw new HttpError(409, "This registration is already cancelled.", "already_cancelled");
      if (o.cancel_requested_at != null && !o.cancel_request_decision) throw new HttpError(409, "A cancellation request is already waiting for the OC.", "already_requested");
      /* A declined request may be sent again: the new one replaces the old decision. */
      await q.query(
        `UPDATE orders SET cancel_requested_at=${ts(1)}, cancel_request_reason=$3, cancel_request_decided_at=NULL, cancel_request_decision=NULL,
           cancel_request_decided_by=NULL, cancel_request_note=NULL WHERE code=$2`,
        [requestedAt, o.code, reason]
      );
    });
    try { mailer.notifyOc?.("cancel_requested", { code: o0.code }); } catch (e) { console.error("[notify_error]", e?.message || "failed"); }
    return { cancelRequestedAt: new Date(requestedAt).toISOString() };
  }

  const DECISIONS = ["approved", "declined"];
  async function decideCancel(code, body, actor) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["decision", "by", "note"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    if (!DECISIONS.includes(body.decision)) throw bad("\"decision\" must be approved or declined.");
    const by = optText(body.by, "by", 80) || actor || null, note = optText(body.note, "note", 500);
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_ORDER} WHERE code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.cancel_requested_at == null) throw new HttpError(409, "There is no cancellation request for this registration.", "no_request");
      if (o.cancel_request_decision) throw new HttpError(409, "This request was already decided.", "already_decided");
      await q.query(
        `UPDATE orders SET cancel_request_decision=$3, cancel_request_decided_at=${ts(1)}, cancel_request_decided_by=$4, cancel_request_note=$5 WHERE code=$2`,
        [now(), o.code, body.decision, by, note]
      );
    });
    return publicOrder(await one(db, `${SELECT_ORDER} WHERE code=$1`, [c]), { admin: true, ops: true });
  }

  /* Badge numbers for the admin page: counts only, no names or codes. Same population as the stage lists (bank orders). */
  async function adminCounts() {
    await expireStale();
    const rows = (await db.query(`${SELECT_ORDER} WHERE payment_method='bank'`)).rows;
    const out = { inReview: 0, awaitingPayment: 0, proofSubmitted: 0, overdue: 0, cancelRequested: 0 };
    for (const o of rows) {
      const st = stageOf(o);
      if (st === "in_review") out.inReview += 1;
      if (st === "awaiting_payment") out.awaitingPayment += 1;
      if (st === "proof_submitted") out.proofSubmitted += 1;
      if (o.status === "PENDING" && o.reviewed_at != null && opsFields(o).overdue) out.overdue += 1;
      if (o.cancel_requested_at != null && !o.cancel_request_decision) out.cancelRequested += 1;
    }
    return out;
  }

  /* Counts and VND sums for the OC finance view. No names, e-mails or order codes. */
  async function financeSummary() {
    await expireStale();
    const rows = (await db.query(`${SELECT_ORDER}`)).rows;
    const byStage = {}, paid = { pay2s: 0, manual: 0, unknown: 0 };
    let overdue = 0, latePaid = 0, cancelled = 0;
    const cancelRequests = { pending: 0, approved: 0, declined: 0 };
    for (const o of rows) {
      if (o.cancel_requested_at != null) cancelRequests[cancelStatusOf(o)] += 1;
      const st = stageOf(o);
      byStage[st] = (byStage[st] || 0) + 1;
      if (o.status === "PAID") paid[o.paid_method || "unknown"] += 1;
      const f = opsFields(o);
      if (f.overdue) overdue += 1;
      if (f.latePaid) latePaid += 1;
      if (o.cancelled_at != null) cancelled += 1;
    }
    const adj = (await db.query("SELECT kind, status, count(*)::int AS n, coalesce(sum(amount), 0)::text AS vnd FROM order_adjustments GROUP BY kind, status")).rows;
    const byKind = {};
    let collectedVnd = 0, refundedVnd = 0;
    for (const r of adj) {
      (byKind[r.kind] ||= {})[r.status] = r.n;
      if (r.kind === "late_fine" && r.status === "collected") collectedVnd += Number(r.vnd);
      if (r.status === "refunded") refundedVnd += Number(r.vnd);
    }
    return {
      orders: { total: rows.length, byStage, paid: { pay2s: paid.pay2s, manual: paid.manual, unknown: paid.unknown }, overdue, latePaid, cancelled, cancelRequests },
      adjustments: { byKind, lateFinesCollectedVnd: collectedVnd, refundedVnd }
    };
  }

  /* Dashboard numbers for the OC: registrations only, counts by stage, audience and package, a daily series and the funnel.
     No names, e-mails or order codes. VND sums only when money is true (roles that may see payments). */
  async function dashboard({ money = false, days = 45 } = {}) {
    await expireStale();
    const rows = (await db.query(`${SELECT_ORDER} WHERE kind='registration'`)).rows;
    const byStage = {}, byAudience = { vn: { total: 0, paid: 0 }, intl: { total: 0, paid: 0 } }, byPackage = {}, series = {};
    let approved = 0, paid = 0, cancelled = 0, paidVnd = 0, cancelPending = 0;
    const dayKey = (ms) => new Date(Number(ms) + 7 * 3600e3).toISOString().slice(0, 10); // Vietnam time
    for (const o of rows) {
      const st = stageOf(o);
      byStage[st] = (byStage[st] || 0) + 1;
      const pkg = orderPkg(o), aud = pkg ? pkgAudience(pkg) : "vn", id = o.package_id || "unknown";
      byAudience[aud].total += 1;
      const p = (byPackage[id] ||= { id, name: pkg?.name || pkg?.label || id, audience: aud, total: 0, paid: 0 });
      p.total += 1;
      if (o.reviewed_at != null) approved += 1;
      if (o.cancelled_at != null) cancelled += 1;
      if (o.cancel_requested_at != null && !o.cancel_request_decision) cancelPending += 1;
      const d = dayKey(o.created_at);
      (series[d] ||= { day: d, registered: 0, paid: 0 }).registered += 1;
      if (o.status === "PAID") {
        paid += 1; byAudience[aud].paid += 1; p.paid += 1;
        paidVnd += Number(o.amount) || 0;
        if (o.paid_at != null) (series[dayKey(o.paid_at)] ||= { day: dayKey(o.paid_at), registered: 0, paid: 0 }).paid += 1;
      }
    }
    const from = dayKey(now() - days * 86400e3);
    const out = {
      totals: { registrations: rows.length, approved, paid, cancelled, cancelRequestsPending: cancelPending },
      funnel: [
        { key: "submitted", label: "Submitted", n: rows.length },
        { key: "approved", label: "Approved by OC", n: approved },
        { key: "paid", label: "Paid", n: paid }
      ],
      byStage, byAudience, byPackage: Object.values(byPackage).sort((a, b) => b.total - a.total),
      series: Object.values(series).filter((s) => s.day >= from).sort((a, b) => (a.day < b.day ? -1 : 1)),
      slots: await slots()
    };
    if (money) out.money = { paidVnd };
    return out;
  }

  async function slots() {
    await expireStale();
    return Object.fromEntries((await db.query("SELECT deal_id, total - sold AS slots_left FROM deal_slots")).rows.map((r) => [r.deal_id, r.slots_left]));
  }

  const adjustments = createAdjustments({ db, tx, one, now, ruleNow, HttpError, releaseHolds, expireStale });

  /* Choices for the admin order editor: packages (with who they are for), local entities and the order types. */
  function orderOptions() {
    return {
      packages: SITE.packageDefs.map((d) => ({ id: d.id, name: d.name, delegateType: "vn" }))
        .concat([{ id: "idg", name: "International delegate", delegateType: "idg" }]),
      entities: [...(SITE.entities || [])],
      types: ["unlock", "percent", "price", "amount"]
    };
  }

  return { ...adjustments, getSettings, updateSettings, createOrder, lookupOrder, lookupOrders, approveOrder, sendPaymentMail, unapproveOrder, adminEditOrder, adminEditChoices, pollOrderStatus, orderByPollToken, documentsTicket, orderByUploadToken, applyPayment, verifySignature, sign, requestLogin, verifyLogin, userFromSession, revokeSession, me, slots, orderOptions, roundsStatus, cancelOrder, expireStale, listAdminOrders, financeSummary, dashboard, confirmManual, requestCancel, decideCancel, adminCounts, registrationConfig, paymentDetails, registrationForOwner, registrationForAdmin, exportCsv, exportRows, quote };
}
