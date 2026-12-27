/* The card of a delegate: fixed roles and topics, used by the phone and the server. */
export const ROLES = { lcp: "LC President", ogx: "Outgoing Exchange", icx: "Incoming Exchange", tm: "Talent Management", mkt: "Marketing", bd: "Partnerships", fl: "Finance and Legal", mc: "National team", other: "Another role" } as const;
export const TOPICS = {
  recruit: "Recruiting members", train: "Training a team", spirit: "Team spirit", exchange: "Selling exchange", partners: "Finding partners", money: "Managing money", content: "Content and design", video: "Photo and video",
  events: "Running events", data: "Data and tools", speak: "Public speaking", career: "Career advice", abroad: "Going abroad", english: "Practising English", food: "Good food", music: "Music and dance", sport: "Sport"
} as const;
export type Role = keyof typeof ROLES;
export type Topic = keyof typeof TOPICS;
export const TOPIC_MAX = 3;
export interface Card { role: Role; seeks: Topic[]; helps: Topic[] }
export interface MyCard extends Card { listed: boolean }
export interface CardPerson { id: string; name: string; committee: string; card: Card | null }
export interface MeetBoard { mine: MyCard | null; suggested: CardPerson[]; met: CardPerson[] }
export const SUGGEST_MAX = 12;

const both = (a: readonly Topic[], b: readonly Topic[]) => a.filter((x) => b.includes(x));
/* What two cards have for each other. */
export const fit = (me: Card, other: Card) => ({ give: both(me.helps, other.seeks), get: both(me.seeks, other.helps), role: me.role === other.role && me.role !== "other" });
export function score(me: Card, other: Card, sameCommittee: boolean): number {
  const f = fit(me, other), n = 3 * f.get.length + 3 * f.give.length + (f.role ? 2 : 0) + both(me.seeks, other.seeks).length;
  return n && !sameCommittee ? n + 1 : n;
}
