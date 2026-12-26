/* Find a person by name or committee and open a direct chat. One short question per pause in typing; nothing is asked below two letters. */
import { useEffect, useRef, useState } from "react";
import { FIND_MIN, type Peer } from "../../../shared/chat.ts";
import { findPeople, openWith } from "../lib/chat.ts";
import { go } from "../lib/router.ts";
import { message, useApp } from "../lib/store.ts";
import { Empty, Icon, Page } from "../ui.tsx";

const WAIT = 300;
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export function Find() {
  const online = useApp((s) => s.online), [q, setQ] = useState(""), [list, setList] = useState<Peer[] | null>(null), [error, setError] = useState(""), [opening, setOpening] = useState(""), turn = useRef(0);
  const word = q.trim();
  useEffect(() => {
    const n = ++turn.current;
    if (word.length < FIND_MIN) { setList(null); setError(""); return; }
    const timer = window.setTimeout(async () => {
      try { const r = await findPeople(word); if (n === turn.current) { setList(r); setError(""); } }
      catch (e) { if (n === turn.current) setError(message(e)); }
    }, WAIT);
    return () => clearTimeout(timer);
  }, [word]);
  const open = async (p: Peer) => {
    if (opening) return;
    setOpening(p.id);
    const g = await openWith(p);
    setOpening("");
    if (g) go(`/chat/${encodeURIComponent(g)}`);
  };
  return (
    <Page title="Message someone" parent="/" className="find">
      <label className="field find-box"><span>Name or committee</span>
        <input type="search" inputMode="search" enterKeyHint="search" autoComplete="off" autoCapitalize="words" spellCheck={false} maxLength={40} placeholder="For example Linh or AIESEC in Hanoi" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></label>
      {word.length < FIND_MIN ? <p className="hint">Type {FIND_MIN} letters or more. Anybody at the conference can write to you, and you can block or mute anybody.</p>
        : error ? <Empty title={online ? "Could not search" : "No signal"}>{online ? error : "Searching needs signal. Try again when you are back online."}</Empty>
        : list === null ? <p className="hint" role="status"><i className="spin" /> Searching</p>
        : list.length === 0 ? <Empty title="Nobody found">Check the spelling, or try the name of the committee.</Empty>
        : <ul className="people" aria-label="People found">{list.map((p) => <li key={p.id}><button className="row" disabled={!!opening} aria-busy={opening === p.id} onClick={() => void open(p)}>
          <i className="talk-sign dm" aria-hidden="true">{initials(p.name)}</i>
          <span className="row-main"><span className="row-title">{p.name}</span><span className="row-sub">{p.committee}</span></span>
          {opening === p.id ? <i className="spin" /> : <Icon n="chat" size={20} />}</button></li>)}</ul>}
    </Page>
  );
}
