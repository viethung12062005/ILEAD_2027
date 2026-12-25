import { useEffect, useState } from "react";
import { APP_CLOSES, at, DAYS, dayOf } from "../../../shared/conference.ts";
import type { Item } from "../../../shared/types.ts";
import { now } from "./api.ts";

export function useNow(every = 15_000): number {
  const [t, setT] = useState(now);
  useEffect(() => {
    const tick = () => setT(now()), id = setInterval(tick, every);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [every]);
  return t;
}
export const START = at(DAYS[0].date, "05:00"), END = at(DAYS[4].date, "20:00");
export const phaseOf = (t: number): "before" | "live" | "after" => (t < START ? "before" : t < END ? "live" : "after");
export const closed = (t: number) => t >= APP_CLOSES;
/* The conference day to show first: today, or the nearest one. */
export const dayIndex = (t: number) => { const i = DAYS.findIndex((d) => d.date === dayOf(t)); return i >= 0 ? i : t < START ? 0 : 4; };
export function span(ms: number): string {
  const m = Math.max(0, Math.ceil(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return r ? `${h} h ${r} min` : `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 day" : `${d} days`;
}
export function nowNext(items: Item[], t: number) {
  const mine = items.filter((i) => i.mine);
  const on = mine.filter((i) => i.startsAt <= t && t < i.endsAt).sort((a, b) => b.startsAt - a.startsAt)[0] ?? null;
  return { on, next: mine.filter((i) => i.startsAt > t).sort((a, b) => a.startsAt - b.startsAt)[0] ?? null };
}
/* Dawn, day, dusk and night at Tam Chuc in late January. */
export function sky(t: number): "dawn" | "day" | "dusk" | "night" {
  const h = ((t / 3_600_000 + 7) % 24 + 24) % 24;
  return h < 5.5 || h >= 18.5 ? "night" : h < 8 ? "dawn" : h < 16.5 ? "day" : "dusk";
}
