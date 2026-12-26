/* Moments on this phone: photos that wait for signal, and the last page of the feed. */
import { useSyncExternalStore } from "react";
import type { Photo, PhotoPage, Reaction } from "../../../shared/photos.ts";
import { ApiError, get, now, send } from "./api.ts";
import { photoWait } from "./saved.ts";
import { atSignOut, getState, message, queue, refresh, sendable, subscribe, toast, waiting } from "./store.ts";

export interface Unsent { id: string; person: string; image: string; thumb: string; caption: string; takenAt: number; error?: string }
export interface Feed { unsent: Unsent[]; all: Photo[]; more: string | null; mine: Photo[] | null; error: string; loading: boolean }

const KEY = "il27.photos";
const kept = (): Photo[] => { try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
let state: Feed = { unsent: [], all: kept(), more: null, mine: null, error: "", loading: false };
const listeners = new Set<() => void>();
const set = (p: Partial<Feed>) => {
  state = { ...state, ...p };
  if (p.all) try { localStorage.setItem(KEY, JSON.stringify(state.all.slice(0, 12))); } catch { /* shown, not kept */ }
  listeners.forEach((l) => l());
};
export const usePhotos = (): Feed => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
export const pictureOf = (id: string, size: "image" | "thumb" = "image") => `/api/app/photos/${id}/${size}`;
export const dataUrl = (b: string) => `data:image/jpeg;base64,${b}`;

/* A small database, because pictures are too large for the storage the rest of the app uses. */
let db: Promise<IDBDatabase> | null = null;
const base = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("il27-photos", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("unsent", { keyPath: "id" });
  r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; no(r.error); };
}));
async function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await base()).transaction("unsent", mode), r = run(t.objectStore("unsent"));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
}
/* A phone that refuses the database still sends while the app is open. */
const keep = (u: Unsent) => store("readwrite", (s) => s.put(u)).catch(() => undefined);
const drop = (id: string) => store("readwrite", (s) => s.delete(id)).catch(() => undefined);

/* My reaction may still wait on the phone while the list already comes from the server. */
export function react(p: Photo, kind: Reaction | null): Photo {
  if (p.myReaction === kind) return p;
  const counts = { ...p.counts };
  if (p.myReaction) counts[p.myReaction] = Math.max(0, (counts[p.myReaction] ?? 1) - 1);
  if (kind) counts[kind] = (counts[kind] ?? 0) + 1;
  return { ...p, counts, myReaction: kind };
}
const withMine = (list: Photo[]) => list.map((p) => { const w = waiting(getState(), `react:${p.id}`); return w ? react(p, (w.body as { kind: Reaction | null }).kind) : p; });

let asked = 0;
export async function load(): Promise<void> {
  const n = ++asked;
  set({ loading: true });
  try { const page = await get<PhotoPage>("/photos"); if (n === asked) set({ all: withMine(page.photos), more: page.more, error: "", loading: false }); }
  catch (e) { if (n === asked) set({ error: message(e), loading: false }); }
}
export async function loadMore(): Promise<void> {
  if (!state.more || state.loading) return;
  const n = ++asked, from = state.more;
  set({ loading: true });
  try { const page = await get<PhotoPage>(`/photos?before=${from}`), have = new Set(state.all.map((p) => p.id)); if (n === asked) set({ all: [...state.all, ...withMine(page.photos).filter((p) => !have.has(p.id))], more: page.more, error: "", loading: false }); }
  catch (e) { if (n === asked) set({ error: message(e), loading: false }); }
}
export async function loadMine(): Promise<void> {
  try {
    let list: Photo[] = [], from: string | null = null;
    do { const page: PhotoPage = await get<PhotoPage>(`/photos?mine=1${from ? `&before=${from}` : ""}`); list = [...list, ...page.photos]; from = page.more; } while (from);
    set({ mine: list, error: "" });
  } catch (e) { set({ error: message(e) }); }
}
export function setReaction(p: Photo, kind: Reaction | null) {
  const change = (l: Photo[]) => l.map((x) => (x.id === p.id ? react(x, kind) : x));
  set({ all: change(state.all), mine: state.mine && change(state.mine) });
  queue({ key: `react:${p.id}`, method: "PUT", path: `/photos/${p.id}/reaction`, body: { kind }, label: "Your reaction" });
}
export async function removePhoto(id: string): Promise<boolean> {
  try { await send("DELETE", `/photos/${id}`); }
  catch (e) { toast(message(e), true); return false; }
  set({ all: state.all.filter((p) => p.id !== id), mine: state.mine?.filter((p) => p.id !== id) ?? null });
  toast("The photo is deleted."); void refresh();
  return true;
}

/* Sending. */
export async function post(p: Pick<Unsent, "image" | "thumb" | "caption">) {
  const u: Unsent = { ...p, id: crypto.randomUUID(), person: getState().boot!.person.id, takenAt: now() };
  set({ unsent: [u, ...state.unsent] });
  await keep(u);
  void flush();
}
export async function again(id: string) {
  const u = state.unsent.find((x) => x.id === id);
  if (!u) return;
  const clean = { ...u, error: undefined };
  set({ unsent: state.unsent.map((x) => (x.id === id ? clean : x)) });
  notBefore = 0;
  await keep(clean); void flush();
}
export async function discard(id: string) { set({ unsent: state.unsent.filter((x) => x.id !== id) }); await drop(id); }

/* A photo is the largest thing on a shared network: it goes after the other waiting work, and rests after a failure. */
let sending = false, held = false, fails = 0, notBefore = 0;
async function flush() {
  if (sending || Date.now() < notBefore) return;
  sending = true;
  let sent = 0;
  try {
    for (const { id } of [...state.unsent].reverse()) {
      const u = state.unsent.find((x) => x.id === id), me = getState().boot?.person.id;
      if (!u || u.error || u.person !== me) continue;
      if (sendable()) { held = true; break; }
      try { await send("PUT", `/photos/${id}`, { image: u.image, thumb: u.thumb, caption: u.caption, takenAt: u.takenAt }, 60_000); }
      catch (e) {
        const s = e instanceof ApiError ? e.status : 0;
        if (!s || s >= 500) notBefore = Date.now() + photoWait(fails++, Math.random());
        if (!s || s >= 500 || s === 429 || s === 401) break;
        const failed = { ...u, error: message(e) };
        set({ unsent: state.unsent.map((x) => (x.id === id ? failed : x)) }); await keep(failed);
        toast(`Your photo was not shared. ${message(e)}`, true);
        continue;
      }
      /* Deleted here while it was on its way: it must not stay on the server. */
      if (!state.unsent.some((x) => x.id === id)) { await send("DELETE", `/photos/${id}`).catch(() => undefined); continue; }
      sent++; fails = 0; notBefore = 0;
      /* The list is read before the waiting copy goes, so the photo never blinks away. */
      await load(); if (state.mine) await loadMine();
      set({ unsent: state.unsent.filter((x) => x.id !== id) }); await drop(id);
    }
  } finally { sending = false; }
  if (sent) void refresh();
}

let ready = false, last = 0;
async function begin() {
  if (ready) return;
  ready = true;
  const all = await store<Unsent[]>("readonly", (s) => s.getAll()).catch(() => []);
  set({ unsent: [...state.unsent, ...all.filter((u) => !state.unsent.some((x) => x.id === u.id))].sort((a, b) => b.takenAt - a.takenAt) });
}
export function startPhotos() {
  /* After every good contact with the server the waiting photos get a chance. */
  const look = async () => {
    const s = getState();
    if (s.phase !== "in" || !s.online || !s.boot || (s.at === last && !(held && !sendable()))) return;
    last = s.at; held = false;
    await begin();
    /* Another person uses this phone now. */
    const strange = state.unsent.filter((u) => u.person !== s.boot!.person.id);
    if (strange.length) { set({ unsent: state.unsent.filter((u) => !strange.includes(u)), all: [], mine: null }); for (const u of strange) await drop(u.id); }
    void flush();
  };
  subscribe(() => void look()); void begin().then(look);
  addEventListener("online", () => { notBefore = 0; void begin().then(flush); });
  atSignOut.push(async () => { await store("readwrite", (s) => s.clear()).catch(() => undefined); state = { unsent: [], all: [], more: null, mine: null, error: "", loading: false }; listeners.forEach((l) => l()); });
}
