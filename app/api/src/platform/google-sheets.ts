/* The small part of the Google Sheets API the sync needs. Tests use a fake with the same interface. */
import crypto from "node:crypto";

export class SheetsError extends Error {}
export interface Block { tab: string; row: number; col: number; values: string[][] }
export interface SheetsClient {
  url: string;
  /* Creates missing tabs: text format, frozen header, an edit warning on column A or, for `live`, on the whole tab. */
  ensure(tabs: { name: string; live: boolean }[]): Promise<void>;
  /* Shown values of each tab, in the same order. */
  read(names: string[]): Promise<string[][][]>;
  /* All blocks in one request, so either all are written or none. Rows and columns count from 0. Text is never run as a formula. */
  write(blocks: Block[]): Promise<void>;
}

const SCOPE = "https://www.googleapis.com/auth/spreadsheets", TOKEN = "https://oauth2.googleapis.com/token", WAIT = 8000;
const b64 = (v: string) => Buffer.from(v).toString("base64url");
const quote = (name: string) => `'${name.replace(/'/g, "''")}'`;
const letters = (n: number) => { let s = ""; for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

/* The key of a service account as JSON, plain or base64. */
export function readKey(raw: string): { email: string; key: string } {
  let j: { client_email?: string; private_key?: string };
  try { j = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")); } catch { throw new Error("GOOGLE_SHEETS_SA_KEY_JSON is not valid JSON."); }
  if (!j.client_email || !j.private_key) throw new Error("GOOGLE_SHEETS_SA_KEY_JSON needs client_email and private_key.");
  return { email: j.client_email, key: j.private_key.replace(/\\n/g, "\n") };
}

export function createSheetsClient(id: string, account: { email: string; key: string }, get: typeof fetch = fetch): SheetsClient {
  const root = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
  const grids = new Map<string, { id: number; rows: number; cols: number }>();
  let token = "", until = 0;

  const send = async (url: string, init: RequestInit): Promise<any> => {
    let res: Response;
    try { res = await get(url, { ...init, signal: AbortSignal.timeout(WAIT) }); } catch { throw new SheetsError("Google cannot be reached. The app continues and tries again."); }
    if (res.ok) return res.json();
    await res.body?.cancel();
    throw new SheetsError(res.status === 429 ? "Google asks for a pause. The next exchange tries again."
      : [401, 403, 404].includes(res.status) ? "The spreadsheet is gone or no longer shared with the service account." : `Google answered with error ${res.status}.`);
  };
  async function access() {
    if (token && Date.now() < until) return token;
    const iat = Math.floor(Date.now() / 1000), body = `${b64('{"alg":"RS256","typ":"JWT"}')}.${b64(JSON.stringify({ iss: account.email, scope: SCOPE, aud: TOKEN, iat, exp: iat + 3600 }))}`;
    const assertion = `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), account.key).toString("base64url")}`;
    const r = await send(TOKEN, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
    until = Date.now() + (Number(r.expires_in || 0) - 60) * 1000;
    return (token = String(r.access_token));
  }
  const call = async (method: string, path: string, body?: unknown) =>
    send(root + path, { method, headers: { Authorization: `Bearer ${await access()}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const remember = (p: any) => grids.set(p.title, { id: p.sheetId, rows: p.gridProperties?.rowCount ?? 1000, cols: p.gridProperties?.columnCount ?? 26 });

  return {
    url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}`,
    async ensure(tabs) {
      grids.clear();
      for (const s of (await call("GET", "?fields=sheets(properties(sheetId,title,gridProperties))")).sheets ?? []) remember(s.properties);
      const missing = tabs.filter((t) => !grids.has(t.name));
      if (!missing.length) return;
      /* Ids are chosen here so that the tab, its format and its warning are made in one request. */
      const used = new Set([...grids.values()].map((g) => g.id)), requests: unknown[] = [];
      for (const t of missing) {
        let sheetId = crypto.randomInt(1, 2 ** 31 - 1);
        while (used.has(sheetId)) sheetId = crypto.randomInt(1, 2 ** 31 - 1);
        used.add(sheetId);
        const properties = { sheetId, title: t.name, gridProperties: { rowCount: 1000, columnCount: 26, frozenRowCount: 1 } };
        requests.push({ addSheet: { properties } },
          { repeatCell: { range: { sheetId }, cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, fields: "userEnteredFormat.numberFormat" } },
          { repeatCell: { range: { sheetId, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } },
          { addProtectedRange: { protectedRange: { range: t.live ? { sheetId } : { sheetId, endColumnIndex: 1 }, warningOnly: true, description: t.live ? "Written by the app. Edits here are replaced." : "The app finds each row by this ID." } } });
        remember(properties);
      }
      await call("POST", ":batchUpdate", { requests });
    },
    async read(names) {
      if (!names.length) return [];
      const r = await call("GET", `/values:batchGet?majorDimension=ROWS&${names.map((n) => `ranges=${encodeURIComponent(quote(n))}`).join("&")}`);
      return names.map((_, i) => ((r.valueRanges?.[i]?.values ?? []) as unknown[][]).map((row) => row.map((c) => String(c ?? ""))));
    },
    async write(blocks) {
      if (!blocks.length) return;
      const grow = [];
      for (const [name, g] of grids) {
        const own = blocks.filter((b) => b.tab === name);
        const rows = Math.max(g.rows, ...own.map((b) => b.row + b.values.length)), cols = Math.max(g.cols, ...own.map((b) => b.col + Math.max(...b.values.map((v) => v.length))));
        if (rows === g.rows && cols === g.cols) continue;
        grow.push({ updateSheetProperties: { properties: { sheetId: g.id, gridProperties: { rowCount: rows, columnCount: cols } }, fields: "gridProperties.rowCount,gridProperties.columnCount" } });
        grids.set(name, { ...g, rows, cols });
      }
      if (grow.length) await call("POST", ":batchUpdate", { requests: grow });
      await call("POST", "/values:batchUpdate", { valueInputOption: "RAW", data: blocks.map((b) => ({ range: `${quote(b.tab)}!${letters(b.col)}${b.row + 1}`, majorDimension: "ROWS", values: b.values })) });
    }
  };
}
