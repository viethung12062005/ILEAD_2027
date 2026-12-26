/* One line to the server while the app is on screen. What others write arrives by itself; without the line the app asks as before. */
import { onReach, send } from "./api.ts";
import { streamWait } from "./saved.ts";

const QUIET = 45_000, OPEN = 20_000, RETELL = 3000;
let source: EventSource | null = null, wanted = false, at: string | null = null, openedAt: string | null = null, lineId: string | null = null, up = false, heard = 0, tries = 0, timer = 0, soon = false;
let on = { up: (_: boolean) => {}, chat: (_: string) => {}, at: (_: string | null) => {} };

/* `shown` counts the screens of this line; told is false until the server accepted the last one. */
let shown = 0, told = true, retoldAt = 0;
const tellAt = () => {
  if (!lineId) return;
  const n = shown, line = lineId;
  told = false;
  void send("PUT", "/stream/at", { line, at, n }).then(() => { if (n === shown && line === lineId) { told = true; on.at(at); } }).catch(() => undefined);
};
function close() { clearTimeout(timer); timer = 0; soon = false; retoldAt = 0; source?.close(); source = null; lineId = null; if (up) { up = false; on.up(false); } }
function open() {
  close();
  if (!wanted) return;
  openedAt = at;
  const mine = source = new EventSource(`/api/app/stream?v=2${at ? `&at=${encodeURIComponent(at)}` : ""}`);
  heard = Date.now();
  /* EventSource never gives up on a silent opening; cut and try again after 20 s without ready. */
  timer = window.setTimeout(() => { if (mine === source && !up) later(); }, OPEN);
  const hear = (type: string, fn: (data: string) => void) => mine.addEventListener(type, (e) => { if (mine !== source) return; heard = Date.now(); fn((e as MessageEvent<string>).data); });
  hear("ready", (data) => {
    clearTimeout(timer); timer = 0;
    try { const v = JSON.parse(data); lineId = typeof v?.line === "string" ? v.line : null; } catch { lineId = null; }
    up = true; tries = 0;
    /* Settle told before on.up so fresh() knows whether the server already has this screen. */
    shown++;
    if (at !== openedAt) { told = false; openedAt = at; tellAt(); }
    else told = true;
    on.up(true);
  });
  hear("beat", () => { if (!told) tellAt(); });
  hear("chat", (data) => on.chat(data));
  /* Too many windows of one person: this one asks now and then until it is looked at again. */
  hear("replaced", close);
  mine.onerror = () => { if (mine === source) later(); };
}
/* A new version of the server ends every line at once: the phones come back spread over some seconds. */
function later() {
  const wait = streamWait(tries++, Math.random());
  close();
  if (wanted) timer = window.setTimeout(open, wait);
}
/* Another call reached the API while we are waiting to retry: come back soon, unless replaced. */
function nudge() {
  if (!wanted || source || !timer || soon) return;
  tries = 0; soon = true;
  clearTimeout(timer);
  timer = window.setTimeout(open, Math.random() * 2000);
}
/* True only when the line is up and the server has accepted this exact chat on this line. */
export const knows = (group: string | null): boolean => up && !!lineId && told && at === group;
export const streamLine = (): string | null => (up ? lineId : null);
/* Self-heals when a brief arrives for a chat the phone believes the server already knows is on screen. */
export function retell(group: string) {
  if (!knows(group) || Date.now() - retoldAt < RETELL) return;
  retoldAt = Date.now();
  shown++;
  tellAt();
}
/* The chat on the screen. Keeps the open line and tells the server which chat is shown. True if the server already knows. */
export function watch(group: string | null): boolean {
  if (group === at) return knows(group);
  at = group;
  shown++;
  if (lineId) { openedAt = at; tellAt(); }
  return false;
}
export function startStream(may: () => boolean, handlers: typeof on): () => void {
  on = handlers;
  onReach(nudge);
  const check = () => {
    const now = document.visibilityState === "visible" && may();
    if (now === wanted) return;
    wanted = now; tries = 0;
    if (now) open(); else close();
  };
  document.addEventListener("visibilitychange", check);
  addEventListener("online", () => { if (wanted && !up && !soon && (source || timer)) { tries = 0; close(); soon = true; timer = window.setTimeout(open, Math.random() * 2000); } });
  setInterval(() => { if (source && Date.now() - heard > QUIET) later(); }, 10_000);
  return check;
}
