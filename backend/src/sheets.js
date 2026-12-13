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

  /* Makes sure each named tab exists, creating missing ones with the header row frozen. */
  async function ensureTabs(names) {
    const meta = await call("GET", "?fields=sheets.properties.title");
    const have = new Set((meta.sheets || []).map((s) => s.properties.title));
    const missing = names.filter((n) => !have.has(n));
    if (!missing.length) return;
    await call("POST", ":batchUpdate", {
      requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }))
    });
  }

  const letters = (n) => { let s = ""; for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

  /* Replaces the content of the columns the sync writes (A up to the last column of `rows`) with `rows` (an array of arrays, header first).
     Columns to the right of that area, such as ones the organisers add for their own notes, are left as they are. */
  async function replaceTab(name, rows) {
    const width = Math.max(1, ...rows.map((r) => r.length));
    await call("POST", "/values:batchClear", { ranges: [`${quote(name)}!A:${letters(width)}`] });
    if (!rows.length) return;
    await call("POST", "/values:batchUpdate", {
      valueInputOption: "RAW",
      data: [{ range: `${quote(name)}!A1`, majorDimension: "ROWS", values: rows }]
    });
  }

  return { ensureTabs, replaceTab };
}
