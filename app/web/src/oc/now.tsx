/* The first screen of every OC member: where I stand, what needs somebody, and how the conference is doing. */
import type { Attention, DeskBoard, MyShift, Shift } from "../../../shared/oc.ts";
import type { OcTask } from "../../../shared/types.ts";
import { dateLabel, dayNumber, dayOf, DAYS, timeOf } from "../../../shared/conference.ts";
import { Link, Offline, Scene } from "../ui.tsx";
import { span, useNow } from "../lib/time.ts";
import { getState } from "../lib/store.ts";
import { ago, can, Count, Nothing, Thread, useLoad, useMe, when } from "./kit.tsx";

export function Now() {
  const t = useNow(), me = useMe(), shift = useLoad<MyShift>("/me/shift", 60_000), need = useLoad<{ items: Attention[] }>("/oc/attention", 20_000), desk = useLoad<DeskBoard>(can(me.duties, "people", "scan") ? "/oc/desk" : null, 30_000), tasks = useLoad<{ tasks: OcTask[] }>(can(me.duties, "scan") ? "/oc/tasks" : null, 60_000);
  const mine = shift.data?.shifts ?? [], on = mine.filter((s) => s.startsAt <= t && t < s.endsAt), next = mine.filter((s) => s.startsAt > t).sort((a, b) => a.startsAt - b.startsAt), items = need.data?.items ?? [], n = dayNumber(dayOf(t));
  const expected = desk.data?.arrivals.reduce((a, b) => a + b.expected, 0) ?? 0, arrived = desk.data?.arrivals.reduce((a, b) => a + b.arrived, 0) ?? 0, day = tasks.data?.tasks.filter((x) => dayOf(x.dueAt) === dayOf(t)) ?? [], boot = getState().boot;
  return <main className="oc-main oc-now"><Scene t={t}><div className="scene-top"><span>{n ? `Day ${n}, ` : ""}{dateLabel(t)}, {timeOf(t)}</span></div><h1>{on.length ? on[0].station : n ? DAYS[n - 1].theme : "Before the road"}</h1></Scene><Offline />
    {desk.data && <div className="counts"><Count n={arrived} of={expected} label="Arrived" />{day.length > 0 && <Count n={day.filter((x) => x.doneBy).length} of={day.length} label="Tasks done today" />}</div>}
    <div className="cols"><div>
      {on.map((s) => <Post key={s.id} s={s} t={t} on />)}
      {next[0] && <Post s={next[0]} t={t} />}
      {shift.data && !on.length && !next.length && <Nothing title="No shift is planned for you">Your place in the roster appears here. Help is welcome at the desk.</Nothing>}
      {(shift.data?.sessions.length ?? 0) > 0 && <section className="section"><div className="section-head"><h2>My sessions</h2></div>{shift.data!.sessions.filter((s) => s.endsAt > t).map((s) => <Link key={s.itemId} to={boot ? `/session/${s.itemId}` : "/oc"} className="row"><span className="row-main"><span className="row-title">{s.title}</span><span className="row-sub">{when(s.startsAt)}, {s.place}. {s.expected} people</span></span></Link>)}</section>}
      {next.length > 1 && <section className="section"><div className="section-head"><h2>Later</h2><Link to="/oc/roster" className="text-link">Whole roster</Link></div><ul className="brief">{next.slice(1, 6).map((s) => <li key={s.id}><Link to="/oc/roster"><time>{timeOf(s.startsAt)}</time><span>{s.station}<small>{dayOf(s.startsAt) !== dayOf(t) && `${dateLabel(s.startsAt)}, `}{s.place}</small></span></Link></li>)}</ul></section>}
    </div><div><section className="section first"><div className="section-head"><h2>Needs somebody</h2></div>{items.map((i) => <Link key={i.id} to={i.link} className={`alert ${i.level}`}><i className={`knot-mark ${i.level === "now" ? "bad" : "soon"}`} /><span className="row-main"><span className="row-title">{i.title}</span><span className="row-sub">{i.detail}</span></span>{i.since && <span className="row-sub">{ago(i.since, t)}</span>}</Link>)}{need.data && !items.length && <Nothing title="All quiet">Nothing waits for your team right now.</Nothing>}</section></div></div>
  </main>;
}
function Post({ s, t, on }: { s: Shift; t: number; on?: boolean }) {
  const all = s.endsAt - s.startsAt;
  return <article className={`post ${on ? "" : "next"}`}><p className="now-label">{on ? `Your post now, ${span(s.endsAt - t)} left` : `Your next post, in ${span(s.startsAt - t)}`}</p><h2>{s.station}</h2><p><b>{s.place}</b>, {timeOf(s.startsAt)} to {timeOf(s.endsAt)}{s.role && `. ${s.role}`}</p>{on && s.brief && <p className="brief-text">{s.brief}</p>}{s.backup && <p className="hint">If you cannot be there: {s.backup}</p>}{on && <Thread n={t - s.startsAt} of={all} label="Time of this shift" />}</article>;
}
