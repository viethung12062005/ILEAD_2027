/* Badges and missions: what is left today, the collection, and the committee board. The last answer stays on the phone for a hall without network. */
import { useEffect, useState } from "react";
import { BADGES, MISSIONS, POINTS, type Badge, type PlayBoard } from "../../../shared/play.ts";
import { get } from "../lib/api.ts";
import { atSignOut, message, useApp } from "../lib/store.ts";
import { Empty, Icon, Link, Page, Section } from "../ui.tsx";

import "../play.css";

const KEEP = "il27.play", TOP = 5;
const ART = { dot: "agenda", meals: "light", ten: "smile", map: "pin", locket: "heart", weave: "star", voice: "chat" } as const;
atSignOut.push(async () => localStorage.removeItem(KEEP));
const kept = (): PlayBoard | null => { try { return JSON.parse(localStorage.getItem(KEEP) ?? "null"); } catch { return null; } };

function BadgeLine({ b }: { b: Badge }) {
  const won = b.have >= b.goal, { title, how } = BADGES[b.id];
  return <li className={won ? "won" : ""}><i className="medal" style={{ "--part": `${(b.have / b.goal) * 100}%` } as React.CSSProperties} aria-hidden="true"><span><Icon n={ART[b.id]} size={22} /></span></i>
    <span className="row-main"><span className="row-title">{title}</span><span className="row-sub">{how}</span></span><b className="tally">{won ? "Yours" : `${b.have} of ${b.goal}`}</b></li>;
}
function Board({ p }: { p: PlayBoard }) {
  const [all, setAll] = useState(false), most = Math.max(1, ...p.board.map((x) => x.points)), lines = p.board.map((x) => ({ ...x, place: p.board.findIndex((y) => y.points === x.points) + 1 }));
  /* The reader's own committee is always in view. */
  const shown = lines.filter((x, i) => all || i < TOP || x.committee === p.committee);
  return <><ol className="board">{shown.map((x) => <li key={x.committee} className={x.committee === p.committee ? "yours" : ""}>
    <span className="place">{x.place}</span><span className="row-main"><span className="row-title">{x.committee}</span><i className="part" aria-hidden="true"><i style={{ width: `${(x.points / most) * 100}%` }} /></i></span><b className="tally">{x.points.toFixed(1)}</b></li>)}</ol>
    {lines.length > shown.length && <button className="text-link" onClick={() => setAll(true)}>Show all {lines.length} committees</button>}
    <p className="hint">Average points of one person: {POINTS.onTime} for each session on time, {POINTS.met} for each person of another committee you meet and {POINTS.locket} for each one you send a Locket. Counted again every minute.</p></>;
}

export function Play() {
  const [p, setP] = useState(kept), [error, setError] = useState(""), online = useApp((s) => s.online);
  useEffect(() => {
    let on = true;
    get<PlayBoard>("/play").then((x) => { localStorage.setItem(KEEP, JSON.stringify(x)); if (on) { setP(x); setError(""); } }).catch((e) => { if (on) setError(message(e)); });
    return () => { on = false; };
  }, [online]);
  const left = p?.missions.filter((m) => !m.done).length ?? 0, won = p?.badges.filter((b) => b.have >= b.goal).length ?? 0;
  return <Page title="Badges and missions" parent="/mine" className="play">
    {!p && (error ? <Empty title="Not loaded yet">{error}</Empty> : <p className="hint" role="status">Loading…</p>)}
    {p && error && <p className="hint" role="status">Last saved on this phone. {error}</p>}
    {p && <>
      <Section title="Today">{p.missions.length ? <>
        <ul className="missions">{p.missions.map((m) => { const x = MISSIONS[m.id]; return <li key={m.id} className={m.done ? "done" : ""}><Link to={x.to} className="row">
          <i className="tick" aria-hidden="true">{m.done && <Icon n="check" size={16} />}</i><span className="row-main"><span className="row-title">{x.title}{m.done && <span className="sr">, done</span>}</span><span className="row-sub">{m.done ? "Done" : x.how}</span></span><Icon n="next" size={18} /></Link></li>; })}</ul>
        {left === 0 && <p className="all-done" role="status">All done for today.</p>}</> : <p className="hint">Missions come on each day of your stay.</p>}</Section>
      <Section title={`Badges, ${won} of ${p.badges.length}`}><ul className="medals">{p.badges.map((b) => <BadgeLine key={b.id} b={b} />)}</ul></Section>
      <Section title="Committees">{p.board.length ? <Board p={p} /> : <p className="hint">The board starts after the first check-ins.</p>}</Section>
    </>}
  </Page>;
}
