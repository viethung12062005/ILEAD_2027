/* Chat of a room or a tribe. */
export const CHAT_KINDS = ["room", "tribe", "dm"] as const;
export const FIND_MIN = 2;
export const FIND_MAX = 20;
export interface Peer { id: string; name: string; committee: string }
/* GET /people/find?q=<2+ letters> -> Peer[]   POST /chats/with/:person -> { group }   PUT|DELETE /blocks/:person   GET /blocks -> Peer[] */
export const dmId = (a: string, b: string): string => (a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`);
export const CHAT_MAX = 500;
export const CHAT_PAGE = 50;

/* text is null when the writer deleted the message. */
/* rev grows with every change of the message: the higher one is the newer truth. */
export interface ChatMessage { id: string; n: number; rev: number; at: number; name: string; committee: string; leader: boolean; mine: boolean; text: string | null }
/*
   GET    /chats/:group                 -> ChatPage   the newest 50
   GET    /chats/:group?before=<n>      -> ChatPage   50 older ones
   GET    /chats/:group?after=<rev>     -> ChatPage   everything written or deleted since; ask again while `more`
   PUT    /chats/:group/:id             { text }      sending it again changes nothing
   DELETE /chats/:group/:id                           only the writer
   POST   /chats/:group/:id/report                    shows this one message to the OC, as a help request of the person
   POST   /chats/:group/seen            { n }
   PUT    /chats/:group/muted           { muted }
*/
export interface ChatPage { messages: ChatMessage[]; rev: number; more: boolean; muted: boolean }
/* In the bootstrap, one for each room or tribe of this person. */
export interface ChatBrief { group: string; peer?: Peer; unread: number; muted: boolean; last: { n: number; name: string; mine: boolean; text: string; at: number } | null }
/* One new or changed message on the stream (v1, kept for older clients during a release). */
export interface ChatEvent { group: string; rev: number; message: ChatMessage }
/* Compact message on v2 streams: [id22, n, at, name, committee, text, flags?, rev?]. flags: 1=mine, 2=leader; rev omitted when rev === n. */
export type ChatWireMsg = [id: string, n: number, at: number, name: string, committee: string, text: string | null, flags?: number, rev?: number];
/* One coalesced batch for a phone looking at this chat (v2). */
export interface ChatBatchEvent { g: string; r: number; m: ChatWireMsg[] }
/* Short update for Today when the phone is not looking at this chat (v2). f is the lowest n counted in u. */
export interface ChatBriefEvent { g: string; u: number; f?: number; l?: [n: number, name: string, text: string, at: number, mine?: 1]; d?: 1 }
export type ChatStreamEvent = ChatEvent | ChatBatchEvent | ChatBriefEvent;
export type ParsedChatEvent =
  | { kind: "full"; group: string; rev: number; messages: ChatMessage[] }
  | { kind: "brief"; group: string; add: number; first: number | null; last: ChatBrief["last"]; deleted: boolean };

export function packId(id: string): string {
  const h = id.replace(/-/g, "");
  if (h.length !== 32) return id;
  let s = "";
  for (let i = 0; i < 32; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unpackId(s: string): string {
  if (s.length !== 22) return s;
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  let h = "";
  for (let i = 0; i < b.length; i++) h += b.charCodeAt(i).toString(16).padStart(2, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function packMsg(m: ChatMessage): ChatWireMsg {
  const f = (m.mine ? 1 : 0) | (m.leader ? 2 : 0), id = packId(m.id);
  if (m.rev !== m.n) return [id, m.n, m.at, m.name, m.committee, m.text, f, m.rev];
  return f ? [id, m.n, m.at, m.name, m.committee, m.text, f] : [id, m.n, m.at, m.name, m.committee, m.text];
}
export function unpackMsg(w: ChatWireMsg): ChatMessage {
  const f = w[6] ?? 0;
  return { id: unpackId(w[0]), n: w[1], rev: w[7] ?? w[1], at: w[2], name: w[3], committee: w[4], leader: !!(f & 2), mine: !!(f & 1), text: w[5] };
}
export function unpackEvent(e: ChatStreamEvent): ParsedChatEvent {
  if ("message" in e) return { kind: "full", group: e.group, rev: e.rev, messages: [e.message] };
  if ("m" in e) return { kind: "full", group: e.g, rev: e.r, messages: e.m.map(unpackMsg) };
  return { kind: "brief", group: e.g, add: e.u, first: typeof e.f === "number" ? e.f : null, last: e.l ? { n: e.l[0], name: e.l[1], text: e.l[2], at: e.l[3], mine: !!e.l[4] } : null, deleted: !!e.d };
}
