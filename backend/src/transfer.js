/* Transfer content (VietQR / bank memo) built from the fee policy formats in SITE.transfer.
   The registration code stays the first matching key of the payment webhook; the normalized content is the second. */
import { SITE } from "./catalog.js";

/* Upper case, no accents, only A-Z and 0-9: what survives a bank memo regardless of the banking app. */
export function normalizeContent(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d").replace(/Đ/g, "D")
    .toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => clean(vars[k])).replace(/\s+/g, " ").trim();
}

/* Drop {region} and any leading/trailing region word ("North"/"South", or configured regionNames)
   so transfer labels stay compact even when a private config still includes a region. */
export function stripRegionLabel(label, regionNames = SITE.transfer?.regionNames) {
  let out = String(label ?? "").replace(/\{region\}/gi, " ");
  const words = ["North", "South", ...Object.values(regionNames || {})]
    .map((w) => String(w || "").trim())
    .filter(Boolean);
  const uniq = [...new Set(words.map((w) => w.toLowerCase()))]
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (uniq.length) {
    const pat = uniq.join("|");
    out = out
      .replace(new RegExp(`^(?:${pat})\\b\\s*`, "i"), "")
      .replace(new RegExp(`\\s*\\b(?:${pat})$`, "i"), "");
  }
  return out.replace(/\s+/g, " ").trim();
}

/* Delegate-facing label for a package ("Full Delegate", "Half Delegate", "Early Bird", "DISC25", ...). */
export function packageLabel(pkg, earlyTag) {
  const T = SITE.transfer;
  let label;
  if (pkg.id === "idg" && earlyTag) label = String(earlyTag); // IDG Early Bird: the OC policy tag (PRIVATE.idg.earlyBird.transferLabel, DISC25)
  else label = T.labels[pkg.base];
  const cleaned = label ? stripRegionLabel(label, T.regionNames).replace(/Group 3/gi, "Combo 3") : "";
  return cleaned || null;
}

/* Returns { content, keys } or null when the policy has no format for the package (the registration code is then the only key).
   kind: "vn" | "late" | "refund". */
export function buildTransferContent({ pkg, earlyTag, name, lc, fn, nation, vatInvoice }, kind = "vn") {
  const T = SITE.transfer;
  const label = packageLabel(pkg, earlyTag);
  if (!label) return null;
  const idg = pkg.delegateType === "idg";
  let tpl;
  if (kind === "late") tpl = T.lateVn;
  else if (kind === "refund") tpl = idg ? T.refundIdg : T.refundVn;
  else tpl = idg ? T.idg : T.vn;
  const vars = { prefix: T.prefix, name, lc, function: fn, nation };
  const suffix = vatInvoice === true || vatInvoice === "Yes" ? " VAT" : "";
  const content = fill(tpl, { ...vars, label }) + suffix;
  const keys = [normalizeContent(content)];
  for (const alt of (T.labelAliases?.[pkg.base] || [])) {
    if (pkg.id === "idg" && earlyTag) continue; // aliases are for the standard label only
    keys.push(normalizeContent(fill(tpl, { ...vars, label: alt }) + suffix));
  }
  return { content, keys: [...new Set(keys)] };
}

/* Does a bank memo (already normalized) carry this key? Banks add prefixes and suffixes, and some cut long memos,
   so a memo that is a long enough prefix of the key counts as well. */
export function contentMatches(memoNorm, key) {
  if (!memoNorm || !key) return false;
  if (memoNorm.includes(key)) return true;
  if (memoNorm.length >= 24 && key.startsWith(memoNorm)) return true;
  // A truncated QR memo retains the VAT suffix after the initial content.
  return memoNorm.endsWith("VAT") && key.endsWith("VAT") && memoNorm.length >= 27 && key.startsWith(memoNorm.slice(0, -3));
}

/* Merchandise orders: "ILEAD 2027 Merch [Type] [Full Name] [LC]" (refund: "ILEAD 2027 Merch Refund [Full Name] [LC]").
   A missing LC is left out, like the other formats. */
export function buildMerchContent({ type, name, lc }, kind = "order") {
  const T = SITE.transfer;
  const tpl = kind === "refund" ? T.merchRefund : T.merch;
  const content = fill(tpl, { prefix: T.prefix, type, name, lc });
  return { content, keys: [normalizeContent(content)] };
}

/* The "[Type Of Merch]" part: the one item that was ordered (a combo by its name), or "Mixed" for several different ones. */
export function merchType(lines) {
  const names = [...new Set((lines || []).map((l) => clean(l.name)).filter(Boolean))];
  return names.length === 1 ? names[0] : names.length ? "Mixed" : "";
}
