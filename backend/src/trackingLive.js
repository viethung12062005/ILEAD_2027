/* Delegate Tracking Tool: the "0. Live Update" dashboard and the "Goals" tab (README "Delegate Tracking Tool").
   Counts are people: a Combo 3 registration is three. SU = registered (every status), QSU = passed by the OC (in payment or paid), Official =
   passed AND paid (a paid Combo 3 member counts alone). Revenue is the sum of the stored amounts of the official people. */
import { SITE } from "./catalog.js";
import { plain } from "./trackingTabs.js";
import { vnTime } from "./trackingModel.js";

export const LIVE = "0. Live Update";
export const GOALS = "Goals";
const IDG = "IDG";
const OTHER = "Other (not in the LC list)";
const DAY = 86_400_000;
/* Reserved chart ids, one per chart in the order below. A chart with any other id is an organiser's and is never touched. */
export const CHART_ID_BASE = 727_200_000;
const ROLE_COLORS = ["night", "ocean", "teal", "sky", "gold", "amber", "coral", "rose", "slate"];

export const lcNames = () => (SITE.entities || []).slice();

/* The Goals tab is created once with the LC names and empty goals. After that the worker only reads it. */
export function goalsTab() {
  return { name: GOALS, rows: [["LC", "Goal"], ...[...lcNames(), IDG].map((n) => [n, ""])],
    style: { headerRows: [0], frozenRows: 1, frozenCols: 1, widths: { 0: 220, 1: 120 }, vnd: [], attention: [], goldCols: [{ col: 1, from: 1, to: 200 }] } };
}

/* Name -> goal for every row with a whole number >= 0; an empty or unreadable cell has no goal. */
export function parseGoals(values) {
  const out = new Map();
  for (const r of values || []) {
    const name = String(r?.[0] ?? "").trim();
    const raw = String(r?.[1] ?? "").replace(/[\s,.]/g, "");
    if (name && /^\d+$/.test(raw)) out.set(name, Number(raw));
  }
  return out;
}

const zeros = (n) => Array.from({ length: n }, () => 0);
const sum = (a) => a.reduce((n, x) => n + x, 0);

/* The reference's Performance bar, as plain text: a formula would depend on the spreadsheet's locale, and the sync writes RAW values only. */
const bar = (ratio) => {
  const full = Math.max(0, Math.min(10, Math.round(ratio * 10)));
  return `${"█".repeat(full)}${"░".repeat(10 - full)} ${Math.round(ratio * 100)}%`;
};

export function liveUpdate(model, goals, rounds = SITE.rounds) {
  const rid = rounds.map((r) => r.id);
  const R = rid.length;
  const lcs = lcNames();
  const keyOf = (p) => (p.idg ? IDG : lcs.includes(p.entity) ? p.entity : OTHER);
  const hasOther = model.persons.some((p) => keyOf(p) === OTHER);
  const keys = [...lcs, IDG, ...(hasOther ? [OTHER] : [])];
  const stats = (pred) => {
    const s = { su: zeros(R), qsu: zeros(R), off: zeros(R), rev: zeros(R) };
    for (const p of model.persons.filter(pred)) {
      const i = rid.indexOf(p.round);
      if (i < 0) continue;
      s.su[i] += 1;
      if (p.passed) s.qsu[i] += 1;
      if (p.official) { s.off[i] += 1; s.rev[i] += p.amount; }
    }
    return s;
  };
  const names = rounds.map((r) => r.name);

  /* The columns of the LC table, group by group as in the reference; each group gets a merged header band in its own colour. */
  const groups = [
    { label: "Local committee", color: "night", cols: ["LC"] },
    { label: "Goal", color: "night", cols: ["Goal"] },
    { label: "SUs", color: "teal", cols: ["SU total", ...names.map((n) => `SU ${n}`)] },
    { label: "QSUs (registered and passed)", color: "ocean", cols: ["QSU total", ...names.map((n) => `QSU ${n}`)] },
    { label: "Official (passed and paid)", color: "coral", cols: ["Official total", ...names.map((n) => `Official ${n}`)] },
    { label: "GvA", color: "gold", cols: ["GvA % (SU)", "GvA % (Official)", "Gap (Official - Goal)"] },
    { label: "Performance", color: "night", cols: ["Performance"] },
    { label: "Revenue confirmed", color: "teal", cols: ["Revenue confirmed (VND)", ...names.map((n) => `Revenue ${n}`)] }
  ];
  const head = groups.flatMap((g) => g.cols);
  const col = (name) => head.indexOf(name);
  const line = (label, goal, s) => {
    const g = goal == null ? null : goal;
    const official = sum(s.off);
    return [label, g ?? "-", sum(s.su), ...s.su, sum(s.qsu), ...s.qsu, official, ...s.off,
      g ? sum(s.su) / g : "-", g ? official / g : "-", g == null ? "-" : official - g, g ? bar(official / g) : "-", sum(s.rev), ...s.rev];
  };

  const start = Date.parse(SITE.event.startsAt);
  const days = Math.max(0, Math.ceil((start - model.now) / DAY));
  const rows = [
    [`${SITE.event.name}: ${days} day${days === 1 ? "" : "s"} to the conference`],
    [`Last update (Vietnam time): ${vnTime(model.now)}`],
    [],
    ["By local committee"]
  ];
  const fills = [];
  const merges = [];
  const borders = [];
  const area = (r0, r1, c0, c1) => ({ r0, r1, c0, c1 });
  const fill = (r0, r1, c0, c1, bg, fg, extra) => fills.push({ ...area(r0, r1, c0, c1), bg, fg, ...extra });
  const title = (r, width, bg, fg, size) => { fill(r, r + 1, 0, width, bg, fg, { size, center: true }); merges.push(area(r, r + 1, 0, width)); };
  title(0, head.length, "night", "ivory", 18);
  fill(1, 2, 0, head.length, "ivory", "night");
  title(3, head.length, "ocean", "ivory", 12);

  const groupRow = rows.length;
  const headRow = groupRow + 1;
  const top = [];
  let at = 0;
  for (const g of groups) {
    const to = at + g.cols.length;
    top.push(g.label, ...g.cols.slice(1).map(() => ""));
    const fg = g.color === "gold" || g.color === "coral" ? "night" : "ivory";
    fill(groupRow, headRow + 1, at, to, g.color, fg, { center: true });
    if (g.cols.length > 1) merges.push(area(groupRow, groupRow + 1, at, to));
    at = to;
  }
  rows.push(top, head);

  const first = rows.length;
  let goalTotal = 0, anyGoal = false;
  for (const k of keys) {
    const g = goals.has(k) ? goals.get(k) : null;
    if (g != null) { goalTotal += g; anyGoal = true; }
    rows.push(line(k, g, stats((p) => keyOf(p) === k)));
  }
  const totalRow = rows.length;
  rows.push(line("Total", anyGoal ? goalTotal : null, stats(() => true)));
  borders.push(area(groupRow, totalRow + 1, 0, head.length));

  /* By round. */
  rows.push([]);
  title(rows.length, 5, "ocean", "ivory", 12);
  rows.push(["By round"]);
  const head2 = rows.length;
  rows.push(["Round", "SU", "QSU", "Official", "Revenue confirmed (VND)"]);
  fill(head2, head2 + 1, 0, 5, "night", "ivory", { center: true });
  const first2 = rows.length;
  const tot = stats(() => true);
  rounds.forEach((r, i) => rows.push([r.name, tot.su[i], tot.qsu[i], tot.off[i], tot.rev[i]]));
  const total2 = rows.length;
  rows.push(["Total", sum(tot.su), sum(tot.qsu), sum(tot.off), sum(tot.rev)]);
  borders.push(area(head2, total2 + 1, 0, 5));

  /* Demographic of the official delegates in Vietnam: LC by current role, as in the reference. */
  const roles = SITE.registrationForm.roles;
  const official = model.persons.filter((p) => p.official && !p.idg);
  const otherRole = official.some((p) => !roles.includes(p.role));
  const roleHead = [...roles, ...(otherRole ? ["Not stated"] : [])];
  const roleOf = (p) => (roles.includes(p.role) ? p.role : "Not stated");
  const demoWidth = roleHead.length + 2;
  rows.push([]);
  title(rows.length, demoWidth, "ocean", "ivory", 12);
  rows.push(["Delegates demographic (official, by role)"]);
  const head3 = rows.length;
  rows.push(["LC", ...roleHead, "Total"]);
  fill(head3, head3 + 1, 0, demoWidth, "night", "ivory", { center: true });
  const first3 = rows.length;
  for (const k of [...lcs, ...(hasOther ? [OTHER] : [])]) {
    const ps = official.filter((p) => keyOf(p) === k);
    rows.push([k, ...roleHead.map((r) => ps.filter((p) => roleOf(p) === r).length), ps.length]);
  }
  const total3 = rows.length;
  rows.push(["Total", ...roleHead.map((r) => official.filter((p) => roleOf(p) === r).length), official.length]);
  borders.push(area(head3, total3 + 1, 0, demoWidth));

  /* Charts sit in a two-column grid under the last table, so none covers a number. */
  const chartTop = rows.length + 2;
  const place = (i) => ({ row: chartTop + Math.floor(i / 2) * 18, col: i % 2 ? 6 : 0 });
  const cycle = ["teal", "gold", "ocean", "coral", "night"];
  const byLc = { col: 0, from: headRow, to: totalRow };
  const slices = { col: 0, from: first, to: totalRow };
  const charts = [
    { title: "SUs by LC and round", domain: byLc, series: names.map((n, i) => ({ col: col(`SU ${n}`), color: cycle[i % cycle.length] })) },
    { title: "Goal share by LC", pie: true, domain: slices, series: [{ col: col("Goal") }] },
    { title: "Official delegates by LC and role", stacked: true, domain: { col: 0, from: head3, to: total3 }, series: roleHead.map((_, i) => ({ col: i + 1, color: ROLE_COLORS[i % ROLE_COLORS.length] })) },
    { title: "Official delegates by LC", pie: true, domain: slices, series: [{ col: col("Official total") }] },
    { title: "SU / QSU / Official by LC", domain: byLc, series: [{ col: col("SU total"), color: "teal" }, { col: col("QSU total"), color: "gold" }, { col: col("Official total"), color: "ocean" }] },
    { title: "SU / QSU / Official by round", domain: { col: 0, from: head2, to: total2 }, series: [{ col: 1, color: "teal" }, { col: 2, color: "gold" }, { col: 3, color: "ocean" }] }
  ].map((c, i) => ({ ...c, id: CHART_ID_BASE + i + 1, anchor: place(i) }));

  const data = (c) => ({ col: c, from: first, to: totalRow + 1 });
  const vndCols = [col("Revenue confirmed (VND)"), ...names.map((n) => col(`Revenue ${n}`))];
  return {
    name: LIVE,
    rows: rows.map((r) => r.map(plain)),
    style: {
      reset: true, theme: true, headerRows: [], totalRows: [], frozenRows: headRow + 1, frozenCols: 0, noBanding: true, attention: [],
      widths: { default: 90, 0: 220, [col("Performance")]: 170 },
      grid: { rows: chartTop + 60, cols: Math.max(12, head.length) },
      fills: [...fills,
        ...[[totalRow, head.length], [total2, 5], [total3, demoWidth]].map(([r, w]) => ({ ...area(r, r + 1, 0, w), bg: "night", fg: "ivory" })),
        { ...area(first, totalRow, col("Goal"), col("Goal") + 1), bg: "gold", fg: "night" },
        ...["SU total", "QSU total", "Official total"].map((n) => ({ ...area(first, totalRow, col(n), col(n) + 1), bg: "ivory", fg: "night" }))],
      merges, borders,
      vnd: [...vndCols.map(data), { col: 4, from: first2, to: total2 + 1 }],
      pct: [col("GvA % (SU)"), col("GvA % (Official)")].map(data),
      negative: [data(col("Gap (Official - Goal)"))],
      heat: [area(first3, total3, 1, demoWidth)],
      charts
    }
  };
}
