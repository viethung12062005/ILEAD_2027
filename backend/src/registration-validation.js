import crypto from "node:crypto";
import { SITE, packageById } from "./catalog.js";

export class HttpError extends Error {
  constructor(status, message, code, fields) { super(message); this.status = status; this.code = code; if (fields) this.fields = fields; }
}
export const bad = (m) => new HttpError(400, m, "bad_request");

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I: safe to read out and type
export const CODE_RE = /ILD[23456789A-HJ-NP-Z]{8}/g;
export const newCode = () => "ILD" + Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("");
export const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normEmail = (e) => String(e || "").trim().toLowerCase();

export const REG_FIELDS = [
  "consent", "full_name", "date_of_birth", "gender", "phone", "email", "social_link",
  "entity", "role", "tshirt_size", "package", "why_attend", "contribution",
  "food_preference", "arrival", "departure", "vat_invoice", "vat_information", "message",
  "half", "group_code", "nation",
  /* Registration form v2 (design/REGISTRATION.md) */
  "form", "ack_english", "gender_other", "id_number", "id_issue_date", "function", "expected_role", "agenda_expectation", "tribe_expectation",
  "organizing_expectation", "medical", "room_arrangement", "emergency_contact", "night_expectation", "night_suggestion",
  /* International delegate (IDG) form, design/REGISTRATION.md "IDG form" */
  "first_name", "surname", "social_platform", "social_platform_other", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "newbie_letter",
  "join_fully", "join_fully_reason", "transport_support", "needs_visa", "needs_invitation_letter", "visa_apply_place", "accompany_preference",
  "arrive_date", "arrive_time", "leave_date", "leave_time",
  /* Transport and logistics answers (all additive and optional here; half_transport is required only for a Half Delegate, see formErrors) */
  "half_transport", "logistics_needs", "arrival_departure",
  "discount_apply", "discount_reason", "discount_support", "discount_learning", "discount_contribution", "discount_regular_fee"
];
/* IDG only: the optional 15% discount application (the discount itself is granted by hand in admin). */
export const DISCOUNT_DETAILS = ["discount_reason", "discount_support", "discount_learning", "discount_contribution", "discount_regular_fee"];
export const DISCOUNT_FIELDS = ["discount_apply", ...DISCOUNT_DETAILS];
const DISCOUNT_REGULAR_FEE = ["Yes", "Not sure yet", "No"];
/* Keeps the answers only on the IDG form, and the details only of someone who applies. */
export function cleanDiscount(d, idgForm) {
  for (const k of !idgForm ? DISCOUNT_FIELDS : d.discount_apply === "Yes" ? [] : DISCOUNT_DETAILS) delete d[k];
}
/* Answers that describe one person; each extra member of a group carries them (same rules as the lead). */
export const MEMBER_FIELDS = REG_FIELDS.filter((k) => !["package", "group_code", "form", "half", "half_transport", "vat_invoice", "vat_information", "message", "discount_apply", "discount_reason", "discount_support",
  "discount_learning", "discount_contribution", "discount_regular_fee"].includes(k));

/* Full registration form (form: "v2", sent by the website): required fields, option lists from SITE.registrationForm.
   The older minimal payload (no "form") is still accepted, so integrations and tests that predate the form keep working. */
export const FORM = SITE.registrationForm || {};
export const expectedRoleList = () => [...(FORM.roles || []), ...(FORM.expectedRoleExtra || [])];
export const normId = (v) => String(v || "").replace(/[\s.-]/g, "").toLowerCase();
export const isSouthEntity = (e) => (FORM.southEntities || []).some((x) => x.toLowerCase() === String(e || "").trim().toLowerCase());
const validDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && Number.isFinite(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const validTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "");
function dobError(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || "")) return "Enter your date of birth.";
  const t = Date.parse(v + "T00:00:00Z"), y = new Date().getUTCFullYear();
  const yr = new Date(t).getUTCFullYear();
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v || yr < y - 100 || yr > y - 14) return "Enter a valid date of birth.";
  return "";
}
/* The page shows each message after the field's own label, so no message repeats a name. */
const REQUIRED_MSG = "This field is required.";
/* The IDG form takes a link to any social platform: a web address with a real host name, nothing else (no javascript: or plain text). */
export const SOCIAL_LINK_MSG = "Please enter a full link, for example https://instagram.com/yourname";
const webUrl = (v) => { try { const u = new URL(String(v ?? "").trim()); return /^https?:$/.test(u.protocol) && /[^.]\.[^.]/.test(u.hostname) ? u : null; } catch { return null; } };
export const socialLinkError = (v) => (!String(v ?? "").trim() ? REQUIRED_MSG : webUrl(v) ? "" : SOCIAL_LINK_MSG);
/* What the "Social media platform" column shows: "Facebook", or the site the link points to ("instagram.com"). */
export function socialPlatform(link) {
  const host = webUrl(link)?.hostname.toLowerCase() || "";
  return FACEBOOK_HOSTS.has(host) ? "Facebook" : host.replace(/^www\./, "");
}
/* The Vietnam form asks for a Facebook profile link only (no other platform). */
const FACEBOOK_HOSTS = new Set(["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "fb.com", "www.fb.com", "fb.me"]);
export const FACEBOOK_MSG = "Please enter your Facebook profile link";
export function facebookLinkError(v) {
  const s = String(v ?? "").trim();
  if (!s) return REQUIRED_MSG;
  let u;
  try { u = new URL(s); } catch { return FACEBOOK_MSG; }
  if (!/^https?:$/.test(u.protocol) || !FACEBOOK_HOSTS.has(u.hostname.toLowerCase())) return FACEBOOK_MSG;
  if ((u.pathname === "/" || u.pathname === "") && !u.search) return FACEBOOK_MSG;
  return "";
}
export function formErrors(d, pkg, customer) {
  const f = {};
  const req = (k) => { if (!String(d[k] ?? "").trim()) f[k] = REQUIRED_MSG; };
  const oneOf = (k, list) => { if (!d[k]) f[k] = REQUIRED_MSG; else if (!list.includes(d[k])) f[k] = "Choose one of the listed options."; };
  if (!String(customer.name || "").trim()) f.full_name = REQUIRED_MSG;
  const dobMsg = dobError(d.date_of_birth);
  if (dobMsg) f.date_of_birth = dobMsg;
  oneOf("gender", FORM.genders || []);
  if (d.gender === "Other") req("gender_other");
  if (!/^\+?[0-9 ().-]{7,20}$/.test(String(customer.phone || d.phone || ""))) f.phone = "Enter a valid phone number.";
  if (!/^[A-Za-z0-9][A-Za-z0-9 .-]{3,29}$/.test(String(d.id_number || ""))) f.id_number = "Enter your national ID number (4 to 30 letters or digits).";
  if (!validDate(d.id_issue_date) || d.id_issue_date > new Date().toISOString().slice(0, 10)) f.id_issue_date = "Enter a valid issue date that is not in the future.";
  { const m = facebookLinkError(d.social_link); if (m) f.social_link = m; }
  oneOf("function", FORM.functions || []);
  oneOf("role", FORM.roles || []);
  oneOf("expected_role", expectedRoleList());
  if (pkg.tshirt) oneOf("tshirt_size", FORM.tshirtSizes || []);
  if (pkg.delegateType === "idg") req("nation");
  else oneOf("entity", SITE.entities || []);
  for (const k of ["why_attend", "contribution", "agenda_expectation", "tribe_expectation", "food_preference", "medical", "night_expectation", "emergency_contact"]) req(k);
  /* Half Delegate only: how the person gets between Hanoi and the venue on the leg the OC does not cover. */
  if (pkg.halfChoice) req("half_transport");
  oneOf("room_arrangement", FORM.rooms || []);
  if (d.consent !== true) f.consent = "You need to accept the consent notice.";
  if (d.ack_english !== true) f.ack_english = "Please confirm that you filled in the form in English.";
  if (pkg.delegateType !== "idg" && (pkg.region === "north" || pkg.region === "south") && d.entity && (pkg.region === "south") !== isSouthEntity(d.entity) && d.entity !== "International entity") {
    f.package = "This package does not match the region of your LC. Choose the package for your region.";
  }
  return f;
}

/* International delegates (IDG): the form mirrors the IDG Google Form (design/REGISTRATION.md, "IDG form"). Option lists come from
   SITE.registrationForm.idg. The photos are uploaded after the registration exists, so the only file rule checked here is the HR Approval letter of a
   Newbie: the delegate declares it (field newbie_letter = "yes", the name kept for older pages) and the admin file list shows what really arrived. */
export const IDG_FORM = FORM.idg || {};
const isNewbie = (role) => String(role || "") === (IDG_FORM.newbieRole || "Newbie");
function idgErrors(d, customer) {
  const f = {};
  const req = (k) => { if (!String(d[k] ?? "").trim()) f[k] = REQUIRED_MSG; };
  const oneOf = (k, list) => { if (!d[k]) f[k] = REQUIRED_MSG; else if (!list.includes(d[k])) f[k] = "Choose one of the listed options."; };
  req("first_name"); req("surname");
  const dm = dobError(d.date_of_birth); if (dm) f.date_of_birth = dm;
  oneOf("gender", IDG_FORM.genders || ["Male", "Female"]);
  /* Any platform: the platform itself is not asked; the server reads it from the link (createRegistration). */
  { const m = socialLinkError(d.social_link); if (m) f.social_link = m; }
  if (!/^\+?[0-9 ().-]{7,20}$/.test(String(customer.phone || d.phone || ""))) f.phone = "Enter a valid phone number.";
  req("aiesec_country"); req("citizenship"); req("lc_oe_ig");
  oneOf("function", IDG_FORM.functions || []);
  oneOf("role", IDG_FORM.roles || []);
  oneOf("commission", IDG_FORM.commissions || []);
  if (isNewbie(d.role) && d.newbie_letter !== "yes") f.newbie_letter = "Upload your signed HR Approval letter (required for a Newbie).";
  oneOf("tshirt_size", IDG_FORM.tshirtSizes || FORM.tshirtSizes || []);
  oneOf("join_fully", ["yes", "other"]);
  if (d.join_fully === "other") req("join_fully_reason");
  req("transport_support");
  for (const k of ["why_attend", "contribution", "agenda_expectation"]) req(k);
  oneOf("needs_visa", ["Yes", "No"]); oneOf("needs_invitation_letter", ["Yes", "No"]);
  req("visa_apply_place");
  for (const k of ["organizing_expectation", "food_preference", "medical", "tribe_expectation", "accompany_preference", "emergency_contact", "night_expectation"]) req(k);
  oneOf("room_arrangement", IDG_FORM.rooms || []);
  /* Absent means "did not apply": older pages do not send the question. */
  if (d.discount_apply && !["Yes", "No"].includes(d.discount_apply)) f.discount_apply = "Choose Yes or No.";
  if (d.discount_apply === "Yes") {
    for (const k of DISCOUNT_DETAILS.slice(0, -1)) req(k);
    oneOf("discount_regular_fee", DISCOUNT_REGULAR_FEE);
  }
  for (const w of ["arrive", "leave"]) {
    if (!validDate(d[`${w}_date`])) f[`${w}_date`] = "Enter a valid date.";
    if (!validTime(d[`${w}_time`])) f[`${w}_time`] = "Enter a valid time (HH:MM).";
  }
  if (!f.arrive_date && !f.arrive_time && !f.leave_date && !f.leave_time && `${d.leave_date}T${d.leave_time}` <= `${d.arrive_date}T${d.arrive_time}`) f.leave_date = "Your departure must be after your arrival.";
  if (d.consent !== true) f.consent = "You need to accept the consent notice.";
  if (d.ack_english !== true) f.ack_english = "Please confirm that you filled in the form in English.";
  return f;
}
/* Every field error of a full form, as { field: message }. Order creation throws them; the Personal Information pre-check returns them. */
export function registrationErrors(d, pkg, customer, extra = {}) {
  const f = { ...(pkg.delegateType === "idg" ? idgErrors(d, customer) : formErrors(d, pkg, customer)), ...extra };
  if (pkg.delegateType !== "idg") {
    if (!["Yes", "No"].includes(d.vat_invoice)) f.vat_invoice = "Choose Yes or No.";
    if (d.vat_invoice === "Yes" && !String(d.vat_information || "").trim()) f.vat_information = REQUIRED_MSG;
  }
  return f;
}
export function validateRegistrationForm(d, pkg, customer, extra = {}) {
  const f = registrationErrors(d, pkg, customer, extra);
  if (Object.keys(f).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", f);
}

/* Group of 3 (one registration, one payment): the person who registers is member 1; "members" holds the other two. */
export const GROUP_SIZE = 3;
export const newGroupCode = () => "GRP" + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");

/* Errors of members 2 and 3 of a Combo 3, keyed "members.<n>.<field>", including the rule that all three differ by e-mail and by ID number.
   Also completes each member in place (shared consent, normalised e-mail), as order creation stores them. */
export function groupMemberErrors(lead, pkg, email) {
  const extra = {};
  const members = lead.members || [];
  /* The person who registers confirms consent and the English form for the whole group. */
  members.forEach((m, i) => {
    const memberPkg = (pkg.groupSize === GROUP_SIZE && m.entity)
      ? (packageById(isSouthEntity(m.entity) ? `${pkg.base || "group3"}-south` : (pkg.base || "group3")) || pkg)
      : pkg;
    m.consent = lead.consent === true; m.ack_english = lead.ack_english === true; m.package = memberPkg.id;
    if (!EMAIL_RE.test(normEmail(m.email))) extra[`members.${i + 1}.email`] = "Enter a valid e-mail.";
    for (const [k, msg] of Object.entries(formErrors(m, memberPkg, { name: m.full_name, phone: m.phone }))) {
      if (k !== "consent" && k !== "ack_english") extra[`members.${i + 1}.${k}`] = msg;
    }
    delete m.package; m.email = normEmail(m.email);
  });
  /* The three members must differ, by e-mail and by ID number (ignoring case, spaces, dots and dashes). Across registrations both may repeat. */
  const keyOf = [email, ...members.map((m) => m.email)], idOf = [lead.id_number, ...members.map((m) => m.id_number)].map(normId);
  for (let i = 1; i <= members.length; i++) {
    if (keyOf.indexOf(keyOf[i]) !== i && keyOf[i]) extra[`members.${i}.email`] = "Each member needs a different e-mail.";
    if (idOf[i] && idOf.indexOf(idOf[i]) !== i) extra[`members.${i}.id_number`] = "Each member needs a different ID number.";
  }
  return extra;
}

export function sanitizeRegistration(raw) {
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
