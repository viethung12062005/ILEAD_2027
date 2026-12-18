/* Google Sheets client for the one-way sync (design/SHEETS_SYNC.md). Plain fetch, no SDK.

   Credentials: on Cloud Run the access token comes from the metadata server for the service the backend runs as, so there is no
   key file and nothing secret in the repo or the environment. Tests inject tokenProvider and base. Values are always written with
   valueInputOption RAW, so a cell that starts with = + - @ is stored as text and never evaluated as a formula.
   Errors carry only a short code (sheets_http_<status>), never a cell value or a response body. */

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export class SheetsError extends Error {
  constructor(code, { retryable = false } = {}) {
    super(code);
    this.code = code;
    this.retryable = retryable;
  }
}

/* Access token of the runtime service account from the metadata server, cached until a minute before it expires. */
export function metadataTokenProvider({ fetchImpl = fetch, base = "http://metadata.google.internal", now = Date.now } = {}) {
  let token = null;
  let until = 0;
  return async () => {
    if (token && now() < until) return token;
    let res;
    try {
      res = await fetchImpl(`${base}/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(SCOPE)}`, {
        headers: { "Metadata-Flavor": "Google" }
      });
    } catch {
      throw new SheetsError("sheets_token_unreachable", { retryable: true });
    }
    if (!res.ok) throw new SheetsError(`sheets_token_http_${res.status}`, { retryable: res.status >= 500 });
    const j = await res.json();
    token = j.access_token;
    until = now() + Math.max(0, Number(j.expires_in || 0) - 60) * 1000;
    return token;
  };
}

export function createSheetsClient({ spreadsheetId, tokenProvider, fetchImpl = fetch, base = "https://sheets.googleapis.com" }) {
  if (!spreadsheetId) throw new Error("spreadsheetId is required.");
  const root = `${base}/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;

  async function call(method, path, body) {
    const token = await tokenProvider();
    let res;
    try {
      res = await fetchImpl(root + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      throw new SheetsError("sheets_unreachable", { retryable: true });
    }
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      /* 403 / 404: the Sheet was deleted or the access was removed. */
      throw new SheetsError(res.status === 403 || res.status === 404 ? "sheet_unavailable" : `sheets_http_${res.status}`, { retryable });
    }
    return res.json();
  }

  const quote = (name) => `'${String(name).replace(/'/g, "''")}'`;

  /* Grid size of each tab as ensureTabs last saw it. The API refuses any read, write, format or chart outside a tab's grid. */
  const grids = new Map();
  const widthOf = (rows) => Math.max(1, ...rows.map((r) => r.length));

  /* Grows (never shrinks) the named tabs so they hold the rows to be written; `min` = { rows, cols } asks for more room (chart anchors). */
  async function fit(tabs) {
    const requests = [];
    for (const { name, rows, min = {} } of tabs) {
      const g = grids.get(name);
      if (!g) continue;
      const rowCount = Math.max(g.rows, rows.length, min.rows || 0, 2);
      const columnCount = Math.max(g.cols, widthOf(rows), min.cols || 0);
      if (rowCount === g.rows && columnCount === g.cols) continue;
      requests.push({ updateSheetProperties: { properties: { sheetId: g.sheetId, gridProperties: { rowCount, columnCount } },
        fields: "gridProperties.rowCount,gridProperties.columnCount" } });
      grids.set(name, { ...g, rows: rowCount, cols: columnCount });
    }
    await batchUpdate(requests);
  }

  /* Makes sure each named tab exists, creating missing ones with the header row frozen. Tabs it does not know are never touched.
     Returns a Map title -> { sheetId, created, merges: [GridRange] } for the named tabs; its `chartIds` is the set of every chart id in the
     spreadsheet (ids are spreadsheet-wide, and an organiser may move a chart to another tab). */
  async function ensureTabs(names) {
    const meta = await call("GET", "?fields=sheets(properties(sheetId,title,gridProperties),charts(chartId),merges)");
    const out = new Map();
    const chartIds = new Set();
    grids.clear();
    const remember = (p) => grids.set(p.title, { sheetId: p.sheetId, rows: p.gridProperties?.rowCount ?? 1000, cols: p.gridProperties?.columnCount ?? 26 });
    for (const s of meta.sheets || []) {
      remember(s.properties);
      for (const c of s.charts || []) chartIds.add(c.chartId);
      out.set(s.properties.title, { sheetId: s.properties.sheetId, created: false, merges: s.merges || [] });
    }
    const missing = names.filter((n) => !out.has(n));
    if (missing.length) {
      const res = await call("POST", ":batchUpdate", {
        requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }))
      });
      missing.forEach((title, i) => {
        const p = res?.replies?.[i]?.addSheet?.properties;
        if (p) remember({ ...p, title });
        out.set(title, { sheetId: p ? p.sheetId : null, created: true, merges: [] });
      });
    }
    return Object.assign(new Map(names.map((n) => [n, out.get(n)])), { chartIds });
  }

  const letters = (n) => { let s = ""; for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

  /* Replaces the content of the columns the sync writes (A up to the last column of `rows`) with `rows` (an array of arrays, header first).
     Columns to the right of that area, such as ones the organisers add for their own notes, are left as they are. */
  async function replaceTab(name, rows) {
    const width = widthOf(rows);
    await fit([{ name, rows }]);
    await call("POST", "/values:batchClear", { ranges: [`${quote(name)}!A:${letters(width)}`] });
    if (!rows.length) return;
    await call("POST", "/values:batchUpdate", {
      valueInputOption: "RAW",
      data: [{ range: `${quote(name)}!A1`, majorDimension: "ROWS", values: rows }]
    });
  }

  /* Several tabs in two calls: one batchClear for all areas, one batchUpdate (RAW) for all values. Same rules as replaceTab. */
  async function writeTabs(tabs) {
    const live = tabs.filter((t) => t.rows.length);
    if (!tabs.length) return;
    await fit(tabs);
    await call("POST", "/values:batchClear", { ranges: tabs.map((t) => `${quote(t.name)}!A:${letters(widthOf(t.rows))}`) });
    if (!live.length) return;
    await call("POST", "/values:batchUpdate", {
      valueInputOption: "RAW",
      data: live.map((t) => ({ range: `${quote(t.name)}!A1`, majorDimension: "ROWS", values: t.rows }))
    });
  }

  /* Values of an A1 range (rows of cells); an empty range gives []. */
  async function readValues(range) {
    const res = await call("GET", `/values/${encodeURIComponent(range)}?majorDimension=ROWS`);
    return res.values || [];
  }

  /* Formatting, charts and tab properties: one spreadsheets.batchUpdate with the given requests. */
  async function batchUpdate(requests) {
    if (!requests.length) return;
    await call("POST", ":batchUpdate", { requests });
  }

  return { ensureTabs, fit, replaceTab, writeTabs, readValues, batchUpdate, quote };
}
