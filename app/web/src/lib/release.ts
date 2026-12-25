/* Error reports and updates (design/app/RELEASE.md sections 2 and 6). No UI here: screens use the exports. */
import { useEffect, useSyncExternalStore } from "react";
import { ApiError } from "./api.ts";
import { getState, subscribe } from "./store.ts";
import { older, reporter } from "./saved.ts";

export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || "dev";
const AWAY = 30 * 60_000, RELOADED = "il27.reload";

const report = reporter(APP_VERSION, (r) => {
  try { navigator.sendBeacon("/api/app/client-errors", new Blob([JSON.stringify(r)], { type: "application/json" })); } catch { /* reporting must never break the app */ }
});

let reg: ServiceWorkerRegistration | undefined;
let asked = false;
const holds = new Set<{ reason: string }>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const waiting = () => (reg?.waiting && navigator.serviceWorker.controller ? reg.waiting : null);

/* A form with unsent text or the scanner calls this while it is open, and the returned function when it closes. */
export function holdUpdate(reason: string): () => void {
  const hold = { reason };
  holds.add(hold);
  return () => { if (holds.delete(hold)) forced(); };
}
/* The same as a hook: holds while `on` is true. */
export function useHold(on: boolean, reason: string) { useEffect(() => (on ? holdUpdate(reason) : undefined), [on, reason]); }
/* True when a new version is ready: show the "Update ready" row. */
export const useUpdateReady = (): boolean => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => !!waiting());
/* The person tapped the row. Unsent changes are saved on the phone and stay. */
export function applyUpdate() {
  const next = waiting();
  if (!next) return;
  asked = true;
  next.postMessage({ type: "activate" });
}

const idle = () => !holds.size && !getState().outbox.length;
/* A safety net for a form or camera that does not hold: typed text or a video on screen. */
const busyScreen = () => !!document.querySelector("video") || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input:not([type]), input[type=text], input[type=email], input[type=search]")].some((e) => e.value.trim() !== "");
const whenOpened = () => { if (idle() && !busyScreen()) applyUpdate(); };
/* The server names a lowest version: older phones update as soon as their unsent work is sent. */
function forced() {
  if (!older(APP_VERSION, getState().boot?.minVersion) || !idle()) return;
  if (waiting()) applyUpdate(); else void reg?.update().catch(() => {});
}

/* A screen file of an earlier version is gone: reload once per version, never in a loop. */
function reloadOnce(e: Event) {
  report("chunk", (e as Event & { payload?: Error }).payload?.message || "A part of the app did not load.");
  try {
    if (localStorage.getItem(RELOADED) === APP_VERSION) return;
    localStorage.setItem(RELOADED, APP_VERSION);
  } catch { return; }
  e.preventDefault();
  location.reload();
}

export function startRelease() {
  addEventListener("error", (e) => report("error", e.message || "", e.filename ? `${e.filename.replace(location.origin, "")}:${e.lineno}:${e.colno}` : ""));
  addEventListener("unhandledrejection", (e) => {
    const r: unknown = e.reason;
    if (r instanceof ApiError && !r.status) return;
    report("rejection", r instanceof Error ? `${r.name}: ${r.message}` : String(r));
  });
  addEventListener("vite:preloadError", reloadOnce);
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;

  navigator.serviceWorker.addEventListener("controllerchange", () => { if (asked) { asked = false; location.reload(); } else changed(); });
  let hidden = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { hidden = Date.now(); return; }
    if (hidden && Date.now() - hidden >= AWAY) whenOpened();
    void reg?.update().catch(() => {});
  });
  void navigator.serviceWorker.register("/sw.js").then((r) => {
    reg = r;
    const watch = (w: ServiceWorker | null) => w?.addEventListener("statechange", () => { if (w.state === "installed") { changed(); forced(); } });
    watch(r.installing);
    r.addEventListener("updatefound", () => watch(r.installing));
    changed();
    /* Opened with an update already downloaded. */
    whenOpened();
    subscribe(forced);
  }).catch(() => {});
}
