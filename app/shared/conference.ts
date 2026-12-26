/* Conference calendar and the package rules, in one place (BUSINESS_ANALYSIS.md BR-05 to BR-07). All instants are epoch ms; the venue is UTC+7. */
import type { Half, Kind } from "./types.ts";

export const ZONE = "Asia/Ho_Chi_Minh";
export const DAYS = [
  { date: "2027-01-27", theme: "Threads of Us" },
  { date: "2027-01-28", theme: "Threads Across Cultures" },
  { date: "2027-01-29", theme: "Patterns of Possibilities" },
  { date: "2027-01-30", theme: "The Weaving" },
  { date: "2027-01-31", theme: "Silk Without Borders" }
] as const;

export const at = (date: string, time: string): number => Date.parse(`${date}T${time}:00+07:00`);
/* Vietnam is UTC+7 all year, so a sum is enough. Lists ask these hundreds of times; Intl is many times slower. A test compares both. */
const venue = (ms: number): Date => new Date(ms + 7 * 3600_000);
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
/* "2027-01-28" of an instant, at the venue. */
export const dayOf = (ms: number): string => venue(ms).toISOString().slice(0, 10);
export const timeOf = (ms: number): string => venue(ms).toISOString().slice(11, 16);
export const dateLabel = (ms: number): string => { const d = venue(ms); return `${WEEK[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
export const dayNumber = (date: string): number => DAYS.findIndex((d) => d.date === date) + 1;

export const APP_CLOSES = at("2027-02-14", "00:00");
/* Thirty days after the conference the photos are deleted from the server. */
export const PHOTOS_DELETED = at("2027-03-02", "00:00");

/* Quiet hours at the venue, for everything that can wait: 22:30 to 06:30. Returns when they end, or null outside them. */
export function quietUntil(now: number): number | null {
  const t = timeOf(now);
  if (t >= "22:30") return at(dayOf(now + 86_400_000), "06:30");
  return t < "06:30" ? at(dayOf(now), "06:30") : null;
}

/* When a person is at the conference. The Day 3 handover hours follow the draft plan and are expected to change. */
export function presence(p: { kind: Kind; half: Half }): [number, number] {
  if (p.kind === "night") return [at("2027-01-30", "17:00"), at("2027-01-30", "23:59")];
  if (p.half === "half1") return [at("2027-01-27", "00:00"), at("2027-01-29", "18:15")];
  if (p.half === "half2") return [at("2027-01-29", "11:00"), at("2027-01-31", "23:59")];
  return [at("2027-01-27", "00:00"), at("2027-01-31", "23:59")];
}

/* One breakfast after every night of the package. */
export function breakfastDays(p: { kind: Kind; half: Half }): string[] {
  if (p.kind === "night") return [];
  if (p.half === "half1") return ["2027-01-28", "2027-01-29"];
  if (p.half === "half2") return ["2027-01-30", "2027-01-31"];
  return DAYS.slice(1).map((d) => d.date);
}
