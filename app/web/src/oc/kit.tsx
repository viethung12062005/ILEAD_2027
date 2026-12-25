/* Pieces only the OC screens use: the woven thread that shows progress, lists with one open entry beside them, and questions before an action. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Duty, Half, Kind } from "../../../shared/types.ts";
import type { Presence } from "../../../shared/oc.ts";
import { ApiError, get, send } from "../lib/api.ts";
import { message, toast, useApp } from "../lib/store.ts";
import { back, go, usePath } from "../lib/router.ts";
import { Button, Dialog, Icon, Link, Offline } from "../ui.tsx";
import { dateLabel, dayOf, timeOf } from "../../../shared/conference.ts";
import { now } from "../lib/api.ts";

export const useMe = () => { const s = useApp(); return s.oc ?? { name: s.boot!.person.name, duties: s.boot!.person.duties }; };
export const can = (duties: Duty[], ...any: Duty[]) => any.some((d) => duties.includes(d));

/* The last answer of every list is shown at once, and read again in the background. */
const kept = new Map<string, unknown>();
export const forgetLists = () => kept.clear();
export interface Load<T> { data: T | undefined; error: string; code: string; reload: () => Promise<void>; put: (v: T) => void }
export function useLoad<T>(path: string | null, every = 0): Load<T> {
  const [data, setData] = useState<T | undefined>(() => (path ? kept.get(path) as T : undefined)), [error, setError] = useState(""), [code, setCode] = useState(""), live = useRef(path), shown = useRef(path);
  live.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try { const v = await get<T>(path); kept.set(path, v); if (live.current === path) { setData(v); setError(""); setCode(""); } }
    catch (e) { if (live.current === path) { setError(message(e)); setCode(e instanceof ApiError ? e.code : ""); } }
  }, [path]);
  useEffect(() => {
    if (shown.current !== path) { shown.current = path; setData(path ? kept.get(path) as T : undefined); setError(""); }
    void reload();
    if (!every) return;
    const id = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, every);
    return () => clearInterval(id);
  }, [path, every, reload]);
  return { data, error, code, reload, put: (v) => { if (path) kept.set(path, v); setData(v); } };
}
/* One write: the button waits, an error is read out, and the lists are read again. */
export function useAct(after?: () => unknown) {
  const [busy, setBusy] = useState(""), on = useRef(false);
  const act = async <T,>(method: string, path: string, body?: unknown, done?: string, key = path): Promise<T | null> => {
    if (on.current) return null;
    on.current = true; setBusy(key);
    try { const r = await send<T>(method, path, body); if (done) toast(done); await after?.(); return r; }
    catch (e) { toast(message(e), true); if (e instanceof ApiError && e.status === 409) await after?.(); return null; }
    finally { on.current = false; setBusy(""); }
  };
  return { act, busy };
}

export function Screen({ title, parent, end, children, wide, className = "" }: { title: string; parent?: string; end?: ReactNode; children: ReactNode; wide?: boolean; className?: string }) {
  useEffect(() => { document.title = `${title} · ILEAD 2027 OC`; }, [title]);
  return <main className={`oc-main ${wide ? "wide" : ""} ${parent ? "pushed" : ""} ${className}`}>
    <header className="bar">{parent && <button className="icon-btn" aria-label="Back" onClick={() => back(parent)}><Icon n="back" /></button>}<h1>{title}</h1>{end && <div className="bar-end">{end}</div>}</header>
    <Offline />{children}</main>;
}
/* A list and one open entry. On a phone the entry is its own screen; on a wide screen both are visible. */
export function Board({ list, one }: { list: ReactNode; one: ReactNode }) { return <div className={`board ${one ? "has-one" : ""}`}><div className="board-list">{list}</div><section className="board-one" aria-live="polite">{one ?? <Quiet />}</section></div>; }
const Quiet = () => <div className="board-quiet"><img src="/art/ribbon.webp" alt="" /><p>Choose an entry on the left.</p></div>;
export function Entry({ to, on, title, sub, end, tone }: { to: string; on?: boolean; title: ReactNode; sub?: ReactNode; end?: ReactNode; tone?: Tone }) {
  return <Link to={to} replace={on} className={`entry ${on ? "on" : ""}`}><i className={`knot-mark ${tone ?? ""}`} /><span className="row-main"><span className="row-title">{title}</span>{sub && <span className="row-sub">{sub}</span>}</span>{end && <span className="row-end">{end}</span>}</Link>;
}
export type Tone = "good" | "soon" | "bad" | "";
export const Say = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`say ${tone}`}>{children}</span>;

/* Progress as weaving: every knot is a part of the people. A full row is a finished band. */
export function Thread({ n, of, label }: { n: number; of: number; label?: string }) {
  const K = 20, full = of > 0 ? n / of : 0, on = n > 0 ? Math.max(1, Math.floor(full * K)) : 0;
  return <svg className={`thread ${full >= 1 ? "full" : ""}`} viewBox={`0 0 ${K * 14} 14`} preserveAspectRatio="none" role="img" aria-label={label ?? `${n} of ${of}`}>
    <path className="weft" d={`M0 7H${K * 14}`} />{Array.from({ length: K }, (_, i) => <path key={i} className={i < on ? "on" : ""} d={`M${i * 14 + 2} 7l5-5 5 5-5 5z`} />)}</svg>;
}
export const Count = ({ n, of, label }: { n: number; of?: number; label: string }) => <div className="count"><p><b>{n}</b>{of !== undefined && <span> of {of}</span>}</p><span>{label}</span>{of !== undefined && <Thread n={n} of={of} label={label} />}</div>;
export const Selvedge = () => <i className="selvedge" aria-hidden="true" />;

export function State({ of, children, empty }: { of: Omit<Load<unknown>, "put">; children: ReactNode; empty?: ReactNode }) {
  if (of.data === undefined) return of.error ? <div className="empty"><p className="empty-title">This could not be opened</p><p>{of.error}</p><Button kind="quiet" onClick={() => void of.reload()}>Try again</Button></div> : <div className="weaving" role="status"><Thread n={1} of={1} label="Opening" /></div>;
  return <>{of.error && <p className="offline" role="status">Showing the last known state. {of.error}</p>}{empty ?? children}</>;
}
export const Nothing = ({ title, children }: { title: string; children?: ReactNode }) => <div className="nothing"><p className="empty-title">{title}</p>{children && <p>{children}</p>}</div>;

/* Asks for a reason, or for one more yes, before something that others will notice. */
export interface Ask { title: string; text?: ReactNode; yes: string; danger?: boolean; reason?: string | boolean; reasons?: string[]; run: (reason: string) => unknown }
export function Asking({ ask, close }: { ask: Ask | null; close: () => void }) {
  const [why, setWhy] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { setWhy(""); }, [ask]);
  return <Dialog open={!!ask} title={ask?.title ?? ""} onClose={close}>{ask && <>
    {ask.text && <p className="lead">{ask.text}</p>}
    {ask.reasons && <div className="cats">{ask.reasons.map((r) => <button key={r} aria-pressed={why === r} onClick={() => setWhy(r)}>{r}</button>)}</div>}
    {ask.reason && <label className="field"><span>{typeof ask.reason === "string" ? ask.reason : "Reason"}</span><input value={why} maxLength={160} onChange={(e) => setWhy(e.target.value)} /></label>}
    <Button kind={ask.danger ? "danger" : "main"} busy={busy} disabled={(!!ask.reason || !!ask.reasons) && why.trim().length < 3} onClick={async () => { setBusy(true); const ok = await ask.run(why.trim()); setBusy(false); if (ok !== null && ok !== false) close(); }}>{ask.yes}</Button></>}
  </Dialog>;
}
export function useAsk() { const [ask, setAsk] = useState<Ask | null>(null); return { ask: setAsk, asking: <Asking ask={ask} close={() => setAsk(null)} /> }; }

export const Search = ({ value, onChange, label, auto }: { value: string; onChange: (v: string) => void; label: string; auto?: boolean }) => <label className="find"><Icon n="search" size={20} /><input type="search" value={value} placeholder={label} aria-label={label} autoFocus={auto} autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} /></label>;
export function Field({ label, value, onChange, type = "text", rows, hint, max = 200, list }: { label: string; value: string; onChange: (v: string) => void; type?: string; rows?: number; hint?: string; max?: number; list?: [string, string][] }) {
  return <label className="field"><span>{label}</span>{list ? <select value={value} onChange={(e) => onChange(e.target.value)}>{list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : rows ? <textarea rows={rows} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} /> : <input type={type} inputMode={type === "number" ? "numeric" : undefined} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />}{hint && <small>{hint}</small>}</label>;
}
/* Search without accents: "Hien" finds "Hiền", "Duc" finds "Đức". */
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
export const matches = (q: string, ...s: (string | null | undefined)[]) => { const all = plain(s.filter(Boolean).join(" ")); return plain(q).split(/\s+/).filter(Boolean).every((w) => all.includes(w)); };

export const KINDS: Record<Kind, string> = { delegate: "Delegate", idg: "International guest", night: "Celebration Night only", faci: "Facilitator", oc: "OC" };
export const HALVES: Record<string, string> = { half1: "First half", half2: "Second half" };
export const stay = (half: Half) => (half ? HALVES[half] : "Full conference");
export const PRESENCE: Record<Presence, [string, Tone]> = { expected: ["Not here yet", ""], here: ["Here", "good"], away: ["Away", "soon"], left: ["Left", ""] };
export const when = (ms: number) => (dayOf(ms) === dayOf(now()) ? timeOf(ms) : `${dateLabel(ms)}, ${timeOf(ms)}`);
export function ago(ms: number, t: number) { const m = Math.max(0, Math.floor((t - ms) / 60_000)); return m < 1 ? "now" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`; }
export const vnd = (n: number) => `${new Intl.NumberFormat("en-US").format(n)} VND`;
/* Conference time in inputs, whatever zone the computer is in. */
export const toInput = (ms: number | null) => (ms ? new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16) : "");
export const fromInput = (s: string) => (s ? Date.parse(`${s}:00+07:00`) : NaN);
export async function copy(text: string, done = "Copied") { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast("Copying is not allowed here. Select the text instead.", true); } }
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* Reads a table pasted from Google Sheets, or a CSV file. The first line names the columns. */
export function table(text: string): Record<string, string>[] {
  const sep = text.split("\n", 1)[0].includes("\t") ? "\t" : ",", rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows.at(-1)!.push(cell.trim()); cell = ""; }
    else if (c === "\n") { rows.at(-1)!.push(cell.trim()); cell = ""; rows.push([]); }
    else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  const [head, ...rest] = rows.filter((r) => r.some(Boolean));
  if (!head) return [];
  const names = head.map((h) => plain(h).replace(/[^a-z0-9]+(.)?/g, (_, x: string | undefined) => (x ? x.toUpperCase() : "")));
  return rest.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ""])));
}
export function PasteTable({ columns, onRows }: { columns: string; onRows: (rows: Record<string, string>[]) => void }) {
  const [text, setText] = useState("");
  const take = (v: string) => { setText(v); onRows(table(v)); };
  return <><p className="hint">Copy the cells in Google Sheets with the heading row, and paste them here. Columns: {columns}.</p>
    <label className="field"><span>Cells from the sheet</span><textarea className="mono" rows={7} value={text} onChange={(e) => take(e.target.value)} /></label>
    <label className="text-link file">Or choose a CSV file<input type="file" accept=".csv,text/csv,text/tab-separated-values" onChange={async (e) => { const f = e.target.files?.[0]; if (f) take(await f.text()); }} /></label></>;
}
/* Follows an id in the path: /oc/rooms/<id>. */
export const useId = () => { const p = usePath().split("/"); try { return decodeURIComponent(p[3] ?? ""); } catch { return ""; } };
export const open = (area: string, id?: string) => go(id ? `/oc/${area}/${encodeURIComponent(id)}` : `/oc/${area}`);
