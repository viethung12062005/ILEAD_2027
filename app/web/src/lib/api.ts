/* Calls to the app service, and the one clock the whole app reads. */
import { failure, NO_CONNECTION } from "./saved.ts";

let reached: (() => void) | null = null;
/* Called when any request gets a real answer from our API, so a waiting stream can reopen soon. */
export const onReach = (fn: () => void) => { reached = fn; };

export class ApiError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

/* Development only: a demo clock that keeps running from the chosen moment. The API ignores it in production. */
const DEMO = "il27.demo";
const demo = (): { set: number; real: number } | null => { try { return JSON.parse(localStorage.getItem(DEMO) || "null"); } catch { return null; } };
let shift = import.meta.env.DEV && demo() ? demo()!.set - demo()!.real : 0;
export const now = (): number => Date.now() + shift;
export const demoOn = (): boolean => shift !== 0;
export function setDemo(ms: number | null) {
  if (ms === null) localStorage.removeItem(DEMO); else localStorage.setItem(DEMO, JSON.stringify({ set: ms, real: Date.now() }));
  shift = ms === null ? 0 : ms - Date.now();
}

export async function call<T = { ok: true }>(method: string, path: string, body?: unknown, etag?: string, wait = 15_000, wrote?: string): Promise<{ data: T | null; etag: string | null }> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["Content-Type"] = "application/json";
  if (shift) headers["X-Demo-Now"] = String(now());
  if (etag) headers["If-None-Match"] = etag;
  if (wrote) headers["X-Person"] = wrote;
  let r: Response;
  try {
    r = await fetch(`/api/app${path}`, { method, headers, mode: "same-origin", credentials: "same-origin", body: method === "GET" ? undefined : JSON.stringify(body ?? {}), signal: AbortSignal.timeout(wait) });
  } catch { throw new ApiError(0, "offline", NO_CONNECTION); }
  if (r.status === 304) { reached?.(); return { data: null, etag: etag ?? null }; }
  const data = await r.json().catch(() => null), bad = failure(r.status, r.ok, data);
  if (bad) throw new ApiError(bad.status, bad.code, bad.message);
  reached?.();
  return { data, etag: r.headers.get("etag") };
}
export const get = async <T,>(path: string): Promise<T> => (await call<T>("GET", path)).data as T;
export const send = async <T = { ok: true },>(method: string, path: string, body?: unknown, wait?: number): Promise<T> => (await call<T>(method, path, body, undefined, wait)).data as T;
