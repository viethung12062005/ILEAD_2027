import { useEffect, useRef, useState } from "react";
import { at, dateLabel, DAYS, dayOf, presence, timeOf } from "../../../shared/conference.ts";
import type { Item } from "../../../shared/types.ts";
import { dayIndex, useNow } from "../lib/time.ts";
import { pinOf } from "../../../shared/maps.ts";
import { calendar } from "../lib/ics.ts";
import { handOver } from "../lib/picture.ts";
import { flag, toast, useApp } from "../lib/store.ts";
import { Choice, Empty, Icon, Link, Page, Row, Section } from "../ui.tsx";

const save = (items: Item[], t: number) => void handOver(new Blob([calendar(items, t)], { type: "text/calendar;charset=utf-8" }), "ilead-2027.ics").catch(() => toast("The calendar file could not be made. Try again.", true));
let kept: { day: number; all: boolean } | null = null;
export function Agenda() {
  const { boot } = useApp(), t = useNow(), b = boot!;
  const [from, to] = presence(b.person), days = DAYS.map((d, n) => ({ ...d, n, here: d.date >= dayOf(from) && d.date <= dayOf(to) }));
  const [day, setDay] = useState(() => kept?.day ?? (days[dayIndex(t)].here ? dayIndex(t) : days.find((d) => d.here)!.n)), [all, setAll] = useState(kept?.all ?? false);
  useEffect(() => { kept = { day, all }; }, [day, all]);
  /* Opening the current day starts at what is happening now, with the earlier sessions above. */
  const line = useRef<HTMLOListElement>(null);
  useEffect(() => { const next = line.current?.querySelector(".stop:not(.past)"); if (next && scrollY < 10 && next.getBoundingClientRect().bottom > innerHeight - 90) next.scrollIntoView({ block: "center" }); }, [day]);
  const list = b.items.filter((i) => dayOf(i.startsAt) === DAYS[day].date && (all || i.mine));
  return (
    <Page title="Agenda">
      <div className="days" role="group" aria-label="Day">{days.map((d) => <button key={d.date} aria-pressed={d.n === day} className={d.here ? "" : "away"} onClick={() => setDay(d.n)}><small>{dateLabel(at(d.date, "12:00")).slice(0, 3)}</small>{Number(d.date.slice(8))}</button>)}</div>
      <div className="agenda-head"><p className="theme">{DAYS[day].theme}</p><Choice label="Which sessions" value={all ? "all" : "mine"} options={[["mine", "My day"], ["all", "Everything"]]} onChange={(v) => setAll(v === "all")} /></div>
      {list.length ? <ol className="line" ref={line}>{list.map((i) => <Stop key={i.id} i={i} t={t} all={all} />)}</ol>
        : <Empty title="Nothing for you on this day">{days[day].here ? "Choose Everything to see the full program." : "Your package does not include this day. Choose Everything to see what the others do."}</Empty>}
      {b.items.some((i) => i.mine && i.endsAt > t) && <Section><Row title="Add my days to the calendar" sub="Your phone or laptop calendar. Later changes show only here" onClick={() => save(b.items.filter((i) => i.mine && i.endsAt > t), t)} /></Section>}
    </Page>
  );
}
function Stop({ i, t, all }: { i: Item; t: number; all: boolean }) {
  const state = t >= i.endsAt ? "past" : t >= i.startsAt ? "live" : "", light = i.kind === "meal" || i.kind === "break";
  return (
    <li className={`stop ${state} ${light ? "light" : ""} ${all && !i.mine ? "other" : ""}`}>
      <Link to={`/session/${i.id}`}><time>{timeOf(i.startsAt)}<small>{timeOf(i.endsAt)}</small></time><i className="knot" />
        <span className="stop-main"><span className="stop-title">{i.title}</span><span className="stop-place">{state === "live" && <b>Now. </b>}{i.place}{all && i.mine && ", yours"}</span>
          {i.change && <span className="changed">{i.change.startsAt ? `Was ${timeOf(i.change.startsAt)}. ` : i.change.place ? `Was at ${i.change.place}. ` : ""}{i.change.reason}</span>}</span></Link>
    </li>
  );
}

export function Session({ id }: { id: string }) {
  const { boot } = useApp(), t = useNow(), i = boot!.items.find((x) => x.id === id);
  if (!i) return <Page title="Session" parent="/agenda"><Empty title="This session is no longer in the agenda">Go back to the agenda to see the current plan.</Empty></Page>;
  const joined = boot!.threads.some((x) => x.kind === "session" && x.id === `session:${i.id}`), on = t >= i.startsAt && t < i.endsAt;
  return (
    <Page title="Session" parent="/agenda" className="session">
      <p className="session-when">{dateLabel(i.startsAt)}, {timeOf(i.startsAt)} to {timeOf(i.endsAt)}{on && <b> Now</b>}</p>
      <h2 className="session-title">{i.title}</h2>
      {i.change && <p className="notice"><strong>This changed at {timeOf(i.change.at)}.</strong> {i.change.startsAt ? `It was planned for ${timeOf(i.change.startsAt)}. ` : ""}{i.change.place ? `It was planned at ${i.change.place}. ` : ""}{i.change.reason}</p>}
      <dl className="facts">
        <div><dt><Icon n="pin" /><span className="sr">Place</span></dt><dd>{i.place}{pinOf(boot!.maps, i.place) && <> <Link to={`/map/${encodeURIComponent(i.place)}`} className="text-link">Show on the map</Link></>}</dd></div>
        {i.wear && <div><dt><Icon n="wear" /><span className="sr">Wear</span></dt><dd>{i.wear}</dd></div>}
        {i.bring && <div><dt><Icon n="bag" /><span className="sr">Bring</span></dt><dd>{i.bring}</dd></div>}
      </dl>
      {i.about && <p className="lead">{i.about}</p>}
      {!i.mine && <p className="notice">This session is for another group. Your own plan is under My day.</p>}
      <Section>
        {joined && flag("weave") ? <Row to="/weave" title="You were here" sub="This session is a thread in My Weave" /> : !joined && i.mine && i.gate && t < i.endsAt && <Row to="/pass" title="Have your pass ready" sub="The OC scans it at the door" />}
        {flag("weave") && i.mine && t >= i.startsAt && <Row to="/weave" title="Write down a thought" sub="Only you can read it" />}
        {flag("feedback") && i.mine && t >= i.startsAt && ["plenary", "track", "evening", "activity"].includes(i.kind) && <Row to="/rate" title="Rate this session" sub="Stars, with or without a comment" />}
        {i.mine && t < i.startsAt && <Row title="Add to my calendar" sub="Later changes show only in this app" onClick={() => save([i], t)} />}
      </Section>
    </Page>
  );
}
