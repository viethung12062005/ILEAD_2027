/* OC mode: one set of screens for a phone in the hall and a laptop at the desk. */
import { useEffect, useState } from "react";
import type { Duty } from "../../../shared/types.ts";
import type { Attention } from "../../../shared/oc.ts";
import { Empty, Guard, Icon, Link, type IconName } from "../ui.tsx";
import { getState, signOut, toast } from "../lib/store.ts";
import { go } from "../lib/router.ts";
import { can, forgetLists, Screen, Selvedge, useAsk, useLoad, useMe } from "./kit.tsx";
import { unsent } from "./scans.ts";
import { Now } from "./now.tsx";
import { Scan } from "./scan.tsx";
import { Decisions, People } from "./people.tsx";
import { Maps } from "./maps.tsx";
import { Guests } from "./guests.tsx";
import { Buses, Desk, Rooms } from "./places.tsx";
import { HelpQueue, Incidents } from "./care.tsx";
import { AgendaDesk } from "./agenda.tsx";
import { Meals } from "./meals.tsx";
import { Messages } from "./messages.tsx";
import { PhotoDesk } from "./photos.tsx";
import { Roster, Tasks } from "./roster.tsx";
import { Stage, StageView } from "./stage.tsx";
import { Feedback } from "./feedback.tsx";
import { Print } from "./print.tsx";
import { Merch } from "./merch.tsx";
import { Sheets } from "./sheets.tsx";
import { SettingsDesk } from "./settings.tsx";
import "./oc.css";

/* Area, name, duties that open it (none: every OC member), picture on a phone, group in the menu. */
const AREAS: [string, string, Duty[], IconName, string][] = [
  ["", "Now", [], "today", "People"], ["scan", "Scan", ["scan"], "scan", "People"], ["desk", "Arrivals", ["scan", "people"], "wear", "People"], ["people", "People", ["people"], "mine", "People"], ["guests", "International guests", ["people"], "wear", "People"],
  ["rooms", "Rooms", ["people", "scan", "logistics"], "bag", "Places"], ["buses", "Buses", ["scan", "logistics"], "pin", "Places"], ["meals", "Meals", ["logistics"], "guide", "Places"], ["merch", "Merchandise", ["merch", "finance"], "bag", "Places"], ["maps", "Maps", ["logistics", "admin"], "pin", "Places"], ["print", "Print lists", ["logistics", "people", "admin"], "guide", "Places"],
  ["help", "Help requests", ["care"], "phone", "Care"], ["incidents", "Incidents", ["care", "admin"], "light", "Care"], ["feedback", "Feedback", ["care", "admin"], "check", "Care"],
  ["agenda", "Agenda", ["agenda"], "agenda", "Programme"], ["messages", "Messages", ["messages"], "bell", "Programme"], ["photos", "Photos", ["messages", "care", "admin"], "camera", "Programme"], ["stage", "Stage", ["stage"], "light", "Programme"], ["roster", "Roster", [], "mine", "Programme"], ["tasks", "Run sheet", ["scan"], "check", "Programme"],
  ["sheets", "Google Sheets", ["admin", "logistics"], "agenda", "System"], ["settings", "Settings", ["admin"], "guide", "System"]
];
const SHORT: Record<string, string> = { merch: "Merch", help: "Help", desk: "Arrivals" };
const FIRST = ["scan", "help", "merch", "people", "buses", "agenda", "messages", "roster"];

export default function Oc({ path }: { path: string }) {
  const area = path.startsWith("/oc") ? path.split("/")[2] ?? "" : "", me = useMe(), mine = AREAS.filter(([, , d]) => !d.length || can(me.duties, ...d)), seen = useLoad<{ items: Attention[] }>("/oc/attention", 30_000), urgent = seen.data?.items.filter((i) => i.level === "now").length ?? 0;
  if (area === "wall") return <StageView id={path.split("/")[3]} />;
  const ok = area === "more" || area === "decisions" || mine.some(([a]) => a === area), tabs = [mine[0], ...FIRST.map((f) => mine.find(([a]) => a === f)).filter((a) => !!a)].slice(0, 4), groups = [...new Set(mine.map((a) => a[4]))];
  const Body = { "": Now, scan: Scan, desk: Desk, people: People, decisions: Decisions, guests: Guests, rooms: Rooms, buses: Buses, meals: Meals, maps: Maps, print: Print, merch: Merch, help: HelpQueue, incidents: Incidents, agenda: AgendaDesk, messages: Messages, photos: PhotoDesk, feedback: Feedback, stage: Stage, roster: Roster, tasks: Tasks, sheets: Sheets, settings: SettingsDesk }[area];
  return <div className="oc"><Selvedge />
    <nav className="side" aria-label="OC areas"><img className="side-logo" src="/art/ilead-2027.webp" alt="ILEAD 2027" />
      {groups.map((g) => <div key={g}><h2>{g}</h2>{mine.filter((a) => a[4] === g).map(([a, l]) => <Link key={a} to={`/oc${a && `/${a}`}`} className={a === area ? "on" : ""}>{l}{!a && urgent > 0 && <b>{urgent}</b>}</Link>)}</div>)}
      <div className="side-foot"><p>{me.name}</p><Leave /></div></nav>
    {area === "more" ? <More mine={mine} tabs={tabs.map((x) => x[0])} /> : ok && Body ? <Guard key={area}><Body /></Guard> : <Screen title="Not for you" parent="/oc"><Empty title="This area belongs to another team">Ask the person who manages duties if you need it.</Empty></Screen>}
    <nav className="tabs" aria-label="OC">{tabs.map(([a, l, , i]) => <Link key={a} to={`/oc${a && `/${a}`}`} className={`tab ${a === area ? "on" : ""}`}><Icon n={i} /><span>{SHORT[a] ?? l}</span></Link>)}
      <Link to="/oc/more" className={`tab ${!tabs.some(([a]) => a === area) ? "on" : ""}`}><Icon n="more" /><span>More</span></Link></nav>
  </div>;
}
function Leave() {
  const { ask, asking } = useAsk(), delegate = !!getState().boot;
  const out = () => { const n = unsent(); ask({ title: "Sign out", text: n ? `${n} scans on this device are not sent yet. They are lost when you sign out.` : "You need your OC account to come back.", yes: "Sign out", danger: n > 0, run: async () => { try { await signOut(); forgetLists(); go("/", true); } catch { toast("Signing out needs a connection.", true); return false; } } }); };
  return <>{delegate && <button onClick={() => go("/")}>My own app</button>}<button onClick={out}>Sign out</button>{asking}</>;
}
function More({ mine, tabs }: { mine: typeof AREAS; tabs: string[] }) {
  const [n] = useState(unsent), rest = mine.filter(([a]) => !tabs.includes(a)), me = useMe();
  useEffect(() => { scrollTo(0, 0); }, []);
  return <Screen title="More">{[...new Set(rest.map((a) => a[4]))].map((g) => <section className="section" key={g}><div className="section-head"><h2>{g}</h2></div>{rest.filter((a) => a[4] === g).map(([a, l, , i]) => <Link key={a} to={`/oc/${a}`} className="row"><Icon n={i} size={22} /><span className="row-main"><span className="row-title">{l}</span></span><Icon n="next" size={18} /></Link>)}</section>)}
    <section className="section leave"><div className="section-head"><h2>{me.name}</h2></div>{n > 0 && <p className="hint"><b>{n} scans are not sent yet.</b></p>}<Leave /></section></Screen>;
}
