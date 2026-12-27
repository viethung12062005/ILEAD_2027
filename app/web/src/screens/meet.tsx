/* People to meet: suggestions from cards, the people already met, and the card itself. */
import { useEffect, useState } from "react";
import { fit, ROLES, TOPIC_MAX, TOPICS, type Card, type CardPerson, type MeetBoard, type MyCard, type Role, type Topic } from "../../../shared/cards.ts";
import { get } from "../lib/api.ts";
import { openWith } from "../lib/chat.ts";
import { back, go } from "../lib/router.ts";
import { atSignOut, flag, message, queue, toast, useApp, waiting } from "../lib/store.ts";
import { Button, Dialog, Empty, Icon, Link, Page, Row, Section } from "../ui.tsx";
import { initials } from "./find.tsx";

import "../meet.css";

const KEEP = "il27.meet", KEY = "card";
atSignOut.push(async () => localStorage.removeItem(KEEP));
const kept = (): MeetBoard | null => { try { return JSON.parse(localStorage.getItem(KEEP) ?? "null"); } catch { return null; } };
const words = (t: readonly Topic[]) => t.map((x) => TOPICS[x]).join(", ");

function useBoard() {
  const [board, setBoard] = useState(kept), [error, setError] = useState(""), sending = useApp((s) => waiting(s, KEY)), online = useApp((s) => s.online);
  useEffect(() => {
    if (sending) return;
    let on = true;
    get<MeetBoard>("/cards").then((b) => { localStorage.setItem(KEEP, JSON.stringify(b)); if (on) { setBoard(b); setError(""); } }).catch((e) => { if (on) setError(message(e)); });
    return () => { on = false; };
  }, [sending, online]);
  return { board, error, mine: sending ? (sending.body as MyCard) : board?.mine ?? null };
}
/* The one line that says why this person. */
function why(me: Card | null, c: Card | null) {
  if (!c) return "";
  const f = me && fit(me, c);
  return f?.get.length ? `Can help you with ${words(f.get).toLowerCase()}` : f?.give.length ? `Looks for help with ${words(f.give).toLowerCase()}` : f?.role ? "Same role as you" : ROLES[c.role];
}
export function CardFacts({ card }: { card: Card }) {
  return <dl className="pairs card-facts"><div><dt>Role</dt><dd>{ROLES[card.role]}</dd></div>
    {card.seeks.length > 0 && <div><dt>Looks for</dt><dd>{words(card.seeks)}</dd></div>}{card.helps.length > 0 && <div><dt>Can help with</dt><dd>{words(card.helps)}</dd></div>}</dl>;
}
function People({ list, mine, label }: { list: CardPerson[]; mine: Card | null; label: string }) {
  const [open, setOpen] = useState<CardPerson | null>(null), [busy, setBusy] = useState(false);
  const write = async (p: CardPerson) => { setBusy(true); const g = await openWith(p); setBusy(false); if (g) go(`/chat/${encodeURIComponent(g)}`); };
  return <>
    <ul className="people" aria-label={label}>{list.map((p) => <li key={p.id}><button className="row" onClick={() => setOpen(p)}>
      <i className="talk-sign dm" aria-hidden="true">{initials(p.name)}</i><span className="row-main"><span className="row-title">{p.name}</span><span className="row-sub">{p.committee}</span>{p.card && <span className="row-sub why">{why(mine, p.card)}</span>}</span><Icon n="next" size={18} /></button></li>)}</ul>
    <Dialog open={!!open} title={open?.name ?? ""} onClose={() => setOpen(null)}>{open && <>
      <p>{open.committee}</p>{open.card ? <CardFacts card={open.card} /> : <p className="hint">No card yet.</p>}
      {flag("chat") && <Button busy={busy} onClick={() => void write(open)}>Send a message</Button>}
      {flag("hello") && <Link to="/hello" className="btn quiet">Say hello with a code</Link>}</>}</Dialog>
  </>;
}

export function Meet() {
  const { board, error, mine } = useBoard();
  return (
    <Page title="People to meet" parent="/mine" className="meet">
      {!mine ? <div className="card-invite"><h2>Say what you look for</h2><p>Choose a few topics. The app then suggests people who can help you, and people you can help.</p><Link to="/meet/card" className="btn main">Make my card</Link></div>
        : <Section title="My card" end={<Link to="/meet/card" className="text-link">Edit</Link>}><CardFacts card={mine} />{!mine.listed && <p className="hint">Hidden from suggestions. People you meet still see it.</p>}</Section>}
      {mine && <Section title="Suggested for you">{!board ? <p className="hint" role="status">{error || "Looking for people"}</p> : board.suggested.length ? <People list={board.suggested} mine={mine} label="Suggested people" /> : <Empty title="Nobody fits yet">More people make a card every day. Look again later, or add a topic.</Empty>}</Section>}
      {board && board.met.length > 0 && <Section title={`You met ${board.met.length}`}><People list={board.met} mine={mine} label="People you met" /></Section>}
      {flag("hello") && <Section><Row to="/hello" title="Say hello" sub="Share your card with a code" /></Section>}
    </Page>
  );
}

function Pick({ label, value, onChange }: { label: string; value: Topic[]; onChange: (v: Topic[]) => void }) {
  const full = value.length >= TOPIC_MAX;
  return <fieldset className="cats pick"><legend>{label}</legend><p className="hint">{value.length} of {TOPIC_MAX} chosen</p>
    {(Object.keys(TOPICS) as Topic[]).map((t) => { const on = value.includes(t); return <button key={t} type="button" aria-pressed={on} disabled={full && !on} onClick={() => onChange(on ? value.filter((x) => x !== t) : [...value, t])}>{TOPICS[t]}</button>; })}</fieldset>;
}
export function CardEdit() {
  const { board, error, mine } = useBoard();
  return <Page title="My card" parent="/meet" className="meet">{board || mine || error ? <Form key={mine ? "mine" : "new"} mine={mine} /> : <p className="hint" role="status">Opening</p>}</Page>;
}
function Form({ mine }: { mine: MyCard | null }) {
  const [role, setRole] = useState<Role | "">(mine?.role ?? ""), [seeks, setSeeks] = useState(mine?.seeks ?? []), [helps, setHelps] = useState(mine?.helps ?? []), [listed, setListed] = useState(mine?.listed ?? true);
  const done = (text: string) => { toast(text); back("/meet"); };
  const save = () => { queue({ key: KEY, method: "PUT", path: "/cards/mine", body: { role, seeks, helps, listed }, label: "Your card" }); done("Your card is saved"); };
  return <>
    <label className="field"><span>My role</span><select value={role} onChange={(e) => setRole(e.target.value as Role)}><option value="" disabled>Choose</option>{(Object.keys(ROLES) as Role[]).map((k) => <option key={k} value={k}>{ROLES[k]}</option>)}</select></label>
    <Pick label="I look for" value={seeks} onChange={setSeeks} />
    <Pick label="I can help with" value={helps} onChange={setHelps} />
    <label className="check-line"><input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} /><span>Suggest me to other delegates. They see my name, committee and this card, no contact details.</span></label>
    <Button disabled={!role || (!seeks.length && !helps.length)} onClick={save}>Save my card</Button>
  </>;
}
