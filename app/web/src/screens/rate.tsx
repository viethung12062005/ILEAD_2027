/* Rate a session, and the closing feedback. Answers wait in the outbox when there is no signal. */
import { useEffect, useState } from "react";
import { dateLabel, dayOf, presence, timeOf } from "../../../shared/conference.ts";
import { get } from "../lib/api.ts";
import { queue, useApp, waiting } from "../lib/store.ts";
import { useNow } from "../lib/time.ts";
import { Button, Empty, Icon, Link, Page } from "../ui.tsx";

interface Mine { rated: { item: string; stars: number; comment: string | null; anonymous: boolean }[]; closing: boolean }
const RATEABLE = ["plenary", "track", "evening", "activity"];

function Stars({ value, onPick, label }: { value: number; onPick: (n: number) => void; label: string }) {
  return <div className="stars" role="group" aria-label={label}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" className={n <= value ? "on" : ""} aria-pressed={value === n} aria-label={`${n} of 5`} onClick={() => onPick(n)}><Icon n="star" size={28} /></button>)}</div>;
}
const Anon = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => <label className="anon"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span>Send without my committee. The OC never sees your name either way.</span></label>;

function useMine() {
  const [m, setM] = useState<Mine | undefined>();
  useEffect(() => { let on = true; get<Mine>("/feedback/mine").then((r) => on && setM(r)).catch(() => on && setM({ rated: [], closing: false })); return () => { on = false; }; }, []);
  return [m, setM] as const;
}

export function Rate() {
  const s = useApp(), b = s.boot!, t = useNow(), [mine, setMine] = useMine(), [open, setOpen] = useState("");
  const items = b.items.filter((i) => i.mine && RATEABLE.includes(i.kind) && i.startsAt <= t).sort((x, y) => y.startsAt - x.startsAt);
  const done = (id: string) => mine?.rated.find((r) => r.item === id)?.stars ?? 0;
  return (
    <Page title="Rate sessions" parent="/">
      {!mine ? <p className="hint">Opening</p> : !items.length ? <Empty title="No session to rate yet">A session can be rated once it has started.</Empty> : <>
        <p className="hint">The stars are enough. Add a few words if you want to.</p>
        {items.map((i) => open === i.id ? <Card key={i.id} id={i.id} title={i.title} when={`${dateLabel(i.startsAt)}, ${timeOf(i.startsAt)}`} first={mine.rated.find((r) => r.item === i.id)} sent={(r) => { setMine({ ...mine, rated: [...mine.rated.filter((x) => x.item !== i.id), { item: i.id, ...r }] }); setOpen(""); }} />
          : <button key={i.id} className="row rate-row" onClick={() => setOpen(i.id)}><span className="row-main"><span className="row-title">{i.title}</span><span className="row-sub">{dateLabel(i.startsAt)}, {timeOf(i.startsAt)}</span></span><span aria-label={done(i.id) ? `${done(i.id)} of 5` : "Not rated"}>{waiting(s, `rate:${i.id}`) ? "Waiting" : done(i.id) ? "★".repeat(done(i.id)) : "Rate"}</span></button>)}
      </>}
      {mine && !mine.closing && dayOf(t) >= dayOf(presence(b.person)[1]) && <Link to="/rate/closing" className="text-link">Closing feedback for ILEAD 2027</Link>}
    </Page>
  );
}

function Card({ id, title, when, first, sent }: { id: string; title: string; when: string; first?: { stars: number; comment: string | null; anonymous: boolean }; sent: (r: { stars: number; comment: string | null; anonymous: boolean }) => void }) {
  const [stars, setStars] = useState(first?.stars ?? 0), [comment, setComment] = useState(first?.comment ?? ""), [anon, setAnon] = useState(first?.anonymous ?? false);
  return <div className="rate-card"><h3>{title}</h3><p className="hint">{when}</p>
    <Stars value={stars} onPick={setStars} label={`Rate ${title}`} />
    <label className="field"><span>What worked, what did not (optional)</span><textarea rows={3} maxLength={600} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
    <Anon on={anon} set={setAnon} />
    <Button disabled={!stars} onClick={() => { const body = { stars, comment: comment.trim() || null, anonymous: anon }; queue({ key: `rate:${id}`, method: "PUT", path: `/feedback/session/${encodeURIComponent(id)}`, body, label: "Your rating" }); sent(body); }}>Send</Button></div>;
}

export function Closing() {
  const s = useApp(), t = useNow(), [mine, setMine] = useMine(), [overall, setOverall] = useState(0), [recommend, setRecommend] = useState(-1), [best, setBest] = useState(""), [change, setChange] = useState(""), [anon, setAnon] = useState(false);
  const wait = waiting(s, "feedback:closing");
  if (dayOf(t) < dayOf(presence(s.boot!.person)[1])) return <Page title="Closing feedback" parent="/"><Empty title="Not open yet">It opens on your last day at the conference.</Empty></Page>;
  if (!mine) return <Page title="Closing feedback" parent="/"><p className="hint">Opening</p></Page>;
  if (mine.closing || wait) return <Page title="Closing feedback" parent="/"><Empty title={wait ? "Not sent yet" : "Thank you"}>{wait ? "It goes as soon as there is signal." : "The OC reads every answer."}</Empty></Page>;
  return (
    <Page title="Closing feedback" parent="/">
      <fieldset className="scale"><legend>How was ILEAD 2027 for you?</legend><Stars value={overall} onPick={setOverall} label="Overall" /></fieldset>
      <fieldset className="scale"><legend>How likely are you to tell a friend to come next year?</legend>
        <div className="nps">{Array.from({ length: 11 }, (_, n) => <button key={n} type="button" aria-pressed={recommend === n} onClick={() => setRecommend(n)}>{n}</button>)}</div><p><span>Not at all</span><span>Very likely</span></p></fieldset>
      <label className="field"><span>The best part (optional)</span><textarea rows={3} maxLength={1000} value={best} onChange={(e) => setBest(e.target.value)} /></label>
      <label className="field"><span>One thing to change next year (optional)</span><textarea rows={3} maxLength={1000} value={change} onChange={(e) => setChange(e.target.value)} /></label>
      <Anon on={anon} set={setAnon} />
      <Button disabled={!overall || recommend < 0} onClick={() => { queue({ key: "feedback:closing", method: "PUT", path: "/feedback/closing", body: { overall, recommend, best: best.trim() || null, change: change.trim() || null, anonymous: anon }, label: "Your closing feedback" }); localStorage.setItem("il27.closing", "1"); setMine({ ...mine, closing: true }); }}>Send</Button>
    </Page>
  );
}
