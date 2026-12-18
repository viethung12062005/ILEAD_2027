/* Delegate Tracking Tool: formatting requests for spreadsheets.batchUpdate (README "Delegate Tracking Tool").
   Organisers work in the same spreadsheet, so the worker only touches what is its own: cell formats inside the columns it writes (cleared and
   set again, which also removes stale colours), merges that reach into those columns, and the charts carrying its reserved ids. It never adds or
   deletes a conditional-format rule: status, negative-gap, banding and heat colours are computed here and written as ordinary cell formats.
   Nothing here contains user data. */

const hex = (h) => ({ red: parseInt(h.slice(1, 3), 16) / 255, green: parseInt(h.slice(3, 5), 16) / 255, blue: parseInt(h.slice(5, 7), 16) / 255 });
export const COLOR = {
  night: hex("#081F33"), ivory: hex("#F8E8D2"), ocean: hex("#123F65"), gold: hex("#F2B544"), teal: hex("#1686A3"), coral: hex("#EF8294"),
  white: hex("#FFFFFF"), band: hex("#FBF4EA"), line: hex("#8A9BB0"),
  sky: hex("#8FC1D4"), amber: hex("#C98A1B"), rose: hex("#B9485C"), slate: hex("#9AA5B1")
};

/* Sheets has no per-slice colour on a pie chart: slices take the accent colours of the spreadsheet theme, so the theme is the ILEAD one. */
const THEME = { TEXT: hex("#000000"), BACKGROUND: COLOR.white, ACCENT1: COLOR.ocean, ACCENT2: COLOR.gold, ACCENT3: COLOR.teal, ACCENT4: COLOR.coral,
  ACCENT5: COLOR.night, ACCENT6: COLOR.sky, LINK: COLOR.teal };

const rng = (sheetId, r0, r1, c0, c1) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
const fmt = (sheetId, r0, r1, c0, c1, userEnteredFormat) => ({
  repeatCell: { range: rng(sheetId, r0, r1, c0, c1), cell: { userEnteredFormat },
    fields: "userEnteredFormat(" + Object.keys(userEnteredFormat).join(",") + ")" }
});
const text = (color, bold) => ({ foregroundColor: color, bold });

export const tabWidth = (rows) => Math.max(1, ...rows.map((r) => r.length));

const mix = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + (b[k] - a[k]) * t]));

/* tab = { rows, style } from the builders; info = { sheetId, merges } from ensureTabs; chartIds = the chart ids that exist in the spreadsheet. */
export function styleRequests(tab, info, chartIds = new Set()) {
  const s = tab.style || {};
  const id = info.sheetId;
  const rows = tab.rows.length;
  const width = tabWidth(tab.rows);
  const out = [];
  if (s.theme) out.push({ updateSpreadsheetProperties: { properties: { spreadsheetTheme: { primaryFontFamily: "Arial",
    themeColors: Object.entries(THEME).map(([colorType, rgbColor]) => ({ colorType, color: { rgbColor } })) } }, fields: "spreadsheetTheme" } });
  /* Our columns start from no formatting at all, over every row, so a colour from an earlier sync never stays behind. Columns beside them,
     and cell notes, are left as they are. */
  out.push({ repeatCell: { range: { sheetId: id, startColumnIndex: 0, endColumnIndex: width }, cell: {}, fields: "userEnteredFormat" } });

  /* A merge an organiser made beside our blocks can cross the frozen edge; the API then refuses to freeze, so the freeze is left alone. */
  const frozen = s.frozenRows ?? 1;
  const splits = (info.merges || []).some((m) => (m.startColumnIndex ?? 0) >= width && (m.startRowIndex ?? 0) < frozen && m.endRowIndex > frozen);
  if (!splits) out.push({ updateSheetProperties: { properties: { sheetId: id, gridProperties: { frozenRowCount: s.frozenRows ?? 1, frozenColumnCount: s.frozenCols ?? 0 } },
    fields: "gridProperties.frozenRowCount,gridProperties.frozenColumnCount" } });
  /* Body: white, wrapped, top aligned; then the sections of the tab on top. */
  out.push(fmt(id, 0, Math.max(rows, 1), 0, width, { backgroundColor: COLOR.white, wrapStrategy: "WRAP", verticalAlignment: "TOP", textFormat: text(hex("#000000"), false) }));
  const body0 = s.headerRows?.length === 0 ? 1 : Math.min(...(s.headerRows || [0])) + 1;
  if (!s.noBanding) for (let r = body0; r < rows; r++) if (r % 2) out.push(fmt(id, r, r + 1, 0, width, { backgroundColor: COLOR.band }));
  for (const r of s.headerRows || [0]) {
    out.push(fmt(id, r, r + 1, 0, width, { backgroundColor: COLOR.night, textFormat: text(COLOR.ivory, true), wrapStrategy: "WRAP", verticalAlignment: "MIDDLE" }));
  }
  for (const r of s.bandRows || []) out.push(fmt(id, r, r + 1, 0, width, { backgroundColor: COLOR.ocean, textFormat: { ...text(COLOR.ivory, true), fontSize: 12 } }));
  for (const r of s.totalRows || []) out.push(fmt(id, r, r + 1, 0, width, { backgroundColor: COLOR.gold, textFormat: text(COLOR.night, true) }));
  for (const c of s.tealCols || []) out.push(fmt(id, c.row, c.row + 1, c.col, c.col + 1, { backgroundColor: COLOR.teal, textFormat: text(COLOR.ivory, true) }));
  for (const c of s.goldCols || []) {
    const to = Math.min(c.to, Math.max(rows, c.from + 1));
    out.push(fmt(id, c.from, to, c.col, c.col + 1, { backgroundColor: COLOR.gold, textFormat: text(COLOR.night, true) }));
  }
  for (const f of s.fills || []) {
    out.push(fmt(id, f.r0, f.r1, f.c0, f.c1, { backgroundColor: COLOR[f.bg], textFormat: { ...text(COLOR[f.fg], true), ...(f.size ? { fontSize: f.size } : {}) },
      verticalAlignment: "MIDDLE", ...(f.center ? { horizontalAlignment: "CENTER" } : {}) }));
  }
  for (const m of s.merges || []) out.push({ mergeCells: { range: rng(id, m.r0, m.r1, m.c0, m.c1), mergeType: "MERGE_ALL" } });
  const line = { style: "SOLID", color: COLOR.line };
  for (const b of s.borders || []) out.push({ updateBorders: { range: rng(id, b.r0, b.r1, b.c0, b.c1), top: line, bottom: line, left: line, right: line, innerHorizontal: line, innerVertical: line } });
  const body = (c) => (typeof c === "number" ? { col: c, from: Math.min(...(s.headerRows || [0])) + 1, to: Math.max(rows, 2) } : c);
  for (const c0 of s.vnd || []) { const c = body(c0); out.push(fmt(id, c.from, c.to, c.col, c.col + 1, { numberFormat: { type: "NUMBER", pattern: "#,##0" }, horizontalAlignment: "RIGHT" })); }
  for (const c0 of s.pct || []) { const c = body(c0); out.push(fmt(id, c.from, c.to, c.col, c.col + 1, { numberFormat: { type: "NUMBER", pattern: "0.0%" }, horizontalAlignment: "RIGHT" })); }

  for (const c of s.clip || []) out.push(fmt(id, body0, Math.max(rows, 2), c, c + 1, { wrapStrategy: "CLIP" }));

  const widths = s.widths || {};
  const dflt = widths.default || 140;
  out.push({ updateDimensionProperties: { range: { sheetId: id, dimension: "COLUMNS", startIndex: 0, endIndex: width }, properties: { pixelSize: dflt }, fields: "pixelSize" } });
  for (const [k, px] of Object.entries(widths)) {
    if (k === "default") continue;
    out.push({ updateDimensionProperties: { range: { sheetId: id, dimension: "COLUMNS", startIndex: Number(k), endIndex: Number(k) + 1 }, properties: { pixelSize: px }, fields: "pixelSize" } });
  }

  /* Colours that depend on the values: status words (fixed words of the worker), a negative gap, the heat of the demographic. */
  for (const a of s.attention || []) {
    for (let r = body0; r < rows; r++) {
      if (a.texts.includes(tab.rows[r][a.col])) out.push(fmt(id, r, r + 1, a.col, a.col + 1, { backgroundColor: COLOR.coral, textFormat: text(hex("#000000"), true) }));
    }
  }
  for (const d of s.negative || []) {
    for (let r = d.from; r < d.to; r++) {
      const v = tab.rows[r]?.[d.col];
      if (typeof v === "number" && v < 0) out.push(fmt(id, r, r + 1, d.col, d.col + 1, { backgroundColor: COLOR.coral }));
    }
  }
  for (const h of s.heat || []) {
    const cells = [];
    for (let r = h.r0; r < h.r1; r++) for (let c = h.c0; c < h.c1; c++) if (typeof tab.rows[r]?.[c] === "number") cells.push({ r, c, v: tab.rows[r][c] });
    const min = Math.min(...cells.map((x) => x.v)), max = Math.max(...cells.map((x) => x.v));
    for (const x of cells) out.push(fmt(id, x.r, x.r + 1, x.c, x.c + 1, { backgroundColor: mix(COLOR.white, COLOR.sky, max > min ? (x.v - min) / (max - min) : 0) }));
  }

  for (const ch of s.charts || []) {
    const src = (col) => ({ sourceRange: { sources: [rng(id, ch.domain.from, ch.domain.to, col, col + 1)] } });
    const kind = ch.pie
      ? { pieChart: { legendPosition: "RIGHT_LEGEND", domain: src(ch.domain.col), series: src(ch.series[0].col) } }
      : { basicChart: { chartType: "COLUMN", legendPosition: "BOTTOM_LEGEND", headerCount: 1, ...(ch.stacked ? { stackedType: "STACKED" } : {}),
        axis: [{ position: "BOTTOM_AXIS" }, { position: "LEFT_AXIS" }],
        domains: [{ domain: src(ch.domain.col) }],
        series: ch.series.map((x) => ({ series: src(x.col), targetAxis: "LEFT_AXIS", color: COLOR[x.color] })) } };
    const spec = { title: ch.title, ...kind };
    /* A chart that is already there keeps the place and size an organiser gave it: only its data and looks are updated. */
    if (chartIds.has(ch.id)) out.push({ updateChartSpec: { chartId: ch.id, spec } });
    else out.push({ addChart: { chart: { chartId: ch.id, spec,
      position: { overlayPosition: { anchorCell: { sheetId: id, rowIndex: ch.anchor.row, columnIndex: ch.anchor.col }, widthPixels: 620, heightPixels: 340 } } } } });
  }
  return out;
}
