/* Transfer content (VietQR / bank memo) built from the fee policy formats in SITE.transfer.
   The order code stays the first matching key of the payment webhook; the normalized content is the second. */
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

/* Delegate-facing label for a package ("Full Delegate North", "Early Bird", "DISC25", ...). */
export function packageLabel(pkg, voucherCode, earlyTag) {
  const T = SITE.transfer;
  const region = pkg.region === "south" ? T.regionNames.south : T.regionNames.north;
  let label;
  if (pkg.id === "idg" && earlyTag) label = String(earlyTag); // IDG Early Bird: the OC policy tag (PRIVATE.idg.earlyBird.transferLabel, DISC25)
  else if (pkg.id === "idg" && voucherCode && T.labels[voucherCode]) label = T.labels[voucherCode];
  else label = T.labels[pkg.base];
  return label ? fill(label, { region }) : null;
}

/* Returns { content, keys } or null when the policy has no format for the package (the order code is then the only key).
   kind: "vn" | "late" | "refund". */
export function buildTransferContent({ pkg, voucherCode, earlyTag, name, lc, fn, nation }, kind = "vn") {
  const T = SITE.transfer;
  const label = packageLabel(pkg, voucherCode, earlyTag);
  if (!label) return null;
  const idg = pkg.delegateType === "idg";
  let tpl;
  if (kind === "late") tpl = T.lateVn;
  else if (kind === "refund") tpl = idg ? T.refundIdg : T.refundVn;
  else tpl = idg ? T.idg : T.vn;
  const vars = { prefix: T.prefix, name, lc, function: fn, nation };
  const content = fill(tpl, { ...vars, label });
  const keys = [normalizeContent(content)];
  for (const alt of (T.labelAliases?.[pkg.base] || [])) {
    if (pkg.id === "idg" && ((voucherCode && T.labels[voucherCode]) || earlyTag)) continue; // aliases are for the standard label only
    keys.push(normalizeContent(fill(tpl, { ...vars, label: alt })));
  }
  return { content, keys: [...new Set(keys)] };
}

/* Does a bank memo (already normalized) carry this key? Banks add prefixes and suffixes, and some cut long memos,
   so a memo that is a long enough prefix of the key counts as well. */
export function contentMatches(memoNorm, key) {
  if (!memoNorm || !key) return false;
  if (memoNorm.includes(key)) return true;
  return memoNorm.length >= 24 && key.startsWith(memoNorm);
}
