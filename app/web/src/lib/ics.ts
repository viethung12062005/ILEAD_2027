/* Sessions as a calendar file. The same session keeps its id, so adding the file again updates it. */
import type { Item } from "../../../shared/types.ts";

const safe = (s: string) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n"), utc = (ms: number) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
/* A line has at most 75 bytes; the rest goes on in the next line after a space. */
function fold(line: string): string {
  const out: string[] = []; let part = "", size = 0;
  for (const c of line) { const n = new TextEncoder().encode(c).length; if (size + n > 74) { out.push(part); part = " "; size = 1; } part += c; size += n; }
  return [...out, part].join("\r\n");
}
export function calendar(items: Item[], now: number): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ILEAD 2027//App//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:ILEAD 2027"];
  for (const i of items) lines.push("BEGIN:VEVENT", `UID:${safe(i.id)}@ilead-2027`, `DTSTAMP:${utc(now)}`, `SEQUENCE:${Math.floor(now / 60_000)}`, `DTSTART:${utc(i.startsAt)}`, `DTEND:${utc(i.endsAt)}`, `SUMMARY:${safe(i.title)}`, `LOCATION:${safe(i.place)}`,
    ...(i.about || i.bring || i.wear ? [`DESCRIPTION:${safe([i.about, i.wear && `Wear: ${i.wear}`, i.bring && `Bring: ${i.bring}`].filter(Boolean).join("\n"))}`] : []), "END:VEVENT");
  return [...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
