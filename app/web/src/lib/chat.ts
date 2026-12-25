/* The chats on this phone. What I write waits in the outbox of the app; what others write is asked for while a chat is open. */
import { useSyncExternalStore } from "react";
import type { ChatBrief, ChatMessage, ChatPage } from "../../../shared/chat.ts";
import { ApiError, get, now, send } from "./api.ts";
import { atSignOut, cancel, flag, getState, message, queue, refresh, subscribe, toast, waiting, type State } from "./store.ts";

/* live: this list was read from the server since the app opened. */
export interface Talk { messages: ChatMessage[]; rev: number; more: boolean; muted: boolean; live: boolean; error: string }
export interface Sent { id: string; group: string; text: string; at: number; failed?: boolean }
interface Chats { person: string | null; talks: Record<string, Talk>; sent: Sent[]; seen: Record<string, number> }

const KEY = "il27.chat", KEEP = 40;
const none: Talk = { messages: [], rev: 0, more: false, muted: false, live: false, error: "" }, empty: Chats = { person: null, talks: {}, sent: [], seen: {} };
const kept = (): Chats => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    return v && typeof v.person === "string" && v.talks ? { ...empty, person: v.person, talks: Object.fromEntries(Object.entries(v.talks as Record<string, ChatMessage[]>).filter(([, m]) => Array.isArray(m)).map(([g, messages]) => [g, { ...none, messages }])) } : empty;
  } catch { return empty; }
};
let state: Chats = kept();
const listeners = new Set<() => void>();
const set = (p: Partial<Chats>) => {
  state = { ...state, ...p };
  if (p.talks) try { localStorage.setItem(KEY, JSON.stringify({ person: state.person, talks: Object.fromEntries(Object.entries(state.talks).map(([g, t]) => [g, t.messages.slice(-KEEP)])) })); } catch { /* shown, not kept */ }
  listeners.forEach((l) => l());
};
const change = (group: string, p: Partial<Talk>) => set({ talks: { ...state.talks, [group]: { ...(state.talks[group] ?? none), ...p } } });
export const useChats = (): Chats => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
export const talkOf = (c: Chats, group: string): Talk => c.talks[group] ?? none;

/* After opening a chat the number goes at once, before the next refresh. */
export const unreadOf = (c: Chats, b: ChatBrief): number => (b.last && (c.seen[b.group] ?? 0) >= b.last.n ? 0 : b.unread);
export const anyUnread = (c: Chats, s: State): boolean => flag("chat") && !!s.boot?.chats?.some((b) => !b.muted && unreadOf(c, b) > 0);

/* Mine that the server has not shown back yet, also the ones written before the app was closed. */
const PATH = /^\/chats\/([^/]+)\/([^/]+)$/;
export function sentOf(c: Chats, s: State, group: string): Sent[] {
  const early = s.outbox.flatMap((p) => { const m = p.method === "PUT" && p.key.startsWith("chat:") ? PATH.exec(p.path) : null; return m && !c.sent.some((x) => x.id === m[2]) ? [{ id: m[2], group: decodeURIComponent(m[1]), text: (p.body as { text: string }).text, at: 0 }] : []; });
  const there = new Set(talkOf(c, group).messages.map((m) => m.id));
  return [...early, ...c.sent].filter((x) => x.group === group && !there.has(x.id));
}
const url = (group: string, rest = "") => `/chats/${encodeURIComponent(group)}${rest}`;

function merge(old: ChatMessage[], fresh: ChatMessage[], cut: boolean): ChatMessage[] {
  const by = new Map(old.map((m) => [m.id, m])), first = old[0]?.n ?? 0;
  /* A change of a message further back than this phone shows. */
  for (const m of fresh) if (by.has(m.id) || !cut || m.n > first) by.set(m.id, m);
  return [...by.values()].sort((a, b) => a.n - b.n);
}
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
export async function older(group: string): Promise<void> {
  const t = talkOf(state, group);
  if (!t.live || !t.more || !t.messages.length) return;
  try { const page = await get<ChatPage>(url(group, `?before=${t.messages[0].n}`)); change(group, { messages: merge(page.messages, talkOf(state, group).messages, false), more: page.more }); }
  catch (e) { toast(message(e), true); }
}
export async function markSeen(group: string): Promise<void> {
  const n = talkOf(state, group).messages.at(-1)?.n ?? 0, before = state.seen[group] ?? 0;
  if (n <= before) return;
  set({ seen: { ...state.seen, [group]: n } });
  try { await send("POST", url(group, "/seen"), { n }); }
  catch { if (state.seen[group] === n) set({ seen: { ...state.seen, [group]: before } }); }
}

const post = (x: Sent) => queue({ key: `chat:${x.id}`, method: "PUT", path: url(x.group, `/${x.id}`), body: { text: x.text }, label: "Your message" });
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
export async function mute(group: string, muted: boolean) {
  const before = talkOf(state, group).muted;
  change(group, { muted });
  try { await send("PUT", url(group, "/muted"), { muted }); void refresh(); } catch (e) { change(group, { muted: before }); toast(message(e), true); }
}

export function startChat() {
  subscribe(() => {
    const s = getState(), me = s.boot?.person.id;
    if (!me) return;
    /* Another person uses this phone now. */
    if (state.person !== me) set({ ...empty, person: me });
    for (const g of new Set(state.sent.filter((x) => !x.failed && !waiting(s, `chat:${x.id}`)).map((x) => x.group))) void look(g);
  });
  atSignOut.push(async () => { state = empty; localStorage.removeItem(KEY); listeners.forEach((l) => l()); });
}
