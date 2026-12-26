/* One copy of my conference on this phone: shown at once, refreshed in the background, usable without signal. */
import { useSyncExternalStore } from "react";
import type { Bootstrap, Duty, Variant } from "../../../shared/types.ts";
import { defaultFlags, type FlagName } from "../../../shared/flags.ts";
import { ApiError, call, get, now, send } from "./api.ts";
import { addShown, missingBox, readSaved, retryWait, stuckWait, type Pending, type Saved, type Shown } from "./saved.ts";

export type { Pending };
export interface State {
  phase: "loading" | "out" | "in" | "oc"; boot: Bootstrap | null; at: number; online: boolean; outbox: Pending[]; toast: { text: string; bad: boolean; n: number } | null;
  oc: { name: string; duties: Duty[] } | null;
}

const KEY = "il27.me", OUTBOX_KEY = "il27.outbox";
const APP: string = import.meta.env.VITE_APP_VERSION || "dev";
const read = () => { try { return readSaved(localStorage.getItem(KEY), localStorage.getItem(OUTBOX_KEY), APP); } catch { return null; } };
const saved = read();
let etag = saved?.etag ?? null;
let seen: Shown[] = saved?.seen ?? [];
/* Whose unsent work is on this phone. */
let person = saved?.person ?? null;
let state: State = { phase: saved?.boot ? "in" : "loading", boot: saved?.boot ?? null, at: saved?.at ?? 0, online: true, outbox: saved?.outbox ?? [], toast: null, oc: null };
let lastBoot = state.boot, lastEtag = etag, lastAt = state.at, lastSeen = seen, lastOutbox = state.outbox, lastPerson = person;
let dirty = false, idle = 0, idleKind: "ric" | "to" | null = null;
const cancelWrite = () => {
  dirty = false;
  if (idleKind === "ric") window.cancelIdleCallback(idle);
  else if (idleKind === "to") clearTimeout(idle);
  idle = 0; idleKind = null;
};
const flushWrite = () => {
  if (!dirty) return;
  cancelWrite();
  if (!state.boot) return;
  try {
    const box = missingBox(localStorage.getItem(OUTBOX_KEY), person, state.outbox);
    if (box) localStorage.setItem(OUTBOX_KEY, box);
    localStorage.setItem(KEY, JSON.stringify({ boot: state.boot, etag, at: state.at, outbox: [], seen, person, app: APP } satisfies Saved));
  } catch { /* storage is full: the app still works while open */ }
};
const scheduleWrite = () => {
  dirty = true;
  if (idleKind) return;
  if (typeof requestIdleCallback === "function") { idleKind = "ric"; idle = requestIdleCallback(flushWrite, { timeout: 2000 }); }
  else { idleKind = "to"; idle = window.setTimeout(flushWrite, 300); }
};
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  if (state.outbox !== lastOutbox || person !== lastPerson) {
    lastOutbox = state.outbox; lastPerson = person;
    if (person !== null || state.outbox.length > 0) try { localStorage.setItem(OUTBOX_KEY, JSON.stringify({ person, outbox: state.outbox })); } catch { /* storage is full: the app still works while open */ }
  }
  if (state.boot && (state.boot !== lastBoot || etag !== lastEtag || state.at !== lastAt || seen !== lastSeen)) {
    lastBoot = state.boot; lastEtag = etag; lastAt = state.at; lastSeen = seen;
    scheduleWrite();
  }
  listeners.forEach((l) => l());
};
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useApp(): State;
export function useApp<T>(select: (s: State) => T): T;
export function useApp<T>(select?: (s: State) => T): State | T {
  return useSyncExternalStore(subscribe, () => (select ? select(state) : state));
}
export const getState = () => state;

let toastN = 0;
export function toast(text: string, isBad = false) {
  const n = ++toastN;
  set({ toast: { text, bad: isBad, n } });
  setTimeout(() => { if (state.toast?.n === n) set({ toast: null }); }, isBad ? 6000 : 3200);
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

function forget() {
  cancelWrite();
  etag = null; seen = []; person = null;
  lastBoot = null; lastEtag = null; lastAt = 0; lastSeen = seen; lastOutbox = []; lastPerson = null;
  localStorage.removeItem(KEY); localStorage.removeItem(OUTBOX_KEY);
}
let busy: Promise<void> | null = null;
/* Sends what is waiting, then reads. Calls that overlap share one round. */
export const refresh = (): Promise<void> => (busy ??= round().finally(() => { busy = null; }));
async function round() {
  try {
    /* Work that the server could not take now waits; it never holds back what is new. */
    await flush();
    const r = await call<Bootstrap>("GET", "/bootstrap", undefined, state.boot && etag ? etag : undefined);
    etag = r.etag;
    /* Another person signed in on this phone: nothing of the earlier person may be sent. */
    const other = !!(r.data && person && r.data.person.id !== person);
    if (other) { cancelWrite(); seen = []; }
    if (r.data) person = r.data.person.id;
    set({ phase: "in", boot: r.data ?? state.boot, at: now(), online: true, ...(other ? { outbox: [] } : {}) });
    calm();
    await tell();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status === 401 || e.status === 403) {
      const oc = await get<{ name: string; duties: Duty[]; delegate: boolean }>("/auth/me").catch(() => null);
      forget();
      set(oc && !oc.delegate ? { phase: "oc", oc, boot: null, outbox: [], online: true } : { phase: "out", boot: null, oc: null, online: true });
    } else { set({ online: false }); if (!e.status) retryLater(); }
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
let retry = 0, stuckTries = 0, later = 0, tries = 0;
/* What could not go at the last try. */
let blocked = new Set<string>();
export const sendable = () => state.outbox.some((p) => !blocked.has(p.id));
const stopLater = () => { clearTimeout(later); later = 0; };
const calm = () => { stopLater(); tries = 0; };
/* Without signal, unsent work is tried again soon and then less often. */
function retryLater() {
  if (later || !state.outbox.length || document.visibilityState !== "visible") return;
  later = window.setTimeout(() => { later = 0; if (state.outbox.length && document.visibilityState === "visible") void push(); }, retryWait(tries++, Math.random()));
}
async function flush() {
  /* The rest of a chat waits with the message that got stuck, so the order stays. */
  const stuck = new Set<string>(), left = new Set<string>(), lane = (p: Pending) => (p.key.startsWith("chat:") ? p.path.slice(0, p.path.lastIndexOf("/")) : p.id);
  for (const p of [...state.outbox]) {
    if (stuck.has(lane(p))) { left.add(p.id); continue; }
    try { await call(p.method, p.path, p.body, undefined, undefined, person ?? undefined); calm(); stuckTries = 0; }
    catch (e) {
      const s = e instanceof ApiError ? e.status : 0;
      const between = e instanceof ApiError && e.code === "between";
      if ((!s && !between) || s === 401) throw e;
      /* The next read sees who is signed in and clears what the earlier person left. */
      if ((e as ApiError).code === "other_person") { etag = null; break; }
      if (between || s >= 500 || s === 429) { stuck.add(lane(p)); left.add(p.id); continue; }
      toast(`${p.label} was not accepted. ${message(e)}`, true);
    }
    set({ outbox: state.outbox.filter((x) => x.id !== p.id) });
  }
  blocked = left;
  clearTimeout(retry);
  if (stuck.size) retry = window.setTimeout(() => void refresh(), stuckWait(stuckTries++, Math.random()));
  else stuckTries = 0;
}
/* Sends what is waiting and reads nothing. A chat message changes nothing else on this phone. */
const push = (): Promise<void> => (busy ??= (async () => {
  try { await flush(); if (!state.online) await round(); }
  catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.status === 401) await round(); else { set({ online: false }); retryLater(); }
  }
})().finally(() => { busy = null; }));
/* The open line is up: no reason to wait longer. */
export function sendNow() {
  if (!state.outbox.length && state.online) return;
  stopLater();
  void (busy ?? Promise.resolve()).then(push);
}
/* News that came over the open line. The next refresh reads everything again. */
export function patch(fn: (b: Bootstrap) => Bootstrap) { if (state.boot) { etag = null; set({ boot: fn(state.boot) }); } }
/* A change the person made. It is on the phone at once and reaches the server when there is signal. */
export function queue(p: Omit<Pending, "id">, only = false) {
  set({ outbox: [...state.outbox.filter((x) => x.key !== p.key), { ...p, id: crypto.randomUUID() }] });
  void (busy ?? Promise.resolve()).then(only ? push : refresh);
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
  setInterval(() => { if (document.visibilityState === "visible" && (state.phase === "in" || state.phase === "loading")) void refresh(); }, 45_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { stopLater(); flushWrite(); } else if (state.phase !== "out") void refresh(); });
  addEventListener("pagehide", flushWrite);
  /* When the wifi of a whole hall comes back, the phones do not all ask in the same second. */
  addEventListener("online", () => setTimeout(() => void refresh(), Math.random() * 2000));
  addEventListener("offline", () => set({ online: false }));
}
