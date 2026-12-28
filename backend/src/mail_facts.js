/* Order-specific facts of the result and payment mails, taken from the registration and the site config at render time:
   the package contents, the round and its dates, the LC/OE and the transfer content format. Nothing here is typed per round
   or per person; a round with no entry in the (private) fee deadlines simply yields no date. Pure functions: the config is passed in. */
import { needsHrLetter } from "./hr-approval.js";
import { stripRegionLabel } from "./transfer.js";

const VN_OFFSET_MS = 7 * 3600 * 1000;
const MEAL_PLAN = "lunch & dinner for day 1, full 3 meals per day from day 2 to day 4, and breakfast & lunch for day 5";

/* Bank-safe ASCII text: NFD normalise, strip combining marks, map đ/Đ to d/D, drop characters other than letters, digits, space and hyphen, collapse spaces. Keeps original case. */
export function stripDiacritics(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0111/g, "d")
    .replace(/\u0110/g, "D")
    .replace(/[^A-Za-z0-9 -]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* dd/mm/yyyy of an ISO instant or a plain date, in Vietnam time. "" when it is not a date. */
export function dmyOf(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const plain = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const t = Date.parse(text);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + VN_OFFSET_MS).toISOString().slice(0, 10);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

/* The round a Vietnam registration belongs to (the one that offers the package on the day it was placed), with its fee deadline entry. Same rule as dueAtFor:
   the round stored on the registration wins, so a later change of a round's dates or packages never changes it. */
export function roundOf(createdAt, pkg, site, storedRoundId = null) {
  if (!pkg || pkg.delegateType === "idg") return { round: null, fee: null };
  const created = Number(createdAt);
  const round = (storedRoundId && (site.rounds || []).find((r) => r.id === storedRoundId)) || (site.rounds || []).find((r) => (pkg.rounds || []).includes(r.id) && created >= site.dayStart(r.from) && created <= site.dayEnd(r.to)) || null;
  const fee = round ? ((site.feeDeadlines || {}).rounds || []).find((f) => (f.roundIds || []).includes(round.id)) || null : null;
  return { round, fee };
}

/* "5 days, 4 nights" (event.nights) as "5 days and 4 nights" (international delegates keep this wording). */
function stay(site, nights) {
  if (nights) return `${nights} days and ${nights} nights`;
  const m = /(\d+)\s*days?\D+(\d+)\s*nights?/i.exec(String(site.event?.nights || ""));
  return m ? `${m[1]} days and ${m[2]} nights` : String(site.event?.nights || "the conference days");
}

/* Days the delegate is told to expect in the payment confirmed mail: 3 for a Half Delegate package (either half, north or south), 2 for the stand-alone Award Night (Day 4 and Day 5), 5 for every other package. */
export function stayDays(pkg) {
  if (pkg?.standalone) return "2";
  return pkg?.base === "half" ? "3" : "5";
}

/* The Vietnam wording of the Domestic Delegation Fee Policy: "5 days 4 nights". */
function stayVn(site) {
  const m = /(\d+)\s*days?\D+(\d+)\s*nights?/i.exec(String(site.event?.nights || ""));
  return m ? `${m[1]} days ${m[2]} nights` : String(site.event?.nights || "the conference days");
}

/* What the package includes and does not include, from its definition (T-shirt flag, half choice, stand-alone Award Night, group size).
   Vietnam packages follow the Domestic Delegation Fee Policy; the international list keeps its own wording. A half package prints the
   lines of the half the delegate chose (site.halves[].included / notIncluded); with no known half it prints a neutral list. */
export function packageContents(pkg, site, halfId) {
  const idg = pkg?.delegateType === "idg";
  const tshirt = idg || pkg?.tshirt !== false;
  const notIncluded = ["Other personal services at the venue", "Other damages in your room or at the venue"];
  const memories = "New friends and unforgettable memories";
  if (pkg?.standalone) {
    return { included: ["Entry to the Award Night", "Accommodation for Day 4 and Breakfast for Day 5", memories], notIncluded: ["Dinner for Day 4", ...notIncluded] };
  }
  if (pkg?.halfChoice) {
    const half = (site.halves || []).find((h) => h.id === halfId);
    if (half?.included && half?.notIncluded) return { included: [...half.included], notIncluded: [...half.notIncluded] };
    return {
      included: [
        "Delegate Welcome Kit",
        "Meals & Accommodation for 2 days 2 nights during the conference on-site",
        "Transportation in one direction between Hanoi and the venue: from Hanoi to the venue on Day 1 (First Half Delegates) or from the venue back to Hanoi on Day 5 (Second Half Delegates)",
        memories
      ],
      notIncluded: [
        "ILEAD 2027 T-shirt",
        notIncluded[0],
        "Transportation in the other direction: back from the venue to Hanoi on Day 3 (First Half Delegates) or from Hanoi to the venue on Day 3 (Second Half Delegates)",
        notIncluded[1]
      ]
    };
  }
  return {
    included: [
      tshirt ? "A T-shirt of ILEAD 2027 & Delegate Welcome Kit" : "Delegate Welcome Kit",
      `Meals & Accommodation for ${idg ? stay(site) : stayVn(site)} during the conference on-site (${MEAL_PLAN})`,
      "Transportation from Hanoi to the venue (Day 1) and from the venue back to Hanoi (Day 5)",
      memories
    ],
    notIncluded
  };
}

/* The transfer content the delegate must use, filled from the fee policy format (site.transfer) without Vietnamese diacritics.
   Falls back to the old bracketed pattern for missing required parts (name, package, LC/nation); an omitted function is left out. */
export function transferFormat(site, idg, { pkg = null, person = null, name = "", earlyTag = null } = {}) {
  const T = site.transfer || {};
  const tpl = (idg ? T.idg : T.vn) || "";
  const rawLabel = pkg ? (pkg.id === "idg" && earlyTag ? String(earlyTag) : T.labels?.[pkg.base]) : "";
  const cleanLabel = rawLabel ? stripDiacritics(stripRegionLabel(rawLabel, T.regionNames).replace(/Group 3/gi, "Combo 3")) : "";
  const rawName = person?.full_name || [person?.first_name, person?.surname].filter(Boolean).join(" ") || name || "";
  const cleanName = stripDiacritics(rawName);
  const cleanLc = stripDiacritics(person?.entity || "");
  const cleanNation = stripDiacritics(person?.nation || person?.aiesec_country || "");
  const cleanFn = stripDiacritics(person?.function || person?.role || "");
  const parts = {
    prefix: stripDiacritics(T.prefix || ""),
    label: cleanLabel || "[Package]",
    name: cleanName || "[Full Name]",
    lc: cleanLc || "[LC]",
    function: cleanFn || (cleanName ? "" : "[Function]"),
    nation: cleanNation || "[Nation]"
  };
  return tpl.replace(/\{(\w+)\}/g, (_m, k) => parts[k] ?? "").replace(/\s+/g, " ").trim();
}

/* The transfer content a mail shows (and the QR memo carries) for one order: always rebuilt from the current data, so old orders show the
   same region-free string as new ones. The stored content is never shown as is; it is only the fallback when the rebuilt string still has an
   unfilled "[...]" part, then with its first North/South token removed and no diacritics. A stored VAT suffix is kept.
   The order code is never printed: two orders with the same content are told apart in admin, not in the mail. */
export function mailTransferContent(site, idg, { o = {}, pkg = null, person = null } = {}) {
  const fresh = transferFormat(site, idg, { pkg, person, name: o.name });
  const stored = String(o.transfer_content || "").trim();
  const tails = [];
  if (stored) {
    if (/\sVAT$/.test(stored) && !/\sVAT$/.test(fresh)) tails.push("VAT");
  }
  if (stored && /\[[^\]]*\]/.test(fresh)) {
    const prefix = stripDiacritics(site.transfer?.prefix || "");
    const own = o.code && stored.endsWith(` ${o.code}`) ? stored.slice(0, -(o.code.length + 1)) : stored;
    const body = prefix && own.startsWith(prefix) ? own.slice(prefix.length) : own;
    const noRegion = body.replace(/(^|\s)(?:North|South)(?=\s|$)/i, "$1").replace(/\s+/g, " ").trim();
    return stripDiacritics(`${prefix} ${noRegion}`);
  }
  return [fresh, ...tails].join(" ");
}

/* o: { created_at (ms), package_id, half_choice, position?, name?, transfer_content?, code? }; form: the stored registration form data (or {}). */
export function mailFacts({ o, pkg, form, site }) {
  const data = form || {};
  const idg = pkg?.delegateType === "idg";
  const person = o.position ? (o.position === 1 ? data : (Array.isArray(data.members) ? data.members[o.position - 2] : null) || {}) : data;
  const { round } = roundOf(o.created_at, pkg, site, o.round_id);
  const contents = packageContents(pkg, site, o.half_choice);
  return {
    package_name: pkg?.name || "Registration",
    round_name: round?.name || "",
    lc: String(person?.entity || ""),
    included: contents.included,
    not_included: contents.notIncluded,
    per_person: Number(pkg?.groupSize) > 1,
    stay_days: stayDays(pkg),
    transfer_format: mailTransferContent(site, idg, { o, pkg, person }),
    newbie: needsHrLetter(data, pkg?.delegateType, o.position)
  };
}
