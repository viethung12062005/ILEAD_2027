/* Day colors, and evening colors from 18:00 for the dark hall. The person can fix either. */
import { now } from "./lib/api.ts";
export type Theme = "auto" | "day" | "evening";
export const themeChoice = (): Theme => { const v = localStorage.getItem("il27.theme"); return v === "day" || v === "evening" ? v : "auto"; };
export function applyTheme(v: Theme = themeChoice()) {
  localStorage.setItem("il27.theme", v);
  const h = ((now() / 3_600_000 + 7) % 24 + 24) % 24;
  document.documentElement.dataset.theme = v === "auto" ? (h >= 18 || h < 5.5 ? "evening" : "day") : v;
}
