/* Getting to the venue and home again, and the people who look after an international guest. Used by the API and the web app.
   PUT  /me/travel                     Travel; every field is replaced, null clears it
   PUT  /oc/people/:id/travel          [people] the same body; a WhatsApp number can only be given by its owner
   PUT  /oc/people/:id/buddy           [people] { buddyId, backupId }   for an international guest
   GET  /oc/guests                     [people] -> { guests: Guest[] }
   POST /me/session/:item/count        a facilitator of the track { count, at }   -> the OC sees it next to the expected number */
import { at } from "./conference.ts";
import type { Half, Kind } from "./types.ts";

export const WAYS = ["bus", "pickup", "taxi", "own"] as const;
export type Way = (typeof WAYS)[number];
export const WAY_NAMES: Record<Way, string> = { bus: "ILEAD bus", pickup: "Picked up by the OC", taxi: "Taxi or ride app", own: "My own way" };
export interface Travel { arrivesAt: number | null; arrivesHow: Way | null; flightIn: string | null; leavesAt: number | null; flightOut: string | null; whatsapp: string | null }
export const NO_TRAVEL: Travel = { arrivesAt: null, arrivesHow: null, flightIn: null, leavesAt: null, flightOut: null, whatsapp: null };
/* "guest": the reader looks after this person. */
export interface Buddy { id: string; name: string; committee: string; role: "buddy" | "backup" | "guest"; whatsapp: string | null; travel?: { arrivesAt: number | null; flightIn: string | null } }
export interface Guest { id: string; name: string; committee: string; country: string | null; arrivedAt: number | null; travel: Travel; buddy: { id: string; name: string } | null; backup: { id: string; name: string } | null }

/* Trips outside this window are typing mistakes. */
export const TRAVEL_FROM = at("2027-01-15", "00:00"), TRAVEL_UNTIL = at("2027-02-14", "00:00");
/* The buses for everybody else arrive together, so only these people are asked when they come. */
export const asksArrival = (p: { kind: Kind; half: Half }): boolean => p.kind === "idg" || p.kind === "night" || p.half === "half2";
export const asksFlight = (p: { kind: Kind; half: Half }): boolean => p.kind !== "oc" && p.kind !== "night" && p.half !== "half1";

/* About two hours of road to the airport, and two hours there. */
export const AIRPORT_NEEDS = 4 * 3600_000;
export const tight = (busLeavesAt: number | null, flightAt: number | null): boolean => busLeavesAt !== null && flightAt !== null && flightAt - busLeavesAt < AIRPORT_NEEDS;

/* "+84 912 345 678" -> "+84912345678"; null when it is not an international number. */
export function phoneOf(v: string): string | null {
  const s = v.replace(/[\s().-]/g, "").replace(/^00/, "+");
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}
export const whatsappLink = (phone: string): string => `https://wa.me/${phone.replace("+", "")}`;
