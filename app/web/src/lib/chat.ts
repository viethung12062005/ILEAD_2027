/* The chats on this phone. What I write waits in the outbox of the app; what others write arrives over the open line, or is asked for when there is none. */
import { useSyncExternalStore } from "react";
import { unpackEvent, type ChatBrief, type ChatMessage, type ChatPage, type ChatStreamEvent, type Peer } from "../../../shared/chat.ts";
import { ApiError, get, now, send } from "./api.ts";
import { atSignOut, cancel, flag, getState, message, patch, queue, refresh, sendNow, subscribe, toast, waiting, type Pending, type State } from "./store.ts";
import { applyBrief, applyMessagesBrief, briefUnread, canWhole, merge } from "./saved.ts";
import { knows, retell, startStream, streamLine, watch } from "./stream.ts";

/* live: this list was read from the server since the app opened. */
export interface Talk { messages: ChatMessage[]; rev: number; more: boolean; muted: boolean; live: boolean; error: string }
export interface Sent { id: string; group: string; text: string; at: number; failed?: boolean }
interface Chats { person: string | null; talks: Record<string, Talk>; sent: Sent[]; seen: Record<string, number>; line: boolean; peers: Record<string, Peer> }

const KEY = "il27.chat", KEEP = 40;
const none: Talk = { messages: [], rev: 0, more: false, muted: false, live: false, error: "" }, empty: Chats = { person: null, talks: {}, sent: [], seen: {}, line: false, peers: {} };
const kept = (): Chats => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && typeof v.person === "string" && v.talks ? { ...empty, person: v.person, talks: Object.fromEntries(Object.entries(v.talks as Record<string, ChatMessage[]>).filter(([, m]) => Array.isArray(m)).map(([g, messages]) => [g, { ...none, messages }])) } : empty;
  } catch { return empty; }
};
let state: Chats = kept();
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
  if (!state.person) return;
  try { localStorage.setItem(KEY, JSON.stringify({ person: state.person, talks: Object.fromEntries(Object.entries(state.talks).map(([g, t]) => [g, t.messages.slice(-KEEP)])) })); } catch { /* shown, not kept */ }
};
const scheduleWrite = () => {
  dirty = true;
  if (idleKind) return;
  if (typeof requestIdleCallback === "function") { idleKind = "ric"; idle = requestIdleCallback(flushWrite, { timeout: 2000 }); }
  else { idleKind = "to"; idle = window.setTimeout(flushWrite, 300); }
};
const listeners = new Set<() => void>();
const set = (p: Partial<Chats>) => {
  state = { ...state, ...p };
  if (p.talks && state.person) scheduleWrite();
  listeners.forEach((l) => l());
};
const change = (group: string, p: Partial<Talk>) => set({ talks: { ...state.talks, [group]: { ...(state.talks[group] ?? none), ...p } } });
const sub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useChats(): Chats;
export function useChats<T>(select: (c: Chats) => T): T;
export function useChats<T>(select?: (c: Chats) => T): Chats | T {
  return useSyncExternalStore(sub, () => (select ? select(state) : state));
}
export const getChats = () => state;
export const talkOf = (c: Chats, group: string): Talk => c.talks[group] ?? none;

/* After opening a chat the number goes at once, before the next refresh. */
export const unreadOf = (c: Chats, b: ChatBrief): number => briefUnread(b, c.seen[b.group] ?? 0);
export const anyUnread = (c: Chats, s: State): boolean => flag("chat") && !!s.boot?.chats?.some((b) => !b.muted && unreadOf(c, b) > 0);

/* Mine that the server has not shown back yet, also the ones written before the app was closed. */
const PATH = /^\/chats\/([^/]+)\/([^/]+)$/;
export function sentIn(messages: ChatMessage[], sent: Sent[], outbox: Pending[], group: string): Sent[] {
  const early = outbox.flatMap((p) => { const m = p.method === "PUT" && p.key.startsWith("chat:") ? PATH.exec(p.path) : null; return m && !sent.some((x) => x.id === m[2]) ? [{ id: m[2], group: decodeURIComponent(m[1]), text: (p.body as { text: string }).text, at: 0 }] : []; });
  const there = new Set(messages.map((m) => m.id));
  return [...early, ...sent].filter((x) => x.group === group && !there.has(x.id));
}
export const sentOf = (c: Chats, s: State, group: string): Sent[] => sentIn(talkOf(c, group).messages, c.sent, s.outbox, group);
const url = (group: string, rest = "") => `/chats/${encodeURIComponent(group)}${rest}`;

const busy = new Map<string, Promise<void>>();
/* Reads what is new. Calls that overlap share one answer. */
export const look = (group: string): Promise<void> => {
  let p = busy.get(group);
  if (!p) busy.set(group, p = ask(group).finally(() => busy.delete(group)));
  return p;
};
async function ask(group: string) {
  const person = state.person, gone = state.sent.filter((x) => x.group === group && !waiting(getState(), `chat:${x.id}`)).map((x) => x.id);
  try {
    let more = true;
    while (more) {
      const t = talkOf(state, group), page = await get<ChatPage>(url(group, t.live ? `?after=${t.rev}` : ""));
      if (state.person !== person) return;
      more = t.live && page.more;
      const now = talkOf(state, group);
      if (!t.live || page.messages.length || page.rev !== now.rev || page.muted !== now.muted || now.error)
        change(group, { messages: t.live ? merge(now.messages, page.messages, now.more) : page.messages, rev: page.rev, more: t.live ? now.more : page.more, muted: page.muted, live: true, error: "" });
    }
    const there = new Set(talkOf(state, group).messages.map((m) => m.id));
    /* It left the phone before this question and is not in the answer: the server said no. */
    if (state.sent.some((x) => there.has(x.id) || (!x.failed && gone.includes(x.id)))) set({ sent: state.sent.filter((x) => !there.has(x.id)).map((x) => (gone.includes(x.id) ? { ...x, failed: true } : x)) });
    if (!getState().online) void refresh();
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 401 || e.status === 403)) {
      set({ sent: state.sent.map((x) => (gone.includes(x.id) ? { ...x, failed: true } : x)) });
      void refresh();
    }
    if (state.person === person) change(group, { error: message(e) });
  }
}
let refreshTimer = 0;
/* Spreads stream-triggered bootstrap refreshes so a whole hall does not ask in the same moment. */
const refreshSoon = () => {
  if (refreshTimer) return;
  refreshTimer = window.setTimeout(() => { refreshTimer = 0; void refresh(); }, Math.random() * 2000);
};
/* Chats that were read after the server already accepted them on this line: from then on nothing is missing and a batch can be added without asking. */
const whole = new Set<string>();
async function fresh(group: string) {
  await busy.get(group);
  const before = knows(group), line = streamLine();
  await look(group);
  if (canWhole(before, line, knows(group), streamLine(), screen === group, !talkOf(state, group).error)) whole.add(group);
}
function arrived(raw: ChatStreamEvent) {
  const e = unpackEvent(raw), { group } = e;
  if (e.kind === "brief") {
    whole.delete(group);
    if (screen === group && state.line) {
      if (knows(group)) retell(group);
      void fresh(group);
    }
    const b = getState().boot?.chats?.find((x) => x.group === group);
    /* A person who writes to me for the first time: the chat is not in my list yet. */
    if (!b) { if (group.startsWith("dm:")) refreshSoon(); return; }
    const { next, refresh: need } = applyBrief(b, e.add, e.last, e.deleted, e.first, unreadOf(state, b));
    if (next) patch((boot) => ({ ...boot, chats: boot.chats!.map((x) => (x.group === group ? next : x)) }));
    if (need) refreshSoon();
    return;
  }
  const { rev, messages } = e, t = state.talks[group];
  if (t?.live) {
    const ready = screen === group && whole.has(group) && !busy.has(group);
    const ids = new Set(messages.map((m) => m.id));
    set({ talks: { ...state.talks, [group]: { ...t, messages: merge(t.messages, messages, t.more), rev: ready ? Math.max(t.rev, rev) : t.rev } }, ...(state.sent.some((x) => ids.has(x.id)) ? { sent: state.sent.filter((x) => !ids.has(x.id)) } : {}) });
    if (!ready && screen === group) void fresh(group);
  }
  const b = getState().boot?.chats?.find((x) => x.group === group);
  if (!b) { if (group.startsWith("dm:")) refreshSoon(); return; }
  const { next, refresh: need } = applyMessagesBrief(b, messages, unreadOf(state, b));
  if (next) patch((boot) => ({ ...boot, chats: boot.chats!.map((x) => (x.group === group ? next : x)) }));
  if (need) refreshSoon();
}
export async function older(group: string): Promise<void> {
  const t = talkOf(state, group);
  if (!t.live || !t.more || !t.messages.length) return;
  try { const page = await get<ChatPage>(url(group, `?before=${t.messages[0].n}`)); const now = talkOf(state, group);
    /* A message of this page may have been deleted while the page was on its way: ask again from where it was read. */
    const missed = now.rev > page.rev;
    change(group, { messages: merge(page.messages, now.messages, false), more: page.more, rev: Math.min(now.rev, page.rev) });
    if (missed) void look(group);
  }
  catch (e) { toast(message(e), true); }
}
export async function markSeen(group: string): Promise<void> {
  const n = talkOf(state, group).messages.at(-1)?.n ?? 0, before = state.seen[group] ?? 0;
  if (n <= before) return;
  set({ seen: { ...state.seen, [group]: n } });
  try { await send("POST", url(group, "/seen"), { n }); }
  catch { if (state.seen[group] === n) set({ seen: { ...state.seen, [group]: before } }); }
}

const post = (x: Sent) => queue({ key: `chat:${x.id}`, method: "PUT", path: url(x.group, `/${x.id}`), body: { text: x.text }, label: "Your message" }, true);
export function write(group: string, text: string) {
  const x: Sent = { id: crypto.randomUUID(), group, text, at: now() };
  set({ sent: [...state.sent, x] }); post(x);
}
export function again(x: Sent) { const y = { ...x, at: now(), failed: false }; set({ sent: [...state.sent.filter((s) => s.id !== x.id), y] }); post(y); }
export function discard(x: Sent) { cancel(`chat:${x.id}`); set({ sent: state.sent.filter((s) => s.id !== x.id) }); }
export async function remove(group: string, m: ChatMessage): Promise<boolean> {
  try { await send("DELETE", url(group, `/${m.id}`)); } catch (e) { toast(message(e), true); return false; }
  change(group, { messages: talkOf(state, group).messages.map((x) => (x.id === m.id ? { ...x, text: null } : x)) });
  void refresh();
  return true;
}
export async function showOc(group: string, m: ChatMessage): Promise<boolean> {
  try { await send("POST", url(group, `/${m.id}/report`)); } catch (e) { toast(message(e), true); return false; }
  toast("The OC has this message now. The answer appears under Guide."); void refresh();
  return true;
}
/* Direct chats. A person is found by name, then the chat is opened; the peer is kept here until the first message makes the chat show in the briefs. */
export const findPeople = (q: string): Promise<Peer[]> => get<Peer[]>(`/people/find?q=${encodeURIComponent(q)}`);
export const peerIn = (c: Chats, group: string): Peer | undefined => getState().boot?.chats?.find((b) => b.group === group)?.peer ?? c.peers[group];
export async function openWith(p: Peer): Promise<string | null> {
  try {
    const { group } = await send<{ group: string }>("POST", `/chats/with/${encodeURIComponent(p.id)}`);
    set({ peers: { ...state.peers, [group]: p } });
    return group;
  } catch (e) { toast(message(e), true); return null; }
}
export const blockedPeople = (): Promise<Peer[]> => get<Peer[]>("/blocks");
export async function block(p: Peer, on: boolean): Promise<boolean> {
  try { await send(on ? "PUT" : "DELETE", `/blocks/${encodeURIComponent(p.id)}`); } catch (e) { toast(message(e), true); return false; }
  toast(on ? `${p.name} is blocked. You will not get anything from them.` : `${p.name} is not blocked any more.`);
  return true;
}
export async function mute(group: string, muted: boolean) {
  const before = talkOf(state, group).muted;
  change(group, { muted });
  try { await send("PUT", url(group, "/muted"), { muted }); void refresh(); } catch (e) { change(group, { muted: before }); toast(message(e), true); }
}

const asking = new Set<string>();
let screen: string | null = null;
/* The chat a person looks at now, or none. Leaving a chat drops it from whole so it catches up when opened again. */
export function onScreen(group: string | null) {
  if (screen && screen !== group) whole.delete(screen);
  screen = group;
  const ready = watch(group);
  if (group && state.line && !whole.has(group)) void (ready ? fresh(group) : look(group));
}
export function startChat() {
  const line = startStream(() => { const s = getState(); return s.phase === "in" && flag("chat") && !!s.boot?.chats?.length; }, {
    up: (up) => { whole.clear(); set({ line: up }); if (up) sendNow(); if (up && screen) void fresh(screen); },
    at: (g) => { if (g && g === screen && state.line) void fresh(g); },
    chat: (data) => arrived(JSON.parse(data) as ChatStreamEvent)
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushWrite(); });
  addEventListener("pagehide", flushWrite);
  subscribe(() => {
    const s = getState(), me = s.boot?.person.id;
    line();
    if (!me) return;
    /* Another person uses this phone now. */
    if (state.person !== me) { cancelWrite(); localStorage.removeItem(KEY); set({ ...empty, person: me, line: state.line }); }
    for (const g of new Set(state.sent.filter((x) => !x.failed && !waiting(s, `chat:${x.id}`)).map((x) => x.group))) {
      /* With the line open the message comes back by itself. Ask only when it does not. */
      if (state.line && whole.has(g)) { if (!asking.has(g)) { asking.add(g); setTimeout(() => { asking.delete(g); if (state.sent.some((x) => x.group === g && !x.failed && !waiting(getState(), `chat:${x.id}`))) void look(g); }, 1500); } }
      else void look(g);
    }
  });
  atSignOut.push(async () => { clearTimeout(refreshTimer); refreshTimer = 0; cancelWrite(); state = empty; localStorage.removeItem(KEY); listeners.forEach((l) => l()); });
}
