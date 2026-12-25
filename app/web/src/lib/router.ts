/* Paths, back, and the movement between screens. */
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

const listeners = new Set<() => void>();
const scroll = new Map<string, number>();
const tell = () => listeners.forEach((l) => l());
const depth = () => (history.state?.d as number | undefined) ?? 0;
let current = depth(), path = location.pathname;
history.scrollRestoration = "manual";

export const TABS = ["/", "/agenda", "/pass", "/mine", "/guide"];
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function move(kind: "push" | "back" | "tab", apply: () => void) {
  const run = () => { path = location.pathname; flushSync(tell); apply(); };
  if (kind === "tab" || calm() || !document.startViewTransition) { run(); return; }
  document.documentElement.dataset.nav = kind;
  document.startViewTransition(run).finished.finally(() => { delete document.documentElement.dataset.nav; }).catch(() => undefined);
}
export function go(to: string, replace = false) {
  if (to === location.pathname) { scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" }); return; }
  scroll.set(location.pathname, scrollY);
  const tab = TABS.includes(to), next = replace ? depth() : depth() + 1;
  history[replace ? "replaceState" : "pushState"]({ d: next }, "", to);
  current = next;
  move(tab || replace ? "tab" : "push", () => scrollTo(0, tab ? scroll.get(to) ?? 0 : 0));
}
/* From a notification there is nothing to go back to, so the parent screen opens. */
export const back = (parent: string) => (depth() > 0 ? history.back() : go(parent, true));
addEventListener("popstate", () => {
  const d = depth(), kind = d < current ? "back" : "push";
  current = d;
  move(TABS.includes(location.pathname) && TABS.includes(path) ? "tab" : kind, () => scrollTo(0, scroll.get(location.pathname) ?? 0));
});
export const usePath = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => path);
