import assert from "node:assert/strict";

/* A local stand-in for the Sheets API. Records every call; `fail` makes the next calls answer with that status.
   Tabs keep their values in `tabs` (title -> rows), their ids in `ids`; per sheet id it keeps the conditional-format rules, the charts
   ({ chartId, spec, position }), the merges and the cell formats ("row,column" -> format), and every formatting request in `requests`. Like the real API it answers 400 to anything outside a tab's grid (values, ranges, chart anchors,
   frozen rows), to a merge that overlaps another or crosses the frozen edge, and a refused batchUpdate changes nothing. */
export function fakeSheets({ spreadsheetId = "sheet-id-1" } = {}) {
  const s = { tabs: new Map(), ids: new Map(), rules: new Map(), charts: new Map(), formats: new Map(), requests: [], grids: new Map(), merges: new Map(), calls: [], fail: 0, tokens: 0, nextId: 100, nextChart: 900 };
  const add = (title) => { const id = s.nextId++; s.tabs.set(title, []); s.ids.set(title, id); s.rules.set(id, []); s.formats.set(id, new Map()); s.charts.set(id, []);
    s.grids.set(id, { rowCount: 1000, columnCount: 26, frozenRowCount: 0, frozenColumnCount: 0 }); s.merges.set(id, []); return id; };
  s.addTab = add;
  const title = (id) => [...s.ids.entries()].find(([, v]) => v === id)?.[0];
  const refuse = () => new Response("refused", { status: 400 });
  const need = (ok) => { if (!ok) throw new Error("outside_the_api_rules"); };
  const inside = (range) => {
    const g = s.grids.get(range.sheetId);
    need(g);
    const { startRowIndex: r0 = 0, endRowIndex: r1 = g.rowCount, startColumnIndex: c0 = 0, endColumnIndex: c1 = g.columnCount } = range;
    need(r0 >= 0 && c0 >= 0 && r0 < r1 && c0 < c1 && r1 <= g.rowCount && c1 <= g.columnCount);
    return { r0, r1, c0, c1 };
  };
  /* Every GridRange anywhere inside a request. */
  const ranges = (x) => (x && typeof x === "object" ? (x.sheetId !== undefined && !x.gridProperties && x.rowIndex === undefined && x.title === undefined ? [x] : Object.values(x).flatMap(ranges)) : []);
  const crosses = (m, g) => (m.r0 < g.frozenRowCount && m.r1 > g.frozenRowCount) || (m.c0 < g.frozenColumnCount && m.c1 > g.frozenColumnCount);
  const check = (r) => {
    if (r.deleteConditionalFormatRule || r.deleteEmbeddedObject || r.updateSpreadsheetProperties) return;
    const chartExists = (id) => [...s.charts.values()].some((list) => list.some((c) => c.chartId === id));
    if (r.updateChartSpec) need(chartExists(r.updateChartSpec.chartId));
    if (r.addChart?.chart.chartId !== undefined) need(!chartExists(r.addChart.chart.chartId));
    if (r.updateSheetProperties) {
      const { sheetId, gridProperties: p } = r.updateSheetProperties.properties;
      const g = { ...s.grids.get(sheetId), ...p };
      need(g.frozenRowCount < g.rowCount && g.frozenColumnCount < g.columnCount);
      if ("frozenRowCount" in p || "frozenColumnCount" in p) need(!s.merges.get(sheetId).some((m) => crosses(m, g)));
      s.grids.set(sheetId, g);
      return;
    }
    if (r.updateDimensionProperties) { const d = r.updateDimensionProperties.range; need(d.endIndex <= s.grids.get(d.sheetId).columnCount); return; }
    for (const range of ranges(r)) inside(range);
    if (r.addChart) {
      const a = r.addChart.chart.position.overlayPosition.anchorCell;
      need(a.rowIndex < s.grids.get(a.sheetId).rowCount && a.columnIndex < s.grids.get(a.sheetId).columnCount);
    }
    if (r.unmergeCells) {
      const id = r.unmergeCells.range.sheetId;
      const u = inside(r.unmergeCells.range);
      const hit = (o) => u.r0 < o.r1 && o.r0 < u.r1 && u.c0 < o.c1 && o.c0 < u.c1;
      need(s.merges.get(id).every((o) => !hit(o) || (o.r0 >= u.r0 && o.r1 <= u.r1 && o.c0 >= u.c0 && o.c1 <= u.c1)));
      s.merges.set(id, s.merges.get(id).filter((o) => !hit(o)));
    }
    if (r.mergeCells) {
      const id = r.mergeCells.range.sheetId;
      const m = inside(r.mergeCells.range);
      need(!crosses(m, s.grids.get(id)));
      need(!s.merges.get(id).some((o) => m.r0 < o.r1 && o.r0 < m.r1 && m.c0 < o.c1 && o.c0 < m.c1));
      s.merges.set(id, [...s.merges.get(id), m]);
    }
  };
  /* What repeatCell does to the stored formats: the fields it names are replaced (or cleared) in every cell of the range. */
  const paint = ({ range, cell, fields }) => {
    const cells = s.formats.get(range.sheetId);
    const { r0, r1, c0, c1 } = inside(range);
    if (fields === "userEnteredFormat" && !cell.userEnteredFormat) {
      for (const key of [...cells.keys()]) { const [r, c] = key.split(",").map(Number); if (r >= r0 && r < r1 && c >= c0 && c < c1) cells.delete(key); }
      return;
    }
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) cells.set(`${r},${c}`, { ...cells.get(`${r},${c}`), ...cell.userEnteredFormat });
  };
  const column = (letters) => letters.split("").reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const gridOf = (t) => s.grids.get(s.ids.get(t));
  s.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/computeMetadata/")) { s.tokens += 1; return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 }); }
    const body = init.body ? JSON.parse(init.body) : null;
    s.calls.push({ method: init.method, url: u, body, auth: init.headers?.Authorization });
    if (s.fail) return new Response("secret-body-should-not-leak", { status: s.fail });
    if (u.includes("?fields=")) {
      return new Response(JSON.stringify({ sheets: [...s.tabs.keys()].map((t) => {
        const id = s.ids.get(t);
        return { properties: { title: t, sheetId: id, gridProperties: { ...s.grids.get(id) } }, charts: s.charts.get(id).map(({ chartId }) => ({ chartId })), conditionalFormats: [...s.rules.get(id)],
          merges: s.merges.get(id).map((m) => ({ sheetId: id, startRowIndex: m.r0, endRowIndex: m.r1, startColumnIndex: m.c0, endColumnIndex: m.c1 })) };
      }) }), { status: 200 });
    }
    if (u.endsWith(`/spreadsheets/${spreadsheetId}:batchUpdate`)) {
      const replies = [];
      const before = [new Map(s.grids), new Map(s.merges)];
      try {
        for (const r of body.requests) if (!r.addSheet) check(r);
      } catch {
        [s.grids, s.merges] = before;
        return refuse();
      }
      for (const r of body.requests) {
        if (r.addSheet) {
          const id = add(r.addSheet.properties.title);
          Object.assign(s.grids.get(id), r.addSheet.properties.gridProperties);
          replies.push({ addSheet: { properties: { sheetId: id, title: r.addSheet.properties.title, gridProperties: { ...s.grids.get(id) } } } });
          continue;
        }
        s.requests.push(r);
        if (r.addConditionalFormatRule) s.rules.get(r.addConditionalFormatRule.rule.ranges[0].sheetId).push(r.addConditionalFormatRule.rule);
        if (r.deleteConditionalFormatRule) s.rules.get(r.deleteConditionalFormatRule.sheetId).splice(r.deleteConditionalFormatRule.index, 1);
        if (r.addChart) {
          const { chartId = s.nextChart++, spec, position } = r.addChart.chart;
          s.charts.get(position.overlayPosition.anchorCell.sheetId).push({ chartId, spec, position: structuredClone(position) });
        }
        if (r.updateChartSpec) for (const list of s.charts.values()) for (const c of list) if (c.chartId === r.updateChartSpec.chartId) c.spec = r.updateChartSpec.spec;
        if (r.deleteEmbeddedObject) for (const [k, v] of s.charts) s.charts.set(k, v.filter((c) => c.chartId !== r.deleteEmbeddedObject.objectId));
        if (r.repeatCell) paint(r.repeatCell);
        replies.push({});
      }
      return new Response(JSON.stringify({ replies }), { status: 200 });
    }
    if (u.includes("/values/") && init.method === "GET") {
      const range = decodeURIComponent(u.split("/values/")[1].split("?")[0]);
      const [t, cols] = range.replace(/'/g, "").split("!");
      const [a, b] = cols.split(":");
      const row0 = Number(a.replace(/\D/g, "")) - 1, rows = Number(b.replace(/\D/g, ""));
      return new Response(JSON.stringify({ values: (s.tabs.get(t) || []).slice(row0, rows).map((r) => r.slice(0, 2)) }), { status: 200 });
    }
    if (u.endsWith("/values:batchClear")) {
      for (const r of body.ranges) {
        const [t, cols] = r.replace(/'/g, "").split("!");
        const last = cols ? column(cols.split(":")[1]) : Infinity;
        if (cols && !(gridOf(t) && last <= gridOf(t).columnCount)) return refuse();
        s.tabs.set(t, (s.tabs.get(t) || []).map((row) => row.map((v, i) => (i < last ? "" : v))));
      }
      return new Response("{}", { status: 200 });
    }
    if (u.endsWith("/values:batchUpdate")) {
      assert.equal(body.valueInputOption, "RAW");
      for (const d of body.data) {
        const g = gridOf(d.range.split("!")[0].replace(/'/g, ""));
        if (!g || d.values.length > g.rowCount || d.values.some((row) => row.length > g.columnCount)) return refuse();
      }
      for (const d of body.data) {
        const t = d.range.split("!")[0].replace(/'/g, "");
        const old = s.tabs.get(t) || [];
        /* Cells outside what is written keep their value, beside the rows and below them; trailing empty rows are not kept. */
        const next = Array.from({ length: Math.max(old.length, d.values.length) }, (_, i) => {
          const row = d.values[i] || [];
          return [...row, ...(old[i] || []).slice(row.length)];
        });
        while (next.length > d.values.length && next.at(-1).every((v) => v === "" || v === undefined)) next.pop();
        s.tabs.set(t, next);
      }
      return new Response("{}", { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  s.titleOf = title;
  return s;
}
