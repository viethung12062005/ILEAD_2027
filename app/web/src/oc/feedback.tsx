/* What delegates said about each session and about the conference. No names: open answers show a committee, anonymous ones show nothing. */
import { Count, plural, Nothing, Screen, State, useLoad } from "./kit.tsx";
import { timeOf, dateLabel } from "../../../shared/conference.ts";

interface Said { stars: number; text: string; by: string }
interface Day { day: string; present: number; n: number; committees: { committee: string; present: number; n: number }[] }
interface Sum {
  days: Day[];
  sessions: { id: string; title: string; at: number; n: number; stars: number; comments: Said[] }[];
  closing: { n: number; overall: number | null; score: number | null; notes: { best: string | null; change: string | null; by: string }[] };
}
export function Feedback() {
  const l = useLoad<Sum>("/oc/feedback", 30_000), d = l.data;
  return <Screen title="Feedback">
    <State of={l}>{d && <>
      {d.days.length > 0 && <section className="section"><div className="section-head"><h2>Daily feedback, who answered</h2></div>
        {[...d.days].reverse().map((x) => <details key={x.day} className="rate"><summary><Count n={x.n} of={x.present} label={dateLabel(Date.parse(`${x.day}T12:00:00+07:00`))} /></summary>
          <table className="grid"><thead><tr><th>Committee, lowest first</th><th className="num">Answered</th></tr></thead><tbody>{x.committees.map((c) => <tr key={c.committee}><td>{c.committee}</td><td className="num">{c.n} of {c.present}</td></tr>)}</tbody></table></details>)}</section>}
      <section className="section"><div className="section-head"><h2>Closing feedback</h2></div>
        {d.closing.n ? <><p><b>{d.closing.overall}</b> of 5 from {plural(d.closing.n, "answer", "answers")}. Recommend score {d.closing.score}.</p>
          {d.closing.notes.map((c, i) => <p key={i} className="hint"><b>{c.by}.</b> {c.best && <>Best: {c.best} </>}{c.change && <>Change: {c.change}</>}</p>)}</> : <Nothing title="No closing feedback yet">It opens on the last day.</Nothing>}</section>
      <section className="section"><div className="section-head"><h2>Sessions, lowest first</h2></div>
        {d.sessions.length ? [...d.sessions].sort((a, b) => a.stars - b.stars).map((s) => <div key={s.id} className="row"><span className="row-main"><span className="row-title">{s.title}</span><span className="row-sub">{dateLabel(s.at)} {timeOf(s.at)}. {plural(s.n, "rating", "ratings")}</span>
          {s.comments.map((c, i) => <span key={i} className="row-sub">{"★".repeat(c.stars)} {c.text} ({c.by})</span>)}</span><b className="stars-of">{s.stars} of 5</b></div>) : <Nothing title="No session rated yet" />}</section>
    </>}</State>
  </Screen>;
}
