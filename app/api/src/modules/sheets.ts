/* The app and a Google spreadsheet, side by side (design/app/SCOPE.md section 3). Per cell: one side changed, it wins; both changed, a person decides. */
import crypto from "node:crypto";
import type { Db, Q } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, route, uuid, type Route } from "../platform/http.ts";
import type { Block, SheetsClient } from "../platform/google-sheets.ts";
import { SheetsError } from "../platform/google-sheets.ts";
import { logError } from "../platform/log.ts";
import { anyDuty, audit } from "./oc.ts";
import { agenda, LIVE, liveTabs, sharedTabs, toSession, type Cells, type Field, type Tab } from "./sheet-tabs.ts";
import { dayOf, timeOf } from "../../../shared/conference.ts";
import type { SheetDraft, SheetStatus } from "../../../shared/oc.ts";

const ID = "ID", SYNC = "Sync", INFO = "About this file", MANY = 20;
const REMOVED = "Removed", ROW = "Row";
interface Paused { reason: string; people: number; kind: "changes" | "missing"; hash: string; cells: { id: string; key: string; value: string }[]; missing: string[] }
/* What the sheet must still look like just before writing, so that a cell somebody edits meanwhile is never overwritten. */
interface Write { row: number; col: number; value: string; was: string; idCell: string; id: string; key: string | null }
interface Outcome { writes: Write[]; append: { id: string; cells: Cells; values: string[] }[]; from: number; idCol: number; rows: number; drafts: { row: number; id: string; cells: Cells }[]; header: string[] | null; problem: string | null }

const hash = (v: unknown) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
const clean = (v: string | undefined) => (v ?? "").trim();
const people = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;

export interface SheetSync { url: string; tabs: Tab[]; run: (now: number) => Promise<boolean> }

export function createSheetSync(db: Db, client: SheetsClient): SheetSync {
  const tabs = sharedTabs(db);

  /* One shared tab: compare, apply what the sheet changed, and say what to write back. Everything the app stores happens in one transaction. */
  async function merge(q: Q, tab: Tab, grid: string[][], now: number): Promise<Outcome> {
    const app = await tab.load(q), edit = tab.fields.filter((f) => !f.show);
    const out: Outcome = { writes: [], append: [], from: Math.max(grid.length, 1), idCol: 0, rows: app.size, drafts: [], header: null, problem: null };
    const labels = [ID, ...tab.fields.map((f) => f.label), SYNC];
    if (!grid.some((r) => r.some(clean))) { out.header = labels; grid = [labels]; out.from = 1; }
    const head = grid[0].map(clean), col = (label: string) => head.indexOf(label), lost = labels.filter((l) => col(l) < 0), twice = labels.filter((l) => head.indexOf(l) !== head.lastIndexOf(l));
    if (lost.length || twice.length) { out.problem = lost.length ? `The column ${lost.map((l) => `"${l}"`).join(", ")} is missing in the first row.` : `The column "${twice[0]}" is there twice.`; return out; }
    out.idCol = col(ID);

    const base = new Map((await q.query("SELECT row_id, base, draft, is_new FROM sheet_rows WHERE tab=$1", [tab.name])).rows.map((r) => [r.row_id as string, r]));
    const learned = new Map<string, Cells>(), learn = (id: string, key: string, v: string) => { const c = learned.get(id) ?? {}; c[key] = v; learned.set(id, c); };
    const status = new Map<number, string>(), changed = new Map<string, Cells>(), rowOf = new Map<string, number>(), news: { row: number; cells: Cells }[] = [], raw = new Map<string, string>();
    const drafts = new Map<string, Cells>(), conflicts: { id: string; key: string; label: string; field: string; app: string; sheet: string }[] = [];
    const put = (row: number, field: Field | null, value: string, id: string) => {
      const c = field ? col(field.label) : col(SYNC), was = clean(grid[row]?.[c]);
      if (was !== value) out.writes.push({ row, col: c, value, was, idCell: clean(grid[row]?.[out.idCol]), id, key: field && !field.show ? field.key : null });
    };
    const read = (f: Field, v: string): { v: string } | { error: string } => {
      try { return { v: f.read ? f.read(v) : v }; } catch (e) { if (e instanceof HttpError) return { error: e.message }; throw e; }
    };

    for (let row = 1; row < grid.length; row++) {
      const cell = (label: string) => clean(grid[row][col(label)]), id = cell(ID);
      if (!id) {
        if (!edit.some((f) => cell(f.label))) { put(row, null, "", ""); continue; }
        const cells: Cells = {}, wrong: string[] = [];
        for (const f of edit) { const r = read(f, cell(f.label)); if ("error" in r) wrong.push(r.error); else cells[f.key] = r.v; }
        if (!tab.create) status.set(row, tab.newRow ?? "New rows are not possible here.");
        else if (wrong.length) status.set(row, `Not added yet. ${wrong.join(" ")}`);
        else news.push({ row, cells });
        continue;
      }
      if (rowOf.has(id)) { status.set(row, "This ID is used twice. Empty the ID to make a new row."); continue; }
      rowOf.set(id, row);
      const mine = app.get(id), known = base.get(id);
      if (!mine && !known?.is_new) { status.set(row, "This row is not in the app any more. You can delete it."); continue; }
      const notes: string[] = [];
      for (const f of tab.fields) {
        const theirs = cell(f.label);
        if (f.show) { if (mine) put(row, f, mine[f.key], id); continue; }
        const r = read(f, theirs), v = "v" in r ? r.v : theirs;
        if (!mine) { if ("error" in r) notes.push(r.error); drafts.set(id, { ...drafts.get(id), [f.key]: v }); continue; }
        const ours = mine[f.key], agreed = known?.base[f.key] as string | undefined;
        if (theirs === ours || v === ours) { learn(id, f.key, ours); put(row, f, ours, id); }
        else if (agreed !== undefined && (theirs === agreed || v === agreed)) put(row, f, ours, id);
        else if (agreed === ours) {
          if ("error" in r) notes.push(r.error);
          else { changed.set(id, { ...changed.get(id), [f.key]: v }); raw.set(`${id}|${f.key}`, theirs); }
        } else {
          conflicts.push({ id, key: f.key, label: tab.title(mine), field: f.label, app: ours, sheet: theirs });
          notes.push(`Changed in both places: the app has "${ours}" for ${f.label}. Choose one in the app.`);
        }
      }
      status.set(row, notes.join(" "));
    }

    /* A row the app wrote before and that is gone now. */
    const missing = [...base].filter(([id, b]) => !b.is_new && app.has(id) && !rowOf.has(id)).map(([id]) => id);
    const pending = [...changed].flatMap(([id, c]) => Object.entries(c).map(([key, value]) => ({ id, key, value }))), big = changed.size + news.length;
    const mark = hash([pending, news.map((x) => x.cells)]);
    const saved = (await q.query("SELECT accepted FROM sheet_tabs WHERE tab=$1", [tab.name])).rows[0];
    let paused: Paused | null = null;
    if (missing.length > MANY) paused = { reason: `${people(missing.length)} disappeared from the sheet`, people: missing.length, kind: "missing", hash: "", cells: [], missing };
    else if (!tab.draft && big > MANY && saved?.accepted !== mark) paused = { reason: `${people(big)} changed at once, which is often a sort or paste mistake`, people: big, kind: "changes", hash: mark, cells: pending, missing: [] };
    await q.query(`INSERT INTO sheet_tabs (tab, rows, last_at, paused) VALUES ($1,$2,$3,$4) ON CONFLICT (tab) DO UPDATE SET rows=$2, last_at=$3, paused=$4${paused ? "" : ", accepted=NULL"}`,
      [tab.name, app.size, new Date(now), paused ? JSON.stringify(paused) : null]);
    /* Until a person has looked, a paused tab is left exactly as it is, on both sides. */
    if (paused) { out.writes = []; return out; }

    for (const id of missing) conflicts.push({ id, key: ROW, label: tab.title(app.get(id)!), field: ROW, app: "In the app", sheet: REMOVED });
    const say = (id: string, text: string) => { const row = rowOf.get(id)!; status.set(row, [status.get(row), text].filter(Boolean).join(" ")); };
    /* A refused row leaves no trace in the database. */
    const attempt = async <T>(run: () => Promise<T>): Promise<{ v: T } | { error: string }> => {
      await q.query("SAVEPOINT one_row");
      try { const v = await run(); await q.query("RELEASE SAVEPOINT one_row"); return { v }; }
      catch (e) { if (!(e instanceof HttpError)) throw e; await q.query("ROLLBACK TO SAVEPOINT one_row"); return { error: e.message }; }
    };

    const refused = tab.check && changed.size ? await tab.check(q, changed, app) : new Map<string, string>();
    for (const [id, cells] of changed) {
      const keys = Object.keys(cells), no = refused.get(id);
      const r = no ? { error: no } : await attempt(() => tab.apply(q, id, { ...app.get(id)!, ...cells }, keys, now));
      if (tab.draft && !("error" in r)) { drafts.set(id, cells); continue; }
      if ("error" in r) { say(id, `Not applied. ${r.error}`); continue; }
      for (const f of edit) if (keys.includes(f.key)) { learn(id, f.key, cells[f.key]); put(rowOf.get(id)!, f, f.input ? "" : cells[f.key], id); }
    }
    for (const [id, cells] of drafts) {
      if (app.has(id)) { say(id, "Waits for Publish in the app."); continue; }
      if (status.get(rowOf.get(id)!)) { drafts.delete(id); continue; }
      const r = await attempt(() => tab.apply(q, id, cells, [], now));
      if ("error" in r) { drafts.delete(id); say(id, r.error); } else say(id, "New. Waits for Publish in the app.");
    }

    /* New rows. A row equal to one the app has and the sheet lacks is that row: an earlier exchange stored it but could not write the ID. */
    const loose = new Map([...app].filter(([id]) => !rowOf.has(id) && !base.has(id)));
    for (const n of news) {
      const same = [...loose].find(([, c]) => edit.every((f) => c[f.key] === n.cells[f.key]));
      if (same) loose.delete(same[0]);
      const r = same ? { v: same[0] } : await attempt(() => tab.create!(q, n.cells, now));
      if ("error" in r) { status.set(n.row, `Not added yet. ${r.error}`); continue; }
      rowOf.set(r.v, n.row);
      if (tab.draft && !same) out.drafts.push({ row: n.row, id: r.v, cells: n.cells });
      out.writes.push({ row: n.row, col: out.idCol, value: r.v, was: "", idCell: "", id: r.v, key: null });
      for (const f of edit) { const c = col(f.label); out.writes.push({ row: n.row, col: c, value: n.cells[f.key], was: clean(grid[n.row][c]), idCell: "", id: r.v, key: f.key }); }
      status.set(n.row, tab.draft && !same ? "New. Waits for Publish in the app." : "");
    }

    for (const [row, text] of status) put(row, null, text, "");
    const width = Math.max(head.length, ...labels.map((l) => col(l) + 1));
    for (const [id, c] of app) {
      if (rowOf.has(id) || base.has(id)) continue;
      const values = Array<string>(width).fill("");
      values[out.idCol] = id;
      for (const f of tab.fields) values[col(f.label)] = c[f.key];
      out.append.push({ id, cells: Object.fromEntries(edit.map((f) => [f.key, c[f.key]])), values });
    }

    for (const [id, c] of learned) await q.query("INSERT INTO sheet_rows (tab, row_id, base) VALUES ($1,$2,$3) ON CONFLICT (tab, row_id) DO UPDATE SET base = sheet_rows.base || $3, is_new = false", [tab.name, id, JSON.stringify(c)]);
    if (tab.draft) {
      await q.query("UPDATE sheet_rows SET draft=NULL WHERE tab=$1 AND draft IS NOT NULL AND row_id <> ALL($2)", [tab.name, [...drafts.keys()]]);
      for (const [id, c] of drafts) await q.query("UPDATE sheet_rows SET draft=$3 WHERE tab=$1 AND row_id=$2", [tab.name, id, JSON.stringify(c)]);
    }
    /* Rows that neither side has any more. */
    await q.query("DELETE FROM sheet_rows WHERE tab=$1 AND row_id <> ALL($2)", [tab.name, [...new Set([...app.keys(), ...rowOf.keys()])]]);
    await q.query("DELETE FROM sheet_conflicts WHERE tab=$1 AND row_id || '|' || field <> ALL($2)", [tab.name, conflicts.map((c) => `${c.id}|${c.key}`)]);
    for (const c of conflicts) await q.query("INSERT INTO sheet_conflicts (tab, row_id, label, field, app, sheet, at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tab, row_id, field) DO UPDATE SET label=$3, app=$5, sheet=$6",
      [tab.name, c.id, c.label, c.key, c.app, c.sheet, new Date(now)]);
    return out;
  }

  /* Writes back, but only to cells that still look the way they were read; the rest waits for the next exchange. */
  async function writeBack(results: { tab: Tab; o: Outcome }[]) {
    const busy = results.filter(({ o }) => o.writes.length || o.append.length || o.header);
    if (!busy.length) return;
    const fresh = await client.read(busy.map((b) => b.tab.name)), blocks: Block[] = [], done: { tab: string; id: string; cells: Cells; draft: boolean }[] = [];
    busy.forEach(({ tab, o }, i) => {
      const grid = fresh[i], at = (row: number, c: number) => clean(grid[row]?.[c]), name = tab.name;
      if (o.header) { if (grid.some((r) => r.some(clean))) return; blocks.push({ tab: name, row: 0, col: 0, values: [o.header] }); }
      const rows = new Map<number, Write[]>();
      for (const w of o.writes) rows.set(w.row, [...(rows.get(w.row) ?? []), w]);
      for (const [row, list] of rows) {
        if (at(row, o.idCol) !== list[0].idCell) continue;
        const newRow = !list[0].idCell && list.some((w) => w.col === o.idCol);
        /* A new row is adopted as a whole or not at all. */
        if (newRow && list.some((w) => at(row, w.col) !== w.was)) continue;
        const good = list.filter((w) => at(row, w.col) === w.was), cells: Cells = {};
        for (const w of good) { if (w.value !== w.was) blocks.push({ tab: name, row, col: w.col, values: [[w.value]] }); if (w.key) cells[w.key] = w.value; }
        const id = good.find((w) => w.key || w.col === o.idCol)?.id, draft = o.drafts.find((d) => d.row === row);
        if (id) done.push(draft ? { tab: name, id, cells: draft.cells, draft: true } : { tab: name, id, cells, draft: false });
      }
      if (o.append.length && grid.length <= o.from) {
        blocks.push({ tab: name, row: o.from, col: 0, values: o.append.map((a) => a.values) });
        for (const a of o.append) done.push({ tab: name, id: a.id, cells: a.cells, draft: false });
      }
    });
    await client.write(blocks);
    await db.tx(async (q) => {
      for (const d of done) await q.query(d.draft ? "INSERT INTO sheet_rows (tab, row_id, draft, is_new) VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING"
        : "INSERT INTO sheet_rows (tab, row_id, base) VALUES ($1,$2,$3) ON CONFLICT (tab, row_id) DO UPDATE SET base = sheet_rows.base || $3", [d.tab, d.id, JSON.stringify(d.cells)]);
    });
  }

  async function writeLive(now: number, notes: [string, string][]) {
    const live = await liveTabs(db), seen = new Map((await db.query("SELECT tab, rows, written FROM sheet_tabs")).rows.map((r) => [r.tab as string, r]));
    const fresh = live.filter((t) => seen.get(t.name)?.written !== hash(t.rows));
    const pad = (rows: string[][], old: number) => { const w = Math.max(...rows.map((r) => r.length)); return Array.from({ length: Math.max(rows.length, old + 1) }, (_, i) => Array.from({ length: w }, (_, j) => rows[i]?.[j] ?? "")); };
    const info = [["The app and this file show the same data."], [`Last exchange: ${dayOf(now)} ${timeOf(now)}`], [""], ["Tab", "How it works"], ...notes, ...live.map((t) => [t.name, "The app writes this tab. Edits here are replaced."]), [""],
      ["Change a cell in a shared tab and the app has it within a minute. The Sync column says why a change was not taken."], ["To add a row, leave the ID empty. Deleting a row here never deletes it in the app."], ["You may add your own columns to the right and your own tabs."]];
    await client.write([...fresh.map((t) => ({ tab: t.name, row: 0, col: 0, values: pad(t.rows, seen.get(t.name)?.rows ?? 0) })), { tab: INFO, row: 0, col: 0, values: pad(info, info.length + 2) }]);
    for (const t of live) await db.query("INSERT INTO sheet_tabs (tab, rows, last_at, written) VALUES ($1,$2,$3,$4) ON CONFLICT (tab) DO UPDATE SET rows=$2, last_at=$3, written=$4", [t.name, t.rows.length - 1, new Date(now), hash(t.rows)]);
  }

  /* False when another copy is exchanging right now. A failure is kept for the console and thrown. */
  async function run(now: number): Promise<boolean> {
    return db.tx(async (own) => {
      if (!(await own.query("SELECT pg_try_advisory_xact_lock(hashtext('app:sheets:' || current_schema())) AS ok")).rows[0].ok) return false;
      try {
        await client.ensure([{ name: INFO, live: true }, ...tabs.map((t) => ({ name: t.name, live: false })), ...LIVE.map((name) => ({ name, live: true }))]);
        const grids = await client.read(tabs.map((t) => t.name)), results: { tab: Tab; o: Outcome }[] = [], problems: string[] = [];
        for (const [i, tab] of tabs.entries()) {
          /* One tab with a surprise must not stop the others. */
          try {
            const o = await db.tx((q) => merge(q, tab, grids[i], now));
            if (o.problem) problems.push(`${tab.name}: ${o.problem}`);
            results.push({ tab, o });
          } catch (e) { logError("sheet_tab_failed", e, { tab: tab.name }); problems.push(`${tab.name}: this tab could not be read. The others are up to date.`); }
        }
        await writeBack(results);
        await writeLive(now, tabs.map((t) => [t.name, problems.find((p) => p.startsWith(`${t.name}:`)) ?? (t.draft ? "Edit here or in the app. Changes from here wait for Publish in the app." : "Edit here or in the app.")]));
        await db.query("INSERT INTO sheet_state VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET last_at=$1, last_error=$2", [new Date(now), problems.join(" ") || null]);
      } catch (e) {
        await db.query("INSERT INTO sheet_state VALUES (1,NULL,$1) ON CONFLICT (id) DO UPDATE SET last_error=$1", [e instanceof SheetsError ? e.message : "The exchange failed. The next one tries again."]);
        throw e;
      }
      return true;
    });
  }
  return { url: client.url, tabs, run };
}

/* What the sheet proposes for the agenda and nobody has published yet, as the complete agenda the import route takes. */
export async function agendaDraft(q: Q): Promise<SheetDraft> {
  /* The version first: when somebody publishes in between, this proposal is refused as stale instead of undoing their change. */
  const version = (await q.query("SELECT coalesce(max(version),0) AS v FROM agenda_versions")).rows[0].v as number;
  const app = await agenda.load(q), rows = (await q.query("SELECT row_id, draft, is_new FROM sheet_rows WHERE tab=$1 AND draft IS NOT NULL ORDER BY row_id", [agenda.name])).rows;
  const next = new Map([...app].map(([id, c]) => [id, { ...c }])), changes: SheetDraft["changes"] = [];
  for (const r of rows) {
    const mine = app.get(r.row_id), diff = agenda.fields.filter((f) => r.draft[f.key] !== undefined && r.draft[f.key] !== mine?.[f.key]);
    if (!diff.length || (!mine && !r.is_new)) continue;
    next.set(r.row_id, { ...mine, ...r.draft });
    changes.push({ id: r.row_id, title: next.get(r.row_id)!.title, isNew: !mine, fields: mine ? diff.map((f) => ({ label: f.label, from: mine[f.key], to: r.draft[f.key] })) : [] });
  }
  return { version, changes, items: changes.length ? [...next].map(([id, c]) => toSession(id, c)) : [] };
}

export function sheetRoutes(db: Db, auth: Auth, sync: SheetSync | null): Route[] {
  const names = sync?.tabs.map((t) => t.name) ?? [];
  const agree = (q: Q, tab: string, id: string, key: string, value: string) =>
    q.query("INSERT INTO sheet_rows (tab, row_id, base) VALUES ($1,$2,$3) ON CONFLICT (tab, row_id) DO UPDATE SET base = sheet_rows.base || $3", [tab, id, JSON.stringify({ [key]: value })]);
  /* After a decision the other side should follow at once. A Google failure is on the screen already and does not undo the decision. */
  const follow = async (now: number) => { try { await sync!.run(now); } catch (e) { logError("sheet_sync_failed", e); } };
  const connected = () => { if (!sync) throw new HttpError(409, "The spreadsheet is not connected.", "not_configured"); return sync; };
  const locked = async <T>(run: (q: Q) => Promise<T>) => db.tx(async (q) => { await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sheets:' || current_schema()))"); return run(q); });

  return [
    route("GET", "/oc/sheets", async (r) => {
      await anyDuty(auth, r, ["admin", "logistics"]);
      const state = (await db.query("SELECT * FROM sheet_state")).rows[0], tabs = new Map((await db.query("SELECT * FROM sheet_tabs")).rows.map((t) => [t.tab as string, t]));
      const label = (tab: string, key: string) => sync?.tabs.find((t) => t.name === tab)?.fields.find((f) => f.key === key)?.label ?? key;
      const removal = (name: string) => { const t = sync?.tabs.find((x) => x.name === name); return t?.remove ? null : t?.keep ?? "Remove this in the app."; };
      const body: SheetStatus = {
        configured: !!sync, url: sync?.url ?? null, lastAt: state?.last_at ? +state.last_at : null, lastError: state?.last_error ?? null, drafts: (await agendaDraft(db)).changes.length,
        tabs: sync ? [...names, ...LIVE].map((name) => {
          const t = tabs.get(name), p = t?.paused as Paused | null;
          return { name, direction: names.includes(name) ? "both" : "to_sheet", rows: t?.rows ?? 0, lastAt: t?.last_at ? +t.last_at : null, paused: p ? { reason: p.reason, people: p.people, kind: p.kind } : null };
        }) : [],
        conflicts: (await db.query("SELECT * FROM sheet_conflicts ORDER BY at, tab, label, id")).rows.map((c) => ({ id: c.id, tab: c.tab, row: c.label, field: label(c.tab, c.field), app: c.app, sheet: c.sheet, at: +c.at, locked: c.field === ROW ? removal(c.tab) : null }))
      };
      return { body };
    }),
    route("POST", "/oc/sheets/sync", async (r) => {
      await anyDuty(auth, r, ["admin", "logistics"]);
      let ran: boolean;
      try { ran = await connected().run(r.now); }
      catch (e) { if (e instanceof SheetsError) throw new HttpError(502, e.message, "google"); throw e; }
      if (!ran) throw new HttpError(409, "An exchange is running already. Look again in a moment.", "busy");
      return { body: { ok: true } };
    }),
    /* Choosing a side only moves the agreed value to the other side; the next exchange then sees one change and copies it. */
    route("POST", "/oc/sheets/conflicts/:id", async (r) => {
      const who = await anyDuty(auth, r, ["admin", "logistics"]), id = uuid(r.params[0], "id"), keep = r.body.keep, tabs = connected().tabs;
      if (keep !== "app" && keep !== "sheet") throw bad('"keep" must be app or sheet.');
      await locked(async (q) => {
        const c = (await q.query("DELETE FROM sheet_conflicts WHERE id=$1 RETURNING *", [id])).rows[0];
        if (!c) throw new HttpError(404, "This was settled already.", "not_found");
        const tab = tabs.find((t) => t.name === c.tab)!;
        if (c.field !== ROW) await agree(q, c.tab, c.row_id, c.field, keep === "app" ? c.sheet : c.app);
        else if (keep === "app") await q.query("DELETE FROM sheet_rows WHERE tab=$1 AND row_id=$2", [c.tab, c.row_id]);
        else if (!tab.remove) throw new HttpError(409, tab.keep ?? "Remove this in the app.", "not_possible");
        else await tab.remove(q, c.row_id, r.now);
        await audit(q, who.actor, "sheet_conflict", c.row_id, r.now, { tab: c.tab, field: c.field, keep });
      });
      await follow(r.now);
      return { body: { ok: true } };
    }),
    route("POST", "/oc/sheets/paused", async (r) => {
      const who = await anyDuty(auth, r, ["admin", "logistics"]), take = r.body.take, name = r.body.tab;
      connected();
      if (typeof take !== "boolean") throw bad('"take" must be true or false.');
      await locked(async (q) => {
        const p = (await q.query("SELECT paused FROM sheet_tabs WHERE tab=$1", [name])).rows[0]?.paused as Paused | null;
        if (!p) throw new HttpError(404, "This tab is not paused any more.", "not_found");
        if (p.kind === "missing" && take) throw new HttpError(409, "The app keeps these rows. Put them back, then remove single rows in the app.", "not_possible");
        if (take) await q.query("UPDATE sheet_tabs SET accepted=$2, paused=NULL WHERE tab=$1", [name, p.hash]);
        else {
          for (const c of p.cells) await agree(q, name as string, c.id, c.key, c.value);
          await q.query("DELETE FROM sheet_rows WHERE tab=$1 AND row_id = ANY($2)", [name, p.missing]);
          await q.query("UPDATE sheet_tabs SET paused=NULL WHERE tab=$1", [name]);
        }
        await audit(q, who.actor, "sheet_paused", String(name), r.now, { take, people: p.people });
      });
      await follow(r.now);
      return { body: { ok: true } };
    }),
    route("GET", "/oc/agenda/draft", async (r) => { await auth.duty(r, "agenda"); return { body: await agendaDraft(db) }; }),
    /* The app's agenda stays; the next exchange puts it back into the sheet. */
    route("POST", "/oc/agenda/draft/drop", async (r) => {
      const who = await auth.duty(r, "agenda"), id = r.body.id;
      if (typeof id !== "string") throw bad('"id" is missing.');
      await locked(async (q) => {
        const row = (await q.query("SELECT draft, is_new FROM sheet_rows WHERE tab=$1 AND row_id=$2 AND draft IS NOT NULL FOR UPDATE", [agenda.name, id])).rows[0];
        if (!row) throw new HttpError(404, "This proposal is gone.", "not_found");
        if (row.is_new) await q.query("DELETE FROM sheet_rows WHERE tab=$1 AND row_id=$2", [agenda.name, id]);
        else await q.query("UPDATE sheet_rows SET base = base || draft, draft=NULL WHERE tab=$1 AND row_id=$2", [agenda.name, id]);
        await audit(q, who.actor, "agenda_draft_drop", id, r.now, {});
      });
      if (sync) await follow(r.now);
      return { body: { ok: true } };
    })
  ];
}
