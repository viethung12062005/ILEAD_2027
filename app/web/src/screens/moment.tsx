/* Feedback, and what happens on stage: votes, questions and the sky of lights. */
import { useEffect, useRef, useState } from "react";
import { at, dateLabel, DAYS, presence, dayOf, timeOf } from "../../../shared/conference.ts";
import type { Live } from "../../../shared/types.ts";
import { get, send } from "../lib/api.ts";
import { useHold } from "../lib/release.ts";
import { message, queue, toast, useApp, waiting } from "../lib/store.ts";
import { useNow } from "../lib/time.ts";
import { Button, Empty, Icon, Link, Page, useAwake } from "../ui.tsx";

const ASK = [["energy", "How is your energy?", "Empty", "Full"], ["clarity", "Did you know where to be and what to do?", "Lost", "Clear"], ["value", "Was the day worth it for you?", "Not yet", "Very much"]] as const;
export function Feedback({ day }: { day: string }) {
  const s = useApp(), b = s.boot!, t = useNow(), KEY = `il27.draft.${day}`, [from, to] = presence(b.person);
  const [a, setA] = useState<Record<string, number | string>>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } });
  const wait = waiting(s, `feedback:${day}`), done = b.feedbackSent.includes(day) || wait, valid = DAYS.some((d) => d.date === day) && day >= dayOf(from) && day <= dayOf(to);
  const put = (k: string, v: number | string) => { const n = { ...a, [k]: v }; setA(n); localStorage.setItem(KEY, JSON.stringify(n)); };
  if (!valid || day > dayOf(t)) return <Page title="Feedback" parent="/"><Empty title={valid ? "This day has not started yet" : "You were not at the conference on this day"} /></Page>;
  return (
    <Page title={dateLabel(at(day, "12:00"))} parent="/">
      {done ? <Empty title={wait ? "Not sent yet" : "Thank you"}>{wait ? "It goes as soon as there is signal." : "The OC reads all answers tonight. What we change is on Today."}</Empty> : <>
        {ASK.map(([k, q, lo, hi]) => <fieldset className="scale" key={k}><legend>{q}</legend><div>{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-pressed={a[k] === n} aria-label={`${n} of 5`} onClick={() => put(k, n)}>{n}</button>)}</div><p><span>{lo}</span><span>{hi}</span></p></fieldset>)}
        <label className="field"><span>One thing to change tomorrow (optional)</span><textarea rows={3} maxLength={1000} value={(a.change as string) ?? ""} onChange={(e) => put("change", e.target.value)} /></label>
        <Button disabled={ASK.some(([k]) => !a[k])} onClick={() => { queue({ key: `feedback:${day}`, method: "PUT", path: `/feedback/${day}`, body: { energy: a.energy, clarity: a.clarity, value: a.value, change: String(a.change ?? "").trim() || null }, label: "Your feedback" }); localStorage.removeItem(KEY); }}>Send</Button>
      </>}
      <Link to="/rate" className="text-link">Rate a session</Link>
    </Page>
  );
}

export function LiveNow() {
  const [lives, setLives] = useState<Live[] | undefined>(), [error, setError] = useState(""), alive = useRef(true), sending = useRef(0), busyAt = useRef(0);
  /* An answer read while a vote was on its way is older than the vote. */
  const load = async () => { const n = sending.current; try { const r = await get<{ live: Live[] }>("/live"); if (alive.current && n === sending.current) { setLives(r.live); setError(""); } } catch (e) { if (alive.current) setError(message(e)); } };
  useEffect(() => { alive.current = true; void load(); let id = 0; const again = () => { id = window.setTimeout(() => { if (document.visibilityState === "visible" && !busyAt.current) void load(); again(); }, 4000 + Math.random() * 2000); }; again(); return () => { alive.current = false; clearTimeout(id); }; }, []);
  const act = async (path: string, body: unknown) => { sending.current++; busyAt.current++; let ok = true; try { await send("PUT", path, body); } catch (e) { toast(message(e), true); ok = false; } busyAt.current--; void load(); return ok; };
  const vote = async (l: Live, i: number) => { const put = (v: number | null) => setLives((all) => all?.map((x) => (x.id === l.id ? { ...x, myVote: v } : x))); put(i); if (!(await act(`/live/${l.id}/vote`, { option: i }))) put(l.myVote); };
  if (!lives) return <Page title="Live" parent="/">{error ? <Empty title="No connection">{error}</Empty> : <p className="hint">Opening</p>}</Page>;
  if (!lives.length) return <Page title="Live" parent="/"><Empty title="Nothing is live right now">When the stage opens a vote or questions, it appears on Today.</Empty></Page>;
  if (lives[0].kind === "lanterns") return <Lantern title={lives[0].title} />;
  const polls = lives.filter((l) => l.kind === "poll"), left = polls.filter((l) => l.myVote === null).length;
  return (
    <Page title={polls.length ? lives[0].ballot || "Vote" : "Ask the stage"} parent="/">
      {error && <p className="notice">No signal. Answers are not kept here, so please try again when it is back.</p>}
      {polls.length > 1 && <p className="lead" role="status">{left ? `${left} of ${polls.length} votes to go.` : "All your votes are in."}</p>}
      {polls.map((l) => <Poll key={l.id} live={l} vote={vote} />)}
      {lives.filter((l) => l.kind === "questions").map((l) => <Questions key={l.id} live={l} act={act} />)}
    </Page>
  );
}
type Act = (path: string, body: unknown) => Promise<boolean>;
function Poll({ live, vote }: { live: Live; vote: (l: Live, i: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false), t = useNow(1000), total = live.results?.reduce((a, b) => a + b, 0) ?? 0, over = !!live.closesAt && live.closesAt <= t, left = live.closesAt ? Math.ceil((live.closesAt - t) / 1000) : 0;
  return <section className="poll-one"><h2 className="session-title">{live.title}</h2>
    <div className="options poll" role="radiogroup" aria-label={live.title}>{live.options.map((o, i) => <button key={i} role="radio" aria-checked={live.myVote === i} disabled={over} aria-busy={busy} onClick={async () => { if (busy || live.myVote === i) return; setBusy(true); await vote(live, i); setBusy(false); }}>
      {live.results && <i className="bar-fill" style={{ transform: `scaleX(${total ? live.results[i] / total : 0})` }} />}<i />{o}{live.results && <b>{live.results[i]}</b>}</button>)}</div>
    <p className="hint">{over ? live.myVote === null ? "Voting has closed." : "Voting has closed. Your vote counts." : `${live.myVote === null ? "One vote each. You can change it while the vote is open." : "Your vote is in. You can still change it."}${live.closesAt ? ` ${left > 90 ? `Open until ${timeOf(live.closesAt)}.` : `${left} seconds left.`}` : ""}`}</p></section>;
}
function Questions({ live, act }: { live: Live; act: Act }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), id = useRef(crypto.randomUUID());
  useHold(text.trim() !== "", "question");
  return <><h2 className="session-title">{live.title}</h2>
    <label className="field"><span>Your question</span><textarea rows={2} maxLength={240} value={text} onChange={(e) => setText(e.target.value)} /></label>
    <Button busy={busy} disabled={text.trim().length < 3} onClick={async () => { setBusy(true); if (await act(`/live/${live.id}/questions/${id.current}`, { text: text.trim() })) { setText(""); id.current = crypto.randomUUID(); } setBusy(false); }}>Ask</Button>
    <ul className="questions">{live.questions.map((q) => <li key={q.id} className={q.state}><span>{q.state === "shown" && <b>On stage. </b>}{q.body}{q.mine && <small>Yours</small>}</span><button aria-pressed={q.liked} aria-label={`I want to know this too, ${q.likes}`} onClick={() => void act(`/live/like/${q.id}`, { on: !q.liked })}>+{q.likes}</button></li>)}</ul>
    {!live.questions.length && <Empty title="Be the first to ask" />}</>;
}
/* The phone itself becomes the light. The movement is slow on purpose: nothing here flashes. */
function Lantern({ title }: { title: string }) {
  useAwake();
  const tribe = useApp().boot!.groups.find((g) => g.kind === "tribe")?.name ?? "", hue = { Saffron: "#F2B544", Indigo: "#7FA8F0", Jade: "#5FC9A8", Coral: "#FF8F87" }[tribe] ?? "#F2B544";
  return <main className="page lantern" style={{ "--glow": hue } as React.CSSProperties}><Link to="/" replace className="icon-btn lantern-back"><Icon n="close" /><span className="sr">Back to Today</span></Link><div className="lantern-light" aria-hidden="true" /><h1>{title}</h1><p>Turn your screen up and hold it high.</p></main>;
}
