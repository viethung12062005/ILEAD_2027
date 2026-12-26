/* One line for what the desk knows about a room or a bus right now. */
import { dateLabel, dayOf, timeOf } from "../../../shared/conference.ts";
import type { Group } from "../../../shared/types.ts";

/* Text without accents and capitals, for searching. */
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
export const leaves = (at: number, t: number) => `${dayOf(at) === dayOf(t) ? "" : `${dateLabel(at)}, `}${timeOf(at)}`;
export function newsOf(g: Group, t: number): string {
  if (g.room) {
    if (g.room.key === "out") return "Your room has the key";
    if (g.room.ready) return "Ready. The key is at the OC desk";
    return g.room.nextUpdateAt && g.room.nextUpdateAt > t ? `Not ready yet. Next news at ${leaves(g.room.nextUpdateAt, t)}` : "";
  }
  const b = g.bus;
  if (!b) return "";
  if (b.state === "cancelled") return "Cancelled. Ask your bus leader or the OC";
  if (b.state === "departed") return "On the road";
  if (b.state === "arrived") return "Arrived";
  return b.departsAt ? `${b.state === "boarding" ? "Boarding now, leaves" : "Leaves"} ${leaves(b.departsAt, t)}${b.place ? `, from ${b.place}` : ""}` : "";
}
/* The registration sheet may still hold an older time, so the live value takes its place. */
export function detailsOf(g: Group): [string, string][] {
  const live = [...(g.room ? ["State", ...(g.room.floor ? ["Floor"] : [])] : []), ...(g.bus?.departsAt ? ["Leaves", "Departs"] : []), ...(g.bus?.place ? ["Meeting point"] : []), ...(g.bus?.plate ? ["Plate"] : [])];
  return [...(g.room?.floor ? [["Floor", g.room.floor] as [string, string]] : []), ...(g.bus?.plate ? [["Plate", g.bus.plate] as [string, string]] : []), ...(g.bus?.note ? [["Note", g.bus.note] as [string, string]] : []),
    ...Object.entries(g.meta).filter(([k]) => !live.includes(k))];
}
