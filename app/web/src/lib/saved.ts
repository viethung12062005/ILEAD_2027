/* Rules without any browser object, so the API tests can check them. */
import type { Bootstrap, Variant } from "../../../shared/types.ts";
import { dayOf } from "../../../shared/conference.ts";
import { defaultFlags } from "../../../shared/flags.ts";

export interface Pending { id: string; key: string; method: "PUT" | "POST" | "DELETE"; path: string; body: unknown; label: string }
/* A version of an experiment that this phone showed. Kept after sending, so one day counts once. */
export interface Shown { id: string; variant: Variant; at: number; sent: boolean }
export interface Saved { boot: Bootstrap | null; etag: string | null; at: number; outbox: Pending[]; seen: Shown[]; person: string | null; app: string }

const LISTS = ["items", "groups", "breakfast", "messages", "threads", "feedbackSent", "requests", "changes", "contacts"] as const;
const list = <T>(v: unknown, ok: (x: Record<string, unknown>) => boolean): T[] =>
  (Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object" && ok(x as Record<string, unknown>)) : []) as T[];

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
    outbox: list<Pending>(v.outbox, (p) => typeof p.id === "string" && typeof p.key === "string" && typeof p.path === "string" && (p.method === "PUT" || p.method === "POST" || p.method === "DELETE")),
    seen: list<Shown>(v.seen, (s) => typeof s.id === "string" && typeof s.at === "number" && (s.variant === "a" || s.variant === "b")),
    person: typeof v.person === "string" ? v.person : boot?.person.id ?? null,
    app
  };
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
