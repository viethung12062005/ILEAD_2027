/* Delegate Tracking Tool, tab builders (README "Delegate Tracking Tool"). Each builder takes the person model and returns { name, rows, style }.
   Cells are text (safeCell, so a name that starts with = is shown as text) or numbers; the worker writes them with valueInputOption RAW.
   `style` is read by trackingStyle.js: header rows, frozen rows and columns, column widths, VND columns, attention texts. */
import { SITE, packageById } from "./catalog.js";
import { headerLabel } from "./sheetHeaders.js";
import { vnTime, worthActing } from "./trackingModel.js";

export const plain = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : "";
  if (v == null) return "";
  const t = typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v);
  if (t === "-") return t; // the worker's own "no goal" marker
  return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;
};
const row = (cells) => cells.map(plain);

const pkgName = (id) => packageById(id)?.name || id || "";
const lcOf = (p) => p.lc || "";
const memberOf = (p) => (p.reg.group ? p.position : "");
const yn = (v) => (v ? "Yes" : "No");
const sized = (style) => ({ headerRows: [0], frozenRows: 1, frozenCols: 1, widths: {}, vnd: [], attention: [], ...style });

/* Round tab names follow the round names; the IDG round is "IDG Orders" (its tab carries the file links the IDG Registration tab has not). */
export const roundTabName = (round) => (round.id === "idg" ? "IDG Orders" : round.name);

const FILE_COLUMNS = {
  vn: [["id_front", "ID card, front"], ["id_back", "ID card, back"], ["portrait", "Portrait"], ["hr_approval", "HR Approval letter"]],
  idg: [["id_front", "Identity card"], ["passport", "Passport"], ["portrait", "Portrait"], ["hr_approval", "HR Approval letter", "newbie_letter"]]
};

/* One tab per round: the registrations of that round, the columns of the registration tab of the same delegate type (the questions of our form, in
   form order) and then one column per uploaded file kind holding the link to the admin file list of that registration (a signed file link lives
   only minutes, so the stable admin link is written instead). `reg` is { head, rows, meta } for the type; meta[i] = { code, position }. */
export function roundTab({ round, type, reg, model, siteUrl }) {
  const byCode = new Map(model.registrations.map((r) => [r.code, r]));
  const files = FILE_COLUMNS[type];
  /* The IDG tab had one more file column before; a trailing empty one keeps the written width, so the old cells are cleared. */
  const spare = type === "idg" ? [""] : [];
  const rows = [[...reg.head, ...files.map(([, label]) => `File: ${label}`), ...spare]];
  reg.rows.forEach((r, i) => {
    const { code, position } = reg.meta[i];
    const o = byCode.get(code);
    if (!o || o.round !== round.id) return;
    const link = `${String(siteUrl || "").replace(/\/+$/, "")}/api/admin/orders/${code}/files`;
    const has = (base) => o.fileKinds.has(position > 1 ? `${base}_${position}` : base);
    rows.push([...r, ...files.map(([base, , old]) => (has(base) || (old && has(old)) ? plain(link) : "")), ...spare]);
  });
  return { name: roundTabName(round), rows, style: sized({ frozenCols: 0, widths: { default: 160 }, wide: true }) };
}

export function officialDelegates(model) {
  const head = ["No", "Registration code", "Member", "Name", "LC / Nation", "Delegate type", "Package", "Round", "Email", "Phone", "T-shirt size", "Paid (VND)", "Paid at (Vietnam time)", "Joined OD group", "Ticked by"];
  const rows = model.persons.filter((p) => p.official).map((p, i) => row([i + 1, p.code, memberOf(p), p.name, lcOf(p), p.idg ? "IDG" : "Vietnam", pkgName(p.pkg), model.roundName(p.round), p.email, p.phone, p.tshirt, p.amount, vnTime(p.paidAt), yn(p.odGroup), p.odGroup?.by]));
  return { name: "Official Delegates", rows: [head, ...rows], style: sized({ frozenCols: 4, widths: { 0: 50, 1: 130, 2: 70, 3: 200, 4: 130, 8: 220, 13: 130 }, vnd: [11], attention: [{ col: 13, texts: ["No"] }] }) };
}

export function feeSubmission(model) {
  const head = ["Registration code", "Member", "Name", "LC / Nation", "Amount (VND)", "Transfer content", "VAT requested", "Status", "Confirmed at (Vietnam time)", "Confirmed by"];
  const rows = model.persons.filter((p) => p.passed || p.paid).map((p) => {
    const status = p.status === "CANCELLED" ? "Cancelled" : p.paid ? "Paid" : p.reg.overdue ? "Overdue" : "Unpaid";
    return row([p.code, memberOf(p), p.name, lcOf(p), p.amount, p.content, yn(p.vat), status, p.paid ? vnTime(p.paidAt) : "", p.paid ? p.confirmedBy : ""]);
  });
  return { name: "Fee Submission", rows: [head, ...rows], style: sized({ frozenCols: 3, widths: { 0: 130, 1: 70, 2: 200, 3: 130, 5: 360 }, vnd: [4], attention: [{ col: 7, texts: ["Overdue", "Unpaid"] }] }) };
}

export function groupPass(model) {
  const head = ["Group code", "Registration code", "Members", "LCs", "Result", "Paid"];
  const rows = model.registrations.filter((r) => r.group).map((r) => {
    const ps = model.persons.filter((p) => p.code === r.code);
    const lcs = [...new Set(ps.map(lcOf).filter(Boolean))].join(", ");
    return row([r.groupCode, r.code, ps.map((p) => p.name).filter(Boolean).join("; "), lcs, r.grade, `${ps.filter((p) => p.paid).length} of ${ps.length}`]);
  });
  return { name: "Group Pass", rows: [head, ...rows], style: sized({ frozenCols: 1, widths: { 0: 130, 1: 130, 2: 420, 3: 200, 4: 100, 5: 80 }, attention: [{ col: 4, texts: ["Fail", "Cancelled", "Expired"] }] }) };
}

/* One tab per registration package, named after it. The north and south prices of a package are one package (`base`), so they share a tab. A
   Sheets title has at most 100 characters and is unique ignoring case; characters a spreadsheet export refuses in a title are replaced.
   `usedIds` are the package ids found in registrations: one that is no longer configured gets its own tab under its id. `taken` are the other
   tab names of the worker: a package of the same name ("Early Bird", also a round) is "<name> (package)". Returns [{ base, name, group }],
   configured packages first. */
const TITLE_MAX = 100;
const baseOf = (id) => packageById(id)?.base || id;
const titleText = (v) => String(v).replace(/[[\]*?:/\\\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "");

export function packageTabList(usedIds = [], taken = [], packages = SITE.packages) {
  const list = new Map();
  for (const p of packages) {
    const base = p.base || p.id;
    if (!list.has(base)) list.set(base, { base, label: p.name || base, type: p.delegateType === "idg" ? "IDG" : "Vietnam", group: p.groupSize > 1 });
  }
  const known = new Set(packages.map((p) => p.id));
  for (const id of [...new Set(usedIds)].filter((x) => x && !known.has(x)).sort()) {
    if (!list.has(id)) list.set(id, { base: id, label: id, type: "", group: false });
  }
  const all = [...list.values()];
  const same = (a) => all.filter((b) => titleText(b.label).toLowerCase() === titleText(a.label).toLowerCase());
  const used = new Set(taken.map((n) => n.toLowerCase()));
  return all.map((t) => {
    const twins = same(t);
    let suffix = twins.length > 1 && t.type && twins.filter((b) => b.type === t.type).length === 1 ? ` (${t.type})` : twins.length > 1 ? ` (${titleText(t.base)})` : "";
    const fit = (tail) => titleText(t.label).slice(0, TITLE_MAX - tail.length).trimEnd() + tail;
    if (used.has(fit(suffix).toLowerCase())) suffix += " (package)";
    let name = fit(suffix);
    for (let i = 2; used.has(name.toLowerCase()); i++) name = fit(`${suffix} ${i}`);
    used.add(name.toLowerCase());
    return { base: t.base, name, group: t.group };
  });
}

/* The registrations of one package, one row each, in the manner of Group Pass. A group package (and an unconfigured one that holds a group) also
   has the group code, and counts how many of its members have paid. */
export function packagePass(model, { base, name, group }) {
  const regs = model.registrations.filter((r) => r.pkg && baseOf(r.pkg) === base);
  const grouped = group || regs.some((r) => r.group);
  const head = [...(grouped ? ["Group code"] : []), "Registration code", grouped ? "Names" : "Name", "LCs / Nation", "Round", "Result", "Paid"];
  const rows = regs.map((r) => {
    const ps = model.persons.filter((p) => p.code === r.code);
    const lcs = [...new Set(ps.map(lcOf).filter(Boolean))].join(", ");
    const paid = r.group ? `${ps.filter((p) => p.paid).length} of ${ps.length}` : yn(ps[0]?.paid);
    return row([...(grouped ? [r.groupCode] : []), r.code, ps.map((p) => p.name).filter(Boolean).join("; "), lcs, model.roundName(r.round), r.grade, paid]);
  });
  const widths = grouped ? [130, 130, 420, 200, 110, 100, 80] : [130, 220, 200, 110, 100, 80];
  return { name, rows: [head, ...rows], style: sized({ frozenCols: 1, widths: { ...widths }, attention: [{ col: head.indexOf("Result"), texts: ["Fail", "Cancelled", "Expired"] }] }) };
}

const GRADING_ANSWERS = {
  vn: ["function", "role", "expected_role", "why_attend", "contribution", "agenda_expectation", "tribe_expectation", "organizing_expectation"],
  idg: ["function", "role", "commission", "why_attend", "contribution", "agenda_expectation", "tribe_expectation", "organizing_expectation",
    "discount_apply", "discount_reason", "discount_support", "discount_learning", "discount_contribution", "discount_regular_fee"]
};

/* The people of a registration in one cell: the plain value for one person, numbered lines "1. ", "2. ", "3. " for a group, so the lines of
   the cells in a row belong to the same member. A line break inside an answer becomes a space; a missing answer keeps its line. */
const oneLine = (v) => String(v ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim();
const perMember = (ps, get) => (ps.length > 1 ? ps.map((p, i) => `${i + 1}. ${oneLine(get(p)) || "-"}`).join("\n") : get(ps[0] || {}));

/* Grading is done in the admin app; the sheet only shows it. One row per registration (a Combo 3 is one review). */
export function formGrading(model, idg) {
  const type = idg ? "idg" : "vn";
  const keys = GRADING_ANSWERS[type];
  const head = ["No", "Round", "Status", "Reason", "Decided by", "Decided at (Vietnam time)", "Registration code", "Name", idg ? "Nation" : "LC / OE", "Package",
    "Email", "Phone", "Date of birth", idg ? "Social link" : "Facebook link", "Emergency contact", "T-shirt size", ...keys.map((k) => headerLabel(type, k)), "PIC", "Grade by (Vietnam time)"];
  const rows = model.registrations.filter((r) => r.idg === idg).map((r, i) => {
    const people = model.persons.filter((p) => p.code === r.code);
    const each = (get) => perMember(people, get);
    return row([i + 1, model.roundName(r.round), r.grade, r.reason, r.by, vnTime(r.at), r.code, each((p) => p.name), people[0] ? lcOf(people[0]) : "", pkgName(r.pkg),
      each((p) => p.email), each((p) => p.phone), each((p) => p.dob), each((p) => p.social), each((p) => p.emergency), each((p) => p.tshirt), ...keys.map((k) => r.data[k]), r.pic, vnTime(Date.parse(r.gradeDueAt))]);
  });
  return { name: idg ? "Form Grading IDG" : "Form Grading", rows: [head, ...rows], style: sized({ frozenCols: 8, widths: { 0: 50, 1: 100, 2: 90, 3: 240, 6: 130, 7: 220, 10: 260, 11: 140, 12: 120, 13: 320, 14: 340, 15: 100 },
    /* The per-member cells are clipped, not wrapped: a long link would otherwise push the lines of a Combo 3 out of step. */
    clip: [7, 10, 11, 12, 13, 14, 15], attention: [{ col: 2, texts: ["Fail", "Cancelled", "Expired"] }] }) };
}

export function specialMeals(model) {
  const head = ["Registration code", "Member", "Name", "LC / Nation", "Delegate", "Food preference", "Medical conditions", "Phone"];
  const rows = model.persons.filter((p) => p.passed && (worthActing(p.food) || worthActing(p.medical)))
    .map((p) => row([p.code, memberOf(p), p.name, lcOf(p), p.official ? "Official" : "Passed, unpaid", p.food, p.medical, p.phone]));
  return { name: "Special Meals", rows: [head, ...rows], style: sized({ frozenCols: 3, widths: { 0: 130, 2: 200, 5: 260, 6: 320 }, attention: [{ col: 4, texts: ["Passed, unpaid"] }] }) };
}
