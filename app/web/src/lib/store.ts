/* One copy of my conference on this phone: shown at once, refreshed in the background, usable without signal. */
import { useSyncExternalStore } from "react";
import type { Bootstrap, Duty, Variant } from "../../../shared/types.ts";
import { defaultFlags, type FlagName } from "../../../shared/flags.ts";
import { ApiError, call, get, now, send } from "./api.ts";
import { addShown, parseSaved, type Pending, type Saved, type Shown } from "./saved.ts";

export type { Pending };
export interface State {
  phase: "loading" | "out" | "in" | "oc"; boot: Bootstrap | null; at: number; online: boolean; outbox: Pending[]; toast: { text: string; bad: boolean; n: number } | null;
  oc: { name: string; duties: Duty[] } | null;
}

const KEY = "il27.me";
const APP: string = import.meta.env.VITE_APP_VERSION || "dev";
const read = () => { try { return parseSaved(localStorage.getItem(KEY), APP); } catch { return null; } };
const saved = read();
let etag = saved?.etag ?? null;
let seen: Shown[] = saved?.seen ?? [];
/* Whose unsent work is on this phone. */
let person = saved?.person ?? null;
let state: State = { phase: saved?.boot ? "in" : "loading", boot: saved?.boot ?? null, at: saved?.at ?? 0, online: true, outbox: saved?.outbox ?? [], toast: null, oc: null };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  if (state.boot) try { localStorage.setItem(KEY, JSON.stringify({ boot: state.boot, etag, at: state.at, outbox: state.outbox, seen, person, app: APP } satisfies Saved)); } catch { /* storage is full: the app still works while open */ }
  listeners.forEach((l) => l());
};
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useApp = (): State => useSyncExternalStore(subscribe, () => state);
export const getState = () => state;

let toastN = 0;
export function toast(text: string, isBad = false) {
  const n = ++toastN;
  set({ toast: { text, bad: isBad, n } });
  setTimeout(() => { if (state.toast?.n === n) set({ toast: null }); }, isBad ? 6000 : 3200);
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

function forget() { etag = null; seen = []; person = null; localStorage.removeItem(KEY); }
let busy: Promise<void> | null = null;
/* Sends what is waiting, then reads. Calls that overlap share one round. */
export const refresh = (): Promise<void> => (busy ??= round().finally(() => { busy = null; }));
async function round() {
  try {
    await flush();
    const r = await call<Bootstrap>("GET", "/bootstrap", undefined, state.boot && etag ? etag : undefined);
    etag = r.etag;
    /* Another person signed in on this phone: nothing of the earlier person may be sent. */
    const other = !!(r.data && person && r.data.person.id !== person);
    if (other) seen = [];
    if (r.data) person = r.data.person.id;
    set({ phase: "in", boot: r.data ?? state.boot, at: now(), online: true, ...(other ? { outbox: [] } : {}) });
    await tell();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status === 401 || e.status === 403) {
      const oc = await get<{ name: string; duties: Duty[]; delegate: boolean }>("/auth/me").catch(() => null);
      forget();
      set(oc && !oc.delegate ? { phase: "oc", oc, boot: null, outbox: [], online: true } : { phase: "out", boot: null, oc: null, online: true });
    } else set({ online: false, ...(state.phase === "loading" ? { phase: "out" as const } : {}) });
  }
}
/* Reports the experiment versions this phone showed. It never holds back anything else. */
async function tell() {
  for (const s of seen.filter((x) => !x.sent)) {
    try { await send("POST", `/experiments/${s.id}/exposure`, { variant: s.variant, at: s.at }); }
    catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (!status || status >= 500 || status === 429 || status === 401) return;
    }
    seen = seen.map((x) => (x === s ? { ...x, sent: true } : x));
    set({});
  }
}
export const flag = (name: FlagName): boolean => state.boot?.flags?.[name] ?? defaultFlags()[name];
export const variant = (id: string): Variant => state.boot?.experiments?.[id] ?? "a";
/* Call when the version is really on screen. Does nothing when the person is in no such experiment. */
export function expose(id: string) {
  const v = state.boot?.experiments?.[id];
  if (!v) return;
  const next = addShown(seen, id, v, now());
  if (next === seen) return;
  seen = next;
  set({});
  void (busy ?? Promise.resolve()).then(refresh);
}
async function flush() {
  for (const p of [...state.outbox]) {
    try { await send(p.method, p.path, p.body); }
    catch (e) {
      const s = e instanceof ApiError ? e.status : 0;
      if (!s || s >= 500 || s === 429 || s === 401) throw e;
      toast(`${p.label} was not accepted. ${message(e)}`, true);
    }
    set({ outbox: state.outbox.filter((x) => x.id !== p.id) });
  }
}
/* A change the person made. It is on the phone at once and reaches the server when there is signal. */
export function queue(p: Omit<Pending, "id">) {
  set({ outbox: [...state.outbox.filter((x) => x.key !== p.key), { ...p, id: crypto.randomUUID() }] });
  void (busy ?? Promise.resolve()).then(refresh);
}
/* Takes back something that did not leave the phone yet. */
export const cancel = (key: string) => set({ outbox: state.outbox.filter((x) => x.key !== key) });
export const waiting = (s: State, key: string) => s.outbox.find((p) => p.key === key);

/* Other parts of the app that keep something on this phone clean up here. */
export const atSignOut: (() => Promise<void>)[] = [];
export async function signOut() {
  const sub = await navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager?.getSubscription()).catch(() => null);
  await send("POST", "/auth/out", sub ? { endpoint: sub.endpoint } : {});
  await sub?.unsubscribe().catch(() => false);
  for (const k of Object.keys(localStorage)) if (k.startsWith("il27.") && k !== "il27.demo" && k !== "il27.theme") localStorage.removeItem(k);
  for (const clean of atSignOut) await clean();
  forget();
  set({ phase: "out", boot: null, oc: null, outbox: [] });
}

export function start() {
  void refresh();
  setInterval(() => { if (document.visibilityState === "visible" && state.phase === "in") void refresh(); }, 45_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && state.phase !== "out") void refresh(); });
  addEventListener("online", () => void refresh());
  addEventListener("offline", () => set({ online: false }));
}
