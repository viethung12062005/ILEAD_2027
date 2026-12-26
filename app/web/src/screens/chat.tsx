/* The chat of my room or my Caravan. Messages of others hang on a thread like knots; mine stand on the other side. */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dateLabel, dayOf, PHOTOS_DELETED, timeOf } from "../../../shared/conference.ts";
import { CHAT_MAX, type ChatMessage } from "../../../shared/chat.ts";
import { again, block, blockedPeople, discard, getChats, look, markSeen, mute, older, onScreen, remove, sentIn, showOc, talkOf, unreadOf, useChats, write, type Sent } from "../lib/chat.ts";
import { now } from "../lib/api.ts";
import { lookWait } from "../lib/saved.ts";
import { back } from "../lib/router.ts";
import { getState, refresh, toast, useApp } from "../lib/store.ts";
import { Button, Dialog, Empty, Icon, Link, Offline, Page } from "../ui.tsx";

const HELLO = { room: ["Hello, who is already here?", "Who has the key?", "When do we turn the lights off?"], tribe: ["Hello, Caravan!", "Where do we meet?", "Who wants to sit together?"], dm: ["Hello, nice to meet you!", "Where are you now?", "Shall we have coffee?"] };
const FAST = 4000, SLOW = 12_000, SURE = 60_000, GAP = 5 * 60_000;
const LINK = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g;
const draft = (id: string) => `il27.draft.${id}`;

/* On a phone the keyboard covers the page. The screen takes only the part that is left. */
function useRest() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const v = window.visualViewport, fit = () => { const e = ref.current; if (e && v && v.scale < 1.05) { e.style.top = `${v.offsetTop}px`; e.style.height = `${v.height}px`; e.classList.toggle("typing", window.innerHeight - v.height > 120); } };
    fit(); v?.addEventListener("resize", fit); v?.addEventListener("scroll", fit);
    return () => { v?.removeEventListener("resize", fit); v?.removeEventListener("scroll", fit); };
  }, []);
  return ref;
}
/* With the open line, messages arrive by themselves and one question a minute makes sure.
   Without it: often while people talk, less often when it is quiet, never when the screen is off. */
function useLooking(id: string, on: boolean, line: boolean) {
  useEffect(() => { if (!on) return; onScreen(id); return () => { onScreen(null); void refresh(); }; }, [id, on]);
  useEffect(() => {
    if (!on) return;
    let timer = 0, off = false, fails = 0;
    const turn = async () => {
      clearTimeout(timer);
      if (off || document.visibilityState !== "visible") return;
      await look(id);
      if (off) return;
      fails = talkOf(getChats(), id).error || !getState().online ? fails + 1 : 0;
      clearTimeout(timer); timer = window.setTimeout(turn, line ? SURE : lookWait(now() - lastAt.current > GAP ? SLOW : FAST, fails, Math.random()));
    };
    if (line) timer = window.setTimeout(turn, SURE); else void turn();
    document.addEventListener("visibilitychange", turn);
    return () => { off = true; clearTimeout(timer); document.removeEventListener("visibilitychange", turn); };
  }, [id, on, line]);
  const lastAt = useRef(0);
  return lastAt;
}

/* One message row: primitive props plus the message and a stable callback so a new message does not re-render older rows. */
const MessageRow = memo(function MessageRow({ m, day, isNew, head, end, time, pick }: { m: ChatMessage; day: string; isNew: boolean; head: boolean; end: boolean; time: string; pick: (m: ChatMessage) => void }) {
  return (
    <>
      {day && <li className="talk-day"><span>{day}</span></li>}
      {isNew && <li className="talk-new"><span>New</span></li>}
      <li className={`msg ${m.mine ? "mine" : ""} ${head ? "head" : ""}`}>
        {head && !m.mine && <p className="who"><b>{m.name}</b><span>{m.committee}{m.leader ? ", leader" : ""}</span><time>{time}</time></p>}
        {m.text === null ? <p className="words gone">Deleted</p> : <button className="words" aria-label={`${m.mine ? "You" : m.name}: ${m.text}. Options`} onClick={() => pick(m)}>{m.text}</button>}
        {m.mine && end && <p className="when">{time}</p>}
      </li>
    </>
  );
});

export function Chat({ id }: { id: string }) {
  const dm = id.startsWith("dm:"), g = useApp((s) => s.boot?.groups.find((x) => x.id === id)), online = useApp((s) => s.online), outbox = useApp((s) => s.outbox);
  /* The title of a direct chat is the other person. Until the first message the chat is not in the briefs, so the picker has handed the person over. */
  const briefPeer = useApp((s) => (dm ? s.boot?.chats?.find((x) => x.group === id)?.peer : undefined)), openedPeer = useChats((c) => c.peers[id]), peer = briefPeer ?? openedPeer, title = dm ? peer?.name ?? "" : g?.name ?? "";
  const [blocked, setBlocked] = useState(false), [sureBlock, setSureBlock] = useState(false);
  useEffect(() => { if (dm && peer) blockedPeople().then((l) => setBlocked(l.some((x) => x.id === peer.id)), () => {}); }, [dm, peer?.id]);
  const talk = useChats((c) => talkOf(c, id)), sent = useChats((c) => c.sent), line = useChats((c) => c.line), list = talk.messages;
  const mine = useMemo(() => sentIn(list, sent, outbox, id), [list, sent, outbox, id]);
  const root = useRest(), log = useRef<HTMLDivElement>(null), inner = useRef<HTMLOListElement>(null), lastAt = useLooking(id, !!g || !!peer, line), last = list.at(-1);
  const [one, setOne] = useState<ChatMessage | null>(null), [stuck, setStuck] = useState<Sent | null>(null), [about, setAbout] = useState(false), [away, setAway] = useState(false), [below, setBelow] = useState(0), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const [fresh] = useState(() => { const b = getState().boot?.chats?.find((x) => x.group === id); return b ? unreadOf(getChats(), b) : 0; });
  const [mark, setMark] = useState<string | null>(null), size = useRef({ h: 0, n: 0 }), raf = useRef(0), awayRef = useRef(false), belowRef = useRef(0);
  awayRef.current = away; belowRef.current = below;
  const today = dayOf(now());
  const rows = useMemo(() => list.map((m, i) => {
    const p = list[i - 1], q = list[i + 1], md = dayOf(m.at);
    const isDay = !p || dayOf(p.at) !== md, isNew = m.id === mark;
    const head = isDay || isNew || !p || p.mine !== m.mine || p.name !== m.name || p.committee !== m.committee || m.at - p.at > GAP;
    const end = !q || q.mine !== m.mine || q.at - m.at > GAP || dayOf(q.at) !== md;
    return { m, day: isDay ? (md === today ? "Today" : dateLabel(m.at)) : "", isNew, head, end, time: timeOf(m.at) };
  }), [list, mark, today]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { if (title) document.title = `${title} · ILEAD 2027`; }, [title]);
  useEffect(() => { lastAt.current = Math.max(last?.at ?? 0, mine.at(-1)?.at ?? 0); }, [last, mine, lastAt]);
  /* Where the new ones start is fixed when the chat opens. */
  useLayoutEffect(() => {
    if (!talk.live || !fresh || mark !== null) return;
    const others = list.filter((m) => !m.mine && m.text !== null), first = others[Math.max(0, others.length - fresh)];
    setMark(first?.id ?? "");
  }, [talk.live, fresh, mark, list]);
  useLayoutEffect(() => {
    const e = mark && log.current?.querySelector<HTMLElement>(".talk-new");
    if (e && e.offsetTop < log.current!.scrollHeight - log.current!.clientHeight) { e.scrollIntoView({ block: "start" }); if (log.current!.scrollTop > -60) log.current!.scrollTop = 0; }
  }, [mark]);
  /* The list is anchored at its end. Somebody who reads further up stays at the same line when new ones arrive. */
  useLayoutEffect(() => {
    const e = log.current, h = inner.current?.offsetHeight ?? 0, n = list.at(-1)?.n ?? 0, was = size.current;
    if (e && was.n && n > was.n && e.scrollTop < -40) { e.scrollTop -= h - was.h; setBelow((x) => x + list.filter((m) => m.n > was.n && !m.mine).length); }
    size.current = { h, n };
  }, [list, mine.length, mark]);
  useEffect(() => { if (talk.live && last && !away && document.visibilityState === "visible") void markSeen(id); }, [id, talk.live, last, away]);
  if (dm ? !peer : !g || (g.kind !== "room" && g.kind !== "tribe")) return <Page title="Chat" parent="/"><Empty title="You are not in this group any more">Your current places are under Mine.</Empty></Page>;

  const down = () => { log.current!.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); setBelow(0); };
  const more = async () => { if (busy || !talk.more || !talk.live) return; setBusy(true); await older(id); setBusy(false); };
  const scrolled = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const e = log.current;
      if (!e) return;
      const up = e.scrollTop < -160;
      if (up !== awayRef.current) { awayRef.current = up; setAway(up); }
      if (!up && belowRef.current) { belowRef.current = 0; setBelow(0); }
      if (e.scrollHeight + e.scrollTop - e.clientHeight < 300) void more();
    });
  };
  const kind = dm ? "dm" : g!.kind as "room" | "tribe";
  const close = () => { setOne(null); setSure(false); }, people = g ? `${g.members.length} ${g.members.length === 1 ? "person" : "people"}` : "", links = (one?.text?.match(LINK) ?? []).filter((l) => URL.canParse(l));
  return (
    <main className="chat" ref={root}>
      <header className="bar chat-bar"><button className="icon-btn" aria-label="Back" onClick={() => back("/")}><Icon n="back" /></button>
        <button className="chat-name" onClick={() => setAbout(true)}><h1>{title}</h1><span>{kind === "dm" ? peer!.committee : kind === "tribe" ? `Caravan, ${people}` : people}{talk.muted && ", notices off"}</span></button>
        {dm && peer && <Link className="icon-btn" aria-label={`Locket with ${peer.name}`} to={`/locket/${encodeURIComponent(peer.id)}`}><Icon n="camera" /></Link>}
        <button className="icon-btn" aria-label="About this chat" onClick={() => setAbout(true)}><Icon n="more" /></button></header>
      <Offline />
      <div className="chat-log" ref={log} onScroll={scrolled} tabIndex={0} role="log" aria-label={`Messages in ${title}`}>
        <ol className="talk" ref={inner}>
          {!talk.more && (talk.live || list.length > 0) && <li className="talk-start"><i className="talk-knot" /><p>{list.length || mine.length ? "The chat starts here." : kind === "dm" ? `Nobody has written yet. Say hello to ${peer!.name.split(" ").at(-1)}.` : kind === "room" ? "Nobody has written yet. Say hello before you meet at the door." : "Nobody has written yet. The first word can be yours."}</p></li>}
          {!talk.live && !list.length && <li className="talk-start"><p>{talk.error || "Opening"}</p></li>}
          {busy && <li className="talk-start"><i className="spin" /></li>}
          {rows.map((r) => <MessageRow key={r.m.id} m={r.m} day={r.day} isNew={r.isNew} head={r.head} end={r.end} time={r.time} pick={setOne} />)}
          {mine.map((x, i) => <li key={x.id} className={`msg mine ${i && !mine[i - 1].failed ? "" : "head"} ${x.failed ? "failed" : "waits"}`}><button className="words" aria-label={`You: ${x.text}. ${x.failed ? "Not sent" : "Waiting"}. Options`} onClick={() => setStuck(x)}>{x.text}</button>{(x.failed || !mine[i + 1] || mine[i + 1].failed) && <p className="when">{x.failed ? "Not sent. Tap to try again" : online ? "Sending" : mine.length > 1 ? "These go when there is signal" : "Goes when there is signal"}</p>}</li>)}
        </ol>
      </div>
      {away && <button className="talk-down" onClick={down}>{below > 0 && <b>{below} new</b>}<Icon n="back" size={20} /><span className="sr">Go to the newest</span></button>}
      {blocked && peer && <p className="talk-blocked" role="status"><span>You blocked {peer.name}. Nothing you write reaches them.</span><button className="text-link" onClick={async () => { if (await block(peer, false)) setBlocked(false); }}>Unblock</button></p>}
      <Composer id={id} name={title} hello={talk.live && !list.length && !mine.length && !blocked ? HELLO[kind] : []} send={(t) => { write(id, t); log.current!.scrollTop = 0; setBelow(0); }} />

      <Dialog open={!!one} title={one?.mine ? "Your message" : one ? `From ${one.name}` : ""} onClose={close}>{one && <>
        <p className="quote">{one.text}</p>{links.map((l) => <a key={l} className="row" href={l} target="_blank" rel="noreferrer noopener"><span className="row-main"><span className="row-title">Open {new URL(l).host}</span></span><Icon n="next" size={18} /></a>)}
        <button className="row act" onClick={() => { navigator.clipboard?.writeText(one.text!).then(() => toast("Copied."), () => toast("This phone does not allow copying here.", true)); close(); }}><Icon n="copy" size={22} /><span className="row-main row-title">Copy</span></button>
        {one.mine ? sure ? <Button kind="danger" busy={busy} onClick={async () => { setBusy(true); const ok = await remove(id, one); setBusy(false); if (ok) close(); }}>Delete it for everybody</Button> : <button className="row act danger" onClick={() => setSure(true)}><Icon n="trash" size={22} /><span className="row-main row-title">Delete</span></button>
          : sure ? <><p className="hint">The OC sees this one message, your name and the name of {one.name}. {one.name} is not told.</p><Button busy={busy} onClick={async () => { setBusy(true); const ok = await showOc(id, one); setBusy(false); if (ok) close(); }}>Show it to the OC</Button></> : <button className="row act" onClick={() => setSure(true)}><Icon n="shield" size={22} /><span className="row-main row-title">This is not okay</span></button>}</>}</Dialog>
      <Dialog open={!!stuck} title={stuck?.failed ? "This was not sent" : "Not sent yet"} onClose={() => setStuck(null)}>{stuck && <><p className="quote">{stuck.text}</p>{!stuck.failed && <p className="hint">It goes by itself when there is signal. You can close the app.</p>}{stuck.failed && <Button onClick={() => { again(stuck); setStuck(null); }}>Try again</Button>}<Button kind="quiet" onClick={() => { discard(stuck); setStuck(null); }}>Take it back</Button></>}</Dialog>
      <Dialog open={about} title={title} onClose={() => { setAbout(false); setSureBlock(false); }}>
        <div className="switch-row"><span><strong>Notices</strong><small>{talk.muted ? "Off. The number on Today stays." : "One notice, then quiet until you open the chat."}</small></span><button className="switch" role="switch" aria-checked={!talk.muted} aria-label="Notices" onClick={() => void mute(id, !talk.muted)}><i /></button></div>
        {kind === "dm" ? <>{blocked ? <button className="row act" onClick={async () => { if (await block(peer!, false)) { setBlocked(false); setAbout(false); } }}><Icon n="check" size={22} /><span className="row-main row-title">Unblock {peer!.name}</span></button>
          : sureBlock ? <><p className="hint">{peer!.name} will not find you, and nothing from them reaches you. They are not told.</p><Button kind="danger" onClick={async () => { if (await block(peer!, true)) { setBlocked(true); setAbout(false); setSureBlock(false); } }}>Block {peer!.name}</Button></>
          : <button className="row act danger" onClick={() => setSureBlock(true)}><Icon n="shield" size={22} /><span className="row-main row-title">Block this person</span></button>}</>
          : <Link to={`/group/${encodeURIComponent(id)}`} className="row"><span className="row-main"><span className="row-title">Who is here</span><span className="row-sub">{people}{kind === "room" ? " in this room" : " in this Caravan"}</span></span><Icon n="next" size={18} /></Link>}
        <p className="hint">{kind === "dm" ? "Only you and this person" : kind === "room" ? "Only the people in this room" : "Only your Caravan"} can read this chat in the app. The OC sees a message only when somebody here shows it to them. Everything is deleted on {dateLabel(PHOTOS_DELETED).split(" ").slice(1).join(" ")} 2027.</p></Dialog>
    </main>
  );
}

function Composer({ id, name, hello, send }: { id: string; name: string; hello: string[]; send: (text: string) => void }) {
  const [text, setText] = useState(() => { try { return localStorage.getItem(draft(id)) ?? ""; } catch { return ""; } }), box = useRef<HTMLTextAreaElement>(null), ready = text.trim() !== "";
  const textRef = useRef(text), savedRef = useRef(text), timerRef = useRef(0);
  textRef.current = text;
  const save = useCallback(() => {
    clearTimeout(timerRef.current); timerRef.current = 0;
    const v = textRef.current;
    if (v === savedRef.current) return;
    savedRef.current = v;
    try { if (v) localStorage.setItem(draft(id), v); else localStorage.removeItem(draft(id)); } catch { /* typed, not kept */ }
  }, [id]);
  useLayoutEffect(() => { const e = box.current!; e.style.height = "auto"; e.style.height = `${Math.min(e.scrollHeight + 3, 132)}px`; }, [text]);
  useEffect(() => { if (text !== savedRef.current && !timerRef.current) timerRef.current = window.setTimeout(save, 400); }, [text, save]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", hide);
    addEventListener("pagehide", save);
    return () => { document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", save); save(); };
  }, [save]);
  /* The keyboard stays open after sending. */
  const go = () => {
    if (!ready) return;
    clearTimeout(timerRef.current); timerRef.current = 0; savedRef.current = "";
    try { localStorage.removeItem(draft(id)); } catch { /* ignore */ }
    send(text.trim()); setText(""); box.current!.focus();
  };
  return <div className="composer">{hello.length > 0 && !text && <div className="hello-words">{hello.map((h) => <button key={h} onClick={() => { setText(h); box.current!.focus(); }}>{h}</button>)}</div>}
    <div className="composer-in"><textarea ref={box} rows={1} maxLength={CHAT_MAX} enterKeyHint="enter" aria-label={`Write to ${name}`} placeholder={`Write to ${name}`} value={text} onChange={(e) => setText(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(hover: hover) and (pointer: fine)").matches) { e.preventDefault(); go(); } }} />
      <button className="composer-go" aria-label="Send" disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={go}><Icon n="up" /></button></div>
    {text.length > CHAT_MAX - 60 && <p className="hint">{CHAT_MAX - text.length} characters left</p>}</div>;
}
