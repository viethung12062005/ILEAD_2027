/* The open streams of the phones: one or a few for each person, kept in the memory of this copy of the server. */
import crypto from "node:crypto";
import { frame, HttpError, type Res, type Stream } from "./http.ts";
import type { ChatBrief, ChatBriefEvent } from "../../../shared/chat.ts";

/* Cloudflare cuts an answer that is silent for 125 seconds. A phone also uses the beat to notice a dead connection. */
const BEAT = 20_000, BRIEF_WAIT = 3000;
/* A stream ends after about ten minutes and the phone connects again: that checks its sign-in anew. */
const LIFE = 10 * 60_000, PER_PERSON = 4, ALL = 1500;
interface PendingBrief { add: number; first: number | null; last: ChatBrief["last"]; deleted: boolean }
interface Open {
  out: Stream; at: string | null; atN: number; session: string; line: string; v: number;
  briefs: Map<string, PendingBrief>; briefAt: Map<string, number>; timers: Map<string, NodeJS.Timeout>;
}
export interface OpenLine {
  readonly at: string | null; readonly v: number;
  write(event: Buffer): void;
  brief(group: string, add: number, first: number | null, last: ChatBrief["last"], deleted: boolean): void;
}
const BEAT_FRAME = frame("beat", {}), REPLACED = frame("replaced", {});

function flushBrief(o: Open, group: string) {
  const b = o.briefs.get(group);
  if (!b) return;
  o.briefs.delete(group);
  if (o.at === group) return;
  o.briefAt.set(group, Date.now());
  const ev: ChatBriefEvent = {
    g: group, u: b.add,
    ...(b.first !== null ? { f: b.first } : {}),
    ...(b.last ? { l: b.last.mine ? [b.last.n, b.last.name, b.last.text, b.last.at, 1] : [b.last.n, b.last.name, b.last.text, b.last.at] } : {}),
    ...(b.deleted ? { d: 1 } : {})
  };
  o.out.write(frame("chat", ev));
}

export function createStreams() {
  const people = new Map<string, Set<Open>>();
  let count = 0, timer: NodeJS.Timeout | null = null;
  const each = (fn: (o: Open) => void) => { for (const set of people.values()) for (const o of set) fn(o); };
  const dropBrief = (o: Open, group: string) => { const t = o.timers.get(group); if (t) { clearTimeout(t); o.timers.delete(group); } o.briefs.delete(group); };
  const queueBrief = (o: Open, group: string, add: number, first: number | null, last: ChatBrief["last"], deleted: boolean) => {
    const b = o.briefs.get(group) ?? { add: 0, first: null, last: null, deleted: false };
    b.add += add;
    if (first !== null && (b.first === null || first < b.first)) b.first = first;
    if (deleted) b.deleted = true;
    if (last && (!b.last || last.n > b.last.n)) b.last = last;
    o.briefs.set(group, b);
    const wait = BRIEF_WAIT - (Date.now() - (o.briefAt.get(group) ?? 0));
    if (wait <= 0) { const t = o.timers.get(group); if (t) { clearTimeout(t); o.timers.delete(group); } flushBrief(o, group); }
    else if (!o.timers.has(group)) o.timers.set(group, setTimeout(() => { o.timers.delete(group); flushBrief(o, group); }, wait).unref());
  };
  return {
    /* at: the chat this phone has on its screen. session: the sign-in the line belongs to. v: wire format (1 old, 2 compact). */
    open(person: string, session: string, at: string | null, v = 1): Res {
      if (count >= ALL) throw new HttpError(503, "Too many phones are connected.", "busy");
      return { stream(out) {
        const mine = people.get(person) ?? new Set<Open>(), me: Open = { out, at, atN: 0, session, line: crypto.randomUUID(), v, briefs: new Map(), briefAt: new Map(), timers: new Map() };
        people.set(person, mine); mine.add(me); count++;
        const life = setTimeout(() => out.end(), LIFE * (0.8 + Math.random() * 0.4)).unref();
        timer ??= setInterval(() => each((o) => o.out.write(BEAT_FRAME)), BEAT).unref();
        out.onEnd(() => {
          clearTimeout(life); for (const t of me.timers.values()) clearTimeout(t); me.timers.clear(); me.briefs.clear();
          mine.delete(me); count--;
          if (!mine.size && people.get(person) === mine) people.delete(person);
          if (!count && timer) { clearInterval(timer); timer = null; }
        });
        /* The oldest window goes back to asking now and then. Told so, it does not push out the next one. */
        if (mine.size > PER_PERSON) { const old = mine.values().next().value!; old.out.write(REPLACED); old.out.end(); }
        out.write(frame("ready", { line: me.line }));
      } };
    },
    anybody: () => count > 0,
    has: (person: string) => people.has(person),
    /* The phone went to another screen. The line stays. Older out-of-order PUTs (lower n) are ignored. */
    look(person: string, line: string, at: string | null, n?: number) {
      for (const o of people.get(person) ?? []) if (o.line === line) {
        if (n !== undefined) { if (n < o.atN) return; o.atN = n; }
        o.at = at; if (at !== null) dropBrief(o, at);
      }
    },
    looks(person: string, at: string) { for (const o of people.get(person) ?? []) if (o.at === at) return true; return false; },
    deliver(person: string, fn: (o: OpenLine) => void) {
      for (const o of people.get(person) ?? []) fn({ at: o.at, v: o.v, write: (e) => o.out.write(e), brief: (g, a, f, l, d) => queueBrief(o, g, a, f, l, d) });
    },
    write(person: string, event: Buffer) { for (const o of people.get(person) ?? []) o.out.write(event); },
    signedOut(session: string) { each((o) => { if (o.session === session) o.out.end(); }); },
    endAll: () => each((o) => o.out.end())
  };
}
