/* Scans made on this device. They are written down first and sent when there is signal, so a gate never waits for the network. */
import { useSyncExternalStore } from "react";
import type { Checkpoint, Roster, ScanInput } from "../../../shared/types.ts";
import { get, now, send } from "../lib/api.ts";

const KEY = "il27.oc.scans", DEVICE = "il27.oc.device", LIST = "il27.oc.roster.", SENT = "il27.oc.sent";
const read = <T,>(k: string, none: T): T => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? none; } catch { return none; } };
let waiting = read<ScanInput[]>(KEY, []), refused: { id: string; reason: string }[] = [], failed = false, snap = { waiting, refused, failed };
/* Accepted scans stay here until a list that was asked for after them arrives, so a second scan in between still says "Already here". */
interface Sent { id: string; checkpoint: string; personId: string; at: number }
let sent = read<Sent[]>(SENT, []);
const keep = (l: Sent[]) => { sent = l; try { localStorage.setItem(SENT, JSON.stringify(l)); } catch { /* kept while the app is open */ } };
const listeners = new Set<() => void>();
const set = (w: ScanInput[]) => { waiting = w; localStorage.setItem(KEY, JSON.stringify(w)); tell(); };
const tell = () => { snap = { waiting, refused, failed }; listeners.forEach((l) => l()); };
export const useScans = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snap);
export const unsent = () => waiting.length;
export function device(): string { let d = localStorage.getItem(DEVICE); if (!d) { d = `Phone ${Math.random().toString(36).slice(2, 6).toUpperCase()}`; localStorage.setItem(DEVICE, d); } return d; }

/* The sound of a scan must be recorded even when storage is full: the caller hears about it. */
export function record(s: Omit<ScanInput, "id" | "at" | "device">): boolean {
  try { set([...waiting, { ...s, id: crypto.randomUUID(), at: now(), device: device() }]); } catch { return false; }
  void flush(); return true;
}
let busy = false;
export async function flush() {
  if (busy || !waiting.length) return;
  busy = true;
  try {
    while (waiting.length) {
      const part = waiting.slice(0, 100), r = await send<{ results: { id: string; status: string; reason?: string }[] }>("POST", "/oc/scans", { scans: part });
      refused = [...refused, ...r.results.filter((x) => x.status === "refused" || x.status === "not_admitted").map((x) => ({ id: x.id, reason: x.reason ?? "Not on the list. The door lead decides." }))].slice(-20); failed = false;
      const no = new Set(r.results.filter((x) => x.status === "refused" || x.status === "not_admitted").map((x) => x.id));
      keep([...sent, ...part.filter((p) => !no.has(p.id)).map(({ id, checkpoint, personId, at }) => ({ id, checkpoint, personId, at }))]);
      set(waiting.filter((w) => !part.some((p) => p.id === w.id)));
    }
  } catch { failed = true; tell(); } finally { busy = false; }
}
setInterval(() => void flush(), 8_000); addEventListener("online", () => void flush());

export const savedRoster = (cp: string) => read<Roster | null>(LIST + cp, null);
export async function loadRoster(cp: string): Promise<Roster> {
  const before = new Set(sent.filter((x) => x.checkpoint === cp).map((x) => x.id)), r = await get<Roster>(`/oc/roster/${encodeURIComponent(cp)}`);
  try { localStorage.setItem(LIST + cp, JSON.stringify(r)); }
  catch { for (const k of Object.keys(localStorage)) if (k.startsWith(LIST) && k !== LIST + cp) localStorage.removeItem(k); try { localStorage.setItem(LIST + cp, JSON.stringify(r)); } catch { /* works while the screen is open */ } }
  if (before.size) keep(sent.filter((x) => !before.has(x.id)));
  return r;
}
export const savedGates = () => read<Checkpoint[]>("il27.oc.gates", []);
export async function loadGates() { const r = await get<{ checkpoints: Checkpoint[] }>("/oc/checkpoints"); localStorage.setItem("il27.oc.gates", JSON.stringify(r.checkpoints)); return r.checkpoints; }
/* What was scanned here and is not in the downloaded list yet, with the first time of each person. */
export const doneHere = (cp: string) => { const m = new Map<string, number>(); for (const w of [...sent, ...waiting]) if (w.checkpoint === cp) m.set(w.personId, Math.min(w.at, m.get(w.personId) ?? Infinity)); return m; };
