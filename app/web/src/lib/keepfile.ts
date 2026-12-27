/* Files a person keeps after the app closes. Everything is made on the phone; nothing is sent. */
import { dateLabel, DAYS, dayOf, timeOf } from "../../../shared/conference.ts";
import type { Thread } from "../../../shared/types.ts";

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const notes = (threads: Thread[], kind: Thread["kind"]) => threads.filter((x) => x.kind === kind);

export function notesText(name: string, threads: Thread[]): string {
  const part = (title: string, list: Thread[]) => (list.length ? [title, "", ...list.map((x) => `${dateLabel(x.at)}, ${timeOf(x.at)}\n${x.label}\n`)] : []);
  return ["My notes from ILEAD 2027", name, "", ...part("PROMISES", notes(threads, "commitment")), ...part("THOUGHTS", notes(threads, "reflection"))].join("\n");
}
/* One file with its picture inside. It opens in any browser, also years later. */
export function keepsakePage(name: string, threads: Thread[], cloth: string): string {
  const list = (title: string, items: string[]) => (items.length ? `<h2>${title}</h2><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
  const days = DAYS.map((d) => ({ d, list: threads.filter((x) => x.kind === "session" && dayOf(x.at) === d.date) })).filter((x) => x.list.length);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ILEAD 2027, ${safe(name)}</title><style>body{margin:0;background:#F8E8D2;color:#123F65;font:17px/1.55 Montserrat,system-ui,sans-serif}main{max-width:620px;margin:auto;padding:48px 22px 72px}h1{font:400 40px/1.1 Georgia,serif;margin:0 0 6px}h2{font:400 25px/1.2 Georgia,serif;margin:38px 0 8px}h3{font-size:16px;margin:20px 0 2px}ul{padding:0;margin:0;list-style:none}li{padding:9px 0;border-bottom:1px solid #123F6526;white-space:pre-wrap}svg{display:block;width:100%;height:auto;margin:28px 0}small{opacity:.75}</style><main><h1>The road goes on</h1><p>${safe(name)}, ILEAD 2027, Tam Chúc, 27 to 31 January 2027</p>${cloth}${list("What I promised", notes(threads, "commitment").map((x) => safe(x.label)))}${list("What stays with me", notes(threads, "reflection").map((x) => safe(x.label)))}${list("People I met", notes(threads, "person").map((x) => `${safe(x.label)} <small>${safe(x.detail ?? "")}</small>`))}${days.length ? "<h2>Where I was</h2>" : ""}${days.map(({ d, list }) => `<h3>${safe(d.theme)}, ${dateLabel(list[0].at)}</h3><ul>${list.map((x) => `<li>${safe(x.label)}</li>`).join("")}</ul>`).join("")}</main></html>`;
}
