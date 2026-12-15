import crypto from "node:crypto";
import { SITE } from "./catalog.js";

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
  "form", "ack_english", "gender_other", "id_number", "function", "expected_role", "agenda_expectation", "tribe_expectation",
  "organizing_expectation", "medical", "room_arrangement", "emergency_contact", "night_expectation", "night_suggestion",
  /* International delegate (IDG) form, design/REGISTRATION.md "IDG form" */
  "first_name", "surname", "social_platform", "social_platform_other", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "newbie_letter",
  "join_fully", "join_fully_reason", "transport_support", "needs_visa", "needs_invitation_letter", "visa_apply_place", "accompany_preference",
  "arrive_date", "arrive_time", "leave_date", "leave_time"
];
/* Answers that describe one person; each extra member of a group carries them (same rules as the lead). */
export const MEMBER_FIELDS = REG_FIELDS.filter((k) => !["package", "group_code", "form", "half", "vat_invoice", "vat_information", "message"].includes(k));

/* Full registration form (form: "v2", sent by the website): required fields, option lists from SITE.registrationForm.
   The older minimal payload (no "form") is still accepted, so integrations and tests that predate the form keep working. */
export const FORM = SITE.registrationForm || {};
export const expectedRoleList = () => [...(FORM.roles || []), ...(FORM.expectedRoleExtra || [])];
export const normId = (v) => String(v || "").replace(/[\s.-]/g, "").toLowerCase();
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
export function formErrors(d, pkg, customer) {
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
   SITE.registrationForm.idg. The photos are uploaded after the registration exists, so the only file rule checked here is the Newbie letter:
   the delegate declares it (field newbie_letter = "yes") and the admin file list shows what really arrived. */
export const IDG_FORM = FORM.idg || {};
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
export function validateRegistrationForm(d, pkg, customer, extra = {}) {
  const f = { ...(pkg.delegateType === "idg" ? idgErrors(d, customer) : formErrors(d, pkg, customer)), ...extra };
  if (Object.keys(f).length) throw new HttpError(400, "Please correct the highlighted fields.", "validation_failed", f);
}

/* Group of 3 (one registration, one payment): the person who registers is member 1; "members" holds the other two. */
export const GROUP_SIZE = 3;
export const newGroupCode = () => "GRP" + Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("");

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
