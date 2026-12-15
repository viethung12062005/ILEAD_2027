import { HttpError, bad } from "./registration-validation.js";
import { SITE, packageById } from "./catalog.js";
import { dueAtFor } from "./paid.js";


/* ---------- currency helpers ----------
   Registrations are stored in minor units of the package currency. Every package, IDG included, is priced in VND (minorUnit 1).
   The API shows price / amount fields in major units and always adds the currency. No USD rate is ever applied to a package price. */
export const pkgCurrency = (pkg) => (pkg && pkg.currency) || "VND";
export const pkgMinor = (pkg) => (pkg && pkg.minorUnit) || 1;
export const priceMinorOf = (pkg) => (pkg.priceMinor != null ? pkg.priceMinor : pkg.price);
export const toMajor = (minor, pkg) => Math.round(minor) / pkgMinor(pkg);
export const isIdgPkg = (pkg) => !!pkg && pkg.delegateType === "idg";
/* Audience split: IDG packages belong to "intl", every other package to "vn". A request for the other audience's package is refused. */
export const pkgAudience = (pkg) => (isIdgPkg(pkg) ? "intl" : "vn");
export const assertAudience = (pkg, audience) => {
  if (audience && pkg && pkgAudience(pkg) !== audience) throw new HttpError(403, "region_mismatch", "region_mismatch");
};
export const fmtMoney = (minor, pkg) => pkgCurrency(pkg) === "USD" ? `USD ${toMajor(minor, pkg).toFixed(2)}` : `${minor} VND`;

/* Computed stage (registrations.status keeps its vocabulary): in_review (PENDING, the OC has not approved the form yet), awaiting_payment
   (approved, no proof), proof_submitted, paid (confirmed), expired, review. */
export const stageOf = (o) => {
  if (o.status === "PENDING" && o.payment_method === "bank") return o.has_proof ? "proof_submitted" : (o.reviewed_at != null ? "awaiting_payment" : "in_review");
  return String(o.status).toLowerCase();
};
export const registrationPkg = (o) => (o.package_id ? packageById(o.package_id) : null);

export const dueMsOf = (o) => dueAtFor(o, registrationPkg(o), { site: SITE, idgDays: Number(SITE.idg?.bankHoldDays) || 7 });

export const isoOrNull = (v) => (v == null ? null : new Date(Number(v)).toISOString());

/* CSV for the organisers. Cells that a spreadsheet could read as a formula start with a quote. ID number, date of birth, emergency
   contact and medical conditions are included only with full=true. */
export const csvCell = (v) => {
  let t = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export const optText = (v, name, max) => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.trim().length > max) throw bad(`"${name}" must be text of at most ${max} characters.`);
  return v.trim() || null;
};

export const reviewerName = (by) => {
  if (by !== undefined && by !== null && (typeof by !== "string" || by.trim().length > 80)) throw bad("\"by\" must be text of at most 80 characters.");
  return by ? by.trim() || null : null;
};
