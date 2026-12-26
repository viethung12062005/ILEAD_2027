/* Locket: a small picture only for friends who said yes. The board, adding friends, sending, and one friend's pictures. */
import { useEffect, useRef, useState } from "react";
import { FIND_MIN, type Peer } from "../../../shared/chat.ts";
import { LOCKET_CAPTION, type LocketFriend, type LocketItem } from "../../../shared/locket.ts";
import { findPeople } from "../lib/chat.ts";
import { ask, history, loadLocket, locketUrl, remove, seen, sendLocket, unfriend, useLocket } from "../lib/locket.ts";
import { locket as shrink, type Shot } from "../lib/picture.ts";
import { useHold } from "../lib/release.ts";
import { dateLabel, timeOf } from "../../../shared/conference.ts";
import { back, go } from "../lib/router.ts";
import { message, toast, useApp } from "../lib/store.ts";
import { Empty, Icon, Link, Page } from "../ui.tsx";
import { Frame } from "./shoot.tsx";
import { initials } from "./find.tsx";

const Face = ({ p }: { p: { name: string; latest?: LocketItem | null } }) => p.latest
  ? <img className="lk-face" src={locketUrl(p.latest.id, "thumb")} alt="" loading="lazy" width={48} height={48} />
  : <i className="talk-sign dm" aria-hidden="true">{initials(p.name)}</i>;

export function LocketBoard() {
  const b = useLocket(), online = useApp((s) => s.online), [busy, setBusy] = useState("");
  useEffect(() => { document.title = "Locket · ILEAD 2027"; void loadLocket(); }, []);
  const yes = async (f: LocketFriend) => { setBusy(f.id); await ask(f); setBusy(""); };
  const asked = b.friends.filter((f) => f.state === "asked"), friends = b.friends.filter((f) => f.state === "friends"), sent = b.friends.filter((f) => f.state === "sent");
  return <Page title="Locket" parent="/" className="locket">
    <p className="hint">A small picture for friends who said yes. Nobody gets one without agreeing first.</p>
    <div className="lk-acts"><Link to="/locket/send" className="btn main"><Icon n="camera" size={20} /> Send a Locket</Link><Link to="/locket/add" className="btn quiet"><Icon n="plus" size={20} /> Add a friend</Link></div>
    {!b.loaded ? <p className="hint" role="status"><i className="spin" /> {online ? "Loading" : "No signal yet"}</p> : <>
      {asked.length > 0 && <section className="section"><div className="section-head"><h2>Asking you</h2></div><ul className="people">{asked.map((f) => <li key={f.id} className="row">
        <i className="talk-sign dm" aria-hidden="true">{initials(f.name)}</i><span className="row-main"><span className="row-title">{f.name}</span><span className="row-sub">{f.committee}</span></span>
        <button className="btn main small" disabled={busy === f.id} onClick={() => void yes(f)}>Accept</button>
        <button className="btn quiet small" aria-label={`Not now, ${f.name}`} onClick={() => void unfriend(f)}>No</button></li>)}</ul></section>}
      <section className="section"><div className="section-head"><h2>Friends</h2></div>
        {friends.length === 0 ? <Empty title="No friends yet">Ask somebody you met. When they accept, you can send each other pictures.</Empty>
          : <ul className="people">{friends.map((f) => <li key={f.id}><Link className={`row talk-row ${f.latest && !f.latest.seen ? "waits-me" : ""}`} to={`/locket/${encodeURIComponent(f.id)}`}>
            <Face p={f} /><span className="row-main"><span className="row-title">{f.name}</span><span className="row-sub">{f.latest ? (f.latest.caption || "A picture") : f.committee}</span></span>
            <span className="talk-end">{f.latest && <time>{timeOf(f.latest.at)}</time>}{f.latest && !f.latest.seen && <b className="badge">1<span className="sr"> new</span></b>}</span></Link></li>)}</ul>}</section>
      {sent.length > 0 && <section className="section"><div className="section-head"><h2>Waiting for an answer</h2></div><ul className="people">{sent.map((f) => <li key={f.id} className="row">
        <i className="talk-sign dm" aria-hidden="true">{initials(f.name)}</i><span className="row-main"><span className="row-title">{f.name}</span><span className="row-sub">{f.committee}</span></span>
        <button className="btn quiet small" onClick={() => void unfriend(f)}>Cancel</button></li>)}</ul></section>}</>}
  </Page>;
}

export function LocketAdd() {
  const b = useLocket(), online = useApp((s) => s.online), [q, setQ] = useState(""), [list, setList] = useState<Peer[] | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(""), turn = useRef(0);
  const word = q.trim();
  useEffect(() => { void loadLocket(); }, []);
  useEffect(() => {
    const n = ++turn.current;
    if (word.length < FIND_MIN) { setList(null); setError(""); return; }
    const t = window.setTimeout(async () => { try { const r = await findPeople(word); if (n === turn.current) { setList(r); setError(""); } } catch (e) { if (n === turn.current) setError(message(e)); } }, 300);
    return () => clearTimeout(t);
  }, [word]);
  const add = async (p: Peer) => { setBusy(p.id); const ok = await ask(p); setBusy(""); if (ok) toast("Asked. You can send a Locket when they accept."); };
  const state = (id: string) => b.friends.find((f) => f.id === id)?.state;
  return <Page title="Add a friend" parent="/locket" className="find">
    <label className="field find-box"><span>Name or committee</span><input type="search" inputMode="search" enterKeyHint="search" autoComplete="off" autoCapitalize="words" spellCheck={false} maxLength={40} placeholder="For example Linh" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></label>
    {word.length < FIND_MIN ? <p className="hint">Type {FIND_MIN} letters or more. They get a request and choose whether to accept.</p>
      : error ? <Empty title={online ? "Could not search" : "No signal"}>{online ? error : "Searching needs signal."}</Empty>
      : list === null ? <p className="hint" role="status"><i className="spin" /> Searching</p>
      : list.length === 0 ? <Empty title="Nobody found">Check the spelling, or try the name of the committee.</Empty>
      : <ul className="people">{list.map((p) => { const s = state(p.id); return <li key={p.id} className="row"><i className="talk-sign dm" aria-hidden="true">{initials(p.name)}</i>
        <span className="row-main"><span className="row-title">{p.name}</span><span className="row-sub">{p.committee}</span></span>
        {s === "friends" ? <span className="hint">Friends</span> : s === "sent" ? <span className="hint">Asked</span> : <button className="btn main small" disabled={busy === p.id} aria-busy={busy === p.id} onClick={() => void add(p)}>{s === "asked" ? "Accept" : "Add"}</button>}</li>; })}</ul>}
  </Page>;
}

export function LocketSend() {
  const [shot, setShot] = useState<Shot | null>(null);
  useEffect(() => { document.title = "Send a Locket · ILEAD 2027"; void loadLocket(); const m = document.querySelector('meta[name="theme-color"]'), was = m?.getAttribute("content") ?? ""; m?.setAttribute("content", "#061A2C"); document.documentElement.classList.add("is-dark"); return () => { m?.setAttribute("content", was); document.documentElement.classList.remove("is-dark"); }; }, []);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);
  useHold(!!shot, "photo");
  return <main className="shoot">{shot ? <Choose shot={shot} again={() => setShot(null)} /> : <Frame onShot={setShot} title="A Locket for friends" home="/locket" />}</main>;
}

export function Choose({ shot, again }: { shot: Shot; again: () => void }) {
  const b = useLocket(), friends = b.friends.filter((f) => f.state === "friends"), [caption, setCaption] = useState(""), [pick, setPick] = useState<Set<string> | null>(null), [busy, setBusy] = useState(false);
  const chosen = pick ?? new Set(friends.map((f) => f.id));
  const toggle = (id: string) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); setPick(n); };
  const send = () => {
    if (busy || !chosen.size) return;
    setBusy(true);
    try { sendLocket([...chosen], caption.trim().replace(/\s+/g, " "), shrink(shot, .5)); toast("Sent. It goes as soon as there is signal."); go("/locket", true); }
    catch (e) { setBusy(false); toast(message(e), true); }
  };
  return <form className="say-it" onSubmit={(e) => { e.preventDefault(); send(); }}>
    <header className="shoot-top"><button type="button" className="icon-btn" aria-label="Take another photo" onClick={again}><Icon n="back" /></button><h1>Who gets it</h1></header>
    <div className="woven finder on lk-prev"><img src={shot.url} alt="Your photo" draggable={false} /></div>
    <label className="says"><span className="sr">A few words, if you like</span><input value={caption} maxLength={LOCKET_CAPTION} placeholder="A few words, if you like" enterKeyHint="send" autoComplete="off" onChange={(e) => setCaption(e.target.value)} /></label>
    {friends.length === 0 ? <p className="shoot-note">You have no friends yet. <Link to="/locket/add" className="text-link">Add a friend</Link> first.</p>
      : <ul className="lk-pick" aria-label="Friends">{friends.map((f) => <li key={f.id}><label><input type="checkbox" checked={chosen.has(f.id)} onChange={() => toggle(f.id)} /><span>{f.name}</span></label></li>)}</ul>}
    <button type="submit" className="btn main" disabled={busy || !chosen.size} aria-busy={busy}>{chosen.size ? `Send to ${chosen.size}` : "Choose a friend"}</button>
  </form>;
}

export function LocketWith({ id }: { id: string }) {
  const b = useLocket(), friend = b.friends.find((f) => f.id === id), [items, setItems] = useState<LocketItem[] | null>(null), [error, setError] = useState(""), [sure, setSure] = useState(false);
  useEffect(() => { void loadLocket(); }, []);
  useEffect(() => { let off = false; history(id).then((r) => { if (off) return; setItems(r); r.filter((x) => !x.mine && !x.seen).forEach((x) => seen(x.id)); void loadLocket(true); }, (e) => { if (!off) setError(message(e)); }); return () => { off = true; }; }, [id]);
  const drop = async (x: LocketItem) => { if (await remove(x.id)) setItems((l) => l && l.filter((y) => y.id !== x.id)); };
  const end = async () => { if (!sure) { setSure(true); return; } if (await unfriend({ id })) back("/locket"); };
  return <Page title={friend?.name ?? "Locket"} parent="/locket" className="locket">
    {error ? <Empty title="Could not open">{error}</Empty> : items === null ? <p className="hint" role="status"><i className="spin" /> Loading</p>
      : items.length === 0 ? <Empty title="No pictures yet">{friend ? `Send ${friend.name.split(" ").at(-1)} the first one.` : "Nothing here yet."}</Empty>
      : <ol className="talk lk-thread">{[...items].reverse().map((x, i, all) => <li key={x.id} className={`msg ${x.mine ? "mine" : ""} ${!i || all[i - 1].mine !== x.mine ? "head" : ""}`}>
        {!x.mine && (!i || all[i - 1].mine) && <p className="who"><b>{friend?.name}</b><span>{friend?.committee}</span><time>{timeOf(x.at)}</time></p>}
        <span className="words pic"><img src={locketUrl(x.id, "image")} alt={x.caption || (x.mine ? "A picture you sent" : "A picture sent to you")} width={400} height={400} loading="lazy" />{x.caption && <span>{x.caption}</span>}</span>
        {x.mine && <p className="when">{dateLabel(x.at)}, {timeOf(x.at)} <button className="text-link" onClick={() => void drop(x)}>Delete</button></p>}</li>)}</ol>}
    <div className="lk-acts"><Link to="/locket/send" className="btn main"><Icon n="camera" size={20} /> Send a Locket</Link><button className="btn quiet" onClick={() => void end()}>{sure ? "Tap again to stop being friends" : "Stop being friends"}</button></div>
  </Page>;
}
