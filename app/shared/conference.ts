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
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });
/* "2027-01-28" of an instant, at the venue. */
export const dayOf = (ms: number): string => dayFmt.format(ms);
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
export const timeOf = (ms: number): string => timeFmt.format(ms);
const labelFmt = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" });
export const dateLabel = (ms: number): string => labelFmt.format(ms).replace(",", "");
export const dayNumber = (date: string): number => DAYS.findIndex((d) => d.date === date) + 1;

export const APP_CLOSES = at("2027-02-14", "00:00");
/* Thirty days after the conference the photos are deleted from the server. */
export const PHOTOS_DELETED = at("2027-03-02", "00:00");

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
