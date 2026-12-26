/* Rules without any browser object, so the API tests can check them. */
import type { Bootstrap, Variant } from "../../../shared/types.ts";
import type { ChatBrief, ChatMessage } from "../../../shared/chat.ts";
import { dayOf } from "../../../shared/conference.ts";
import { defaultFlags } from "../../../shared/flags.ts";

export interface Pending { id: string; key: string; method: "PUT" | "POST" | "DELETE"; path: string; body: unknown; label: string }
/* A version of an experiment that this phone showed. Kept after sending, so one day counts once. */
export interface Shown { id: string; variant: Variant; at: number; sent: boolean }
export interface Saved { boot: Bootstrap | null; etag: string | null; at: number; outbox: Pending[]; seen: Shown[]; person: string | null; app: string }
export interface SavedOutbox { person: string | null; outbox: Pending[] }

const LISTS = ["items", "groups", "breakfast", "messages", "threads", "feedbackSent", "requests", "changes", "contacts"] as const;
const list = <T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): T[] =>
  (Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object" && ok(x as Record<string, unknown>)) : []) as T[];
const isPending = (p: Record<string, unknown>) =>
  typeof p.id === "string" && typeof p.key === "string" && typeof p.path === "string" && (p.method === "PUT" || p.method === "POST" || p.method === "DELETE");

/* A copy written by an older or newer build: unknown fields stay, missing ones get a default, unsent work is never lost. */
export function parseSaved(raw: string | null, app: string): Saved | null {
  let v: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { v = JSON.parse(raw || "null"); } catch { return null; }
  if (!v || typeof v !== "object") return null;
  const b = v.boot && typeof v.boot === "object" && typeof v.boot.person?.id === "string" && Array.isArray(v.boot.items) ? v.boot : null;
  const boot = b && { ...b, ...Object.fromEntries(LISTS.map((k) => [k, Array.isArray(b[k]) ? b[k] : []])), flags: { ...defaultFlags(), ...b.flags }, experiments: { ...b.experiments } } as Bootstrap;
  return {
    boot,
    /* Another build asks for everything again. */
    etag: boot && v.app === app && typeof v.etag === "string" ? v.etag : null,
    at: typeof v.at === "number" ? v.at : 0,
    outbox: list<Pending>(v.outbox, isPending),
    seen: list<Shown>(v.seen, (s) => typeof s.id === "string" && typeof s.at === "number" && (s.variant === "a" || s.variant === "b")),
    person: typeof v.person === "string" ? v.person : boot?.person.id ?? null,
    app
  };
}

/* The separate outbox copy written right after a tap. Valid only when it carries an outbox array. */
export function parseOutbox(raw: string | null): SavedOutbox | null {
  let v: Record<string, unknown>;
  try { v = JSON.parse(raw || "null"); } catch { return null; }
  if (!v || typeof v !== "object" || !Array.isArray(v.outbox)) return null;
  return { person: typeof v.person === "string" ? v.person : null, outbox: list<Pending>(v.outbox, isPending) };
}

/* Combines the big copy with the separate outbox key. The new key wins when valid, otherwise the old outbox stays. */
export function readSaved(rawMe: string | null, rawOutbox: string | null, app: string): Saved | null {
  const base = parseSaved(rawMe, app), box = parseOutbox(rawOutbox);
  if (!base) return box ? { boot: null, etag: null, at: 0, outbox: box.outbox, seen: [], person: box.person, app } : null;
  return box ? { ...base, outbox: box.outbox, person: box.person ?? base.person } : base;
}

export const NO_CONNECTION = "No connection. Check your signal and try again.";
const NO_ANSWER = "The server did not answer. Try again in a moment.";
/* Null when the answer is good. An answer that is not from our API (login or check page of the network) counts as no connection, unless the status says to come again.
   "between": something refused this one request, so other requests may still pass. */
export function failure(status: number, ok: boolean, data: unknown): { status: number; code: string; message: string } | null {
  if (ok && data !== null) return null;
  const d = data as { error?: unknown; message?: unknown } | null;
  if (!ok && typeof d?.error === "string") return { status, code: d.error, message: typeof d.message === "string" ? d.message : NO_ANSWER };
  if (status >= 500 || status === 429) return { status, code: "server", message: NO_ANSWER };
  return { status: 0, code: status >= 400 ? "between" : "offline", message: NO_CONNECTION };
}

/* Waiting times. `random` is 0 to 1, so that the phones of a hall do not come back together. */
const spread = (ms: number, random: number) => ms * (0.5 + random / 2);
export const retryWait = (tries: number, random: number) => spread(Math.min(30_000, 2000 * 2 ** tries), random);
export const streamWait = (tries: number, random: number) => (tries ? spread(Math.min(15_000, 2000 * 2 ** tries), random) : random * 5000);
export const stuckWait = (tries: number, random: number) => spread(Math.min(60_000, 12_000 * 2 ** tries), random);
export const lookWait = (usual: number, fails: number, random: number) => (fails ? spread(Math.min(30_000, usual * 2 ** fails), random) : usual * (0.85 + random * 0.3));
export const photoWait = (fails: number, random: number) => spread([60_000, 120_000, 300_000][Math.min(fails, 2)], random);

/* il27.me is written without the outbox, so the outbox key has to hold it first. Null when it already does. */
export const missingBox = (raw: string | null, person: string | null, outbox: Pending[]): string | null => (parseOutbox(raw) ? null : JSON.stringify({ person, outbox }));

/* Merges incoming chat messages into the kept list without rebuilding a Map on the common append or single-update paths. */
export function merge(old: ChatMessage[], fresh: ChatMessage[], cut: boolean): ChatMessage[] {
  if (!fresh.length) return old;
  let lastN = old.length ? old[old.length - 1].n : (cut ? 0 : -Infinity), append = true;
  for (let i = 0; i < fresh.length; i++) { const n = fresh[i].n; if (n <= lastN) { append = false; break; } lastN = n; }
  if (append) return [...old, ...fresh];
  if (fresh.length === 1) {
    const m = fresh[0], i = old.findIndex((x) => x.id === m.id);
    if (i >= 0) {
      if ((m.rev ?? 0) < (old[i].rev ?? 0)) return old;
      const next = old.slice();
      next[i] = m;
      return next;
    }
  }
  const by = new Map(old.map((m) => [m.id, m])), first = old[0]?.n ?? 0;
  /* A change of a message further back than this phone shows. */
  for (const m of fresh) { const had = by.get(m.id); if (had ? (m.rev ?? 0) >= (had.rev ?? 0) : !cut || m.n > first) by.set(m.id, m); }
  return [...by.values()].sort((a, b) => a.n - b.n);
}

/* A chat may move rev from stream events only when the server already knew it was on screen before the catch-up read and nothing changed during the read. */
export const canWhole = (before: boolean, lineBefore: string | null, after: boolean, lineAfter: string | null, onScreen: boolean, ok: boolean): boolean =>
  before && after && !!lineBefore && lineBefore === lineAfter && onScreen && ok;

/* Unread shown on screen: 0 once the person has seen up to the last message. */
export const briefUnread = (b: ChatBrief, seen: number): number => (b.last && seen >= b.last.n ? 0 : b.unread);

/* Updates Today's brief from one short stream event without touching full chat history or rev. */
export function applyBrief(b: ChatBrief, add: number, last: ChatBrief["last"], deleted: boolean, first: number | null = null, start = b.unread): { next: ChatBrief | null; refresh: boolean } {
  const newer = last && (!b.last || last.n > b.last.n) ? last : null;
  if (!newer) return { next: null, refresh: deleted };
  if (add > 0 && b.last && first !== null && first <= b.last.n) return { next: { ...b, unread: start, last: newer }, refresh: true };
  return { next: { ...b, unread: start + add, last: newer }, refresh: false };
}

/* Updates Today's brief from a batch of full messages in one pass. */
export function applyMessagesBrief(b: ChatBrief, messages: ChatMessage[], start = b.unread): { next: ChatBrief | null; refresh: boolean } {
  let unread = start, last = b.last, needRefresh = false;
  for (const m of messages) {
    if (m.text === null) { if (last?.n === m.n) needRefresh = true; continue; }
    if (last && m.n <= last.n) continue;
    unread += m.mine ? 0 : 1;
    last = { n: m.n, name: m.name, mine: m.mine, text: m.text.slice(0, 120), at: m.at };
  }
  return { next: unread !== start || last !== b.last ? { ...b, unread, last } : null, refresh: needRefresh };
}

/* Adds what was shown, once per experiment, version and day; older than five days is dropped (the server refuses it). */
export function addShown(seen: Shown[], id: string, variant: Variant, at: number): Shown[] {
  if (seen.some((s) => s.id === id && s.variant === variant && dayOf(s.at) === dayOf(at))) return seen;
  return [...seen.filter((s) => s.at > at - 5 * 86_400_000), { id, variant, at, sent: false }];
}

/* True only when both are dotted numbers and `mine` is lower. Anything else never forces an update. */
export function older(mine: string, minimum: string | null | undefined): boolean {
  const parse = (v: string) => (/^\d+(\.\d+)*$/.test(v) ? v.split(".").map(Number) : null);
  const a = parse(mine), b = parse(minimum || "");
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}

export interface ErrorReport { version: string; kind: "error" | "rejection" | "chunk"; message: string; where: string }
/* At most `max` reports per page and never the same one twice. */
export function reporter(version: string, send: (r: ErrorReport) => void, max = 5) {
  const sent = new Set<string>();
  const from = version.replace(/[^\w.+-]/g, "").slice(0, 64) || "dev";
  return (kind: ErrorReport["kind"], message: string, where = "") => {
    const text = message.trim().slice(0, 300), key = `${kind}:${text}`;
    if (!text || sent.size >= max || sent.has(key)) return;
    sent.add(key);
    send({ version: from, kind, message: text, where: where.trim().slice(0, 200) });
  };
}
