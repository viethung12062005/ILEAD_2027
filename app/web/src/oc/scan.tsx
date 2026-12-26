/* The gate. One look at the answer is enough: a color, a word and the name. It works without signal. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Checkpoint, Roster, RosterEntry, Verdict } from "../../../shared/types.ts";
import { codeValue, judge, passHash, PASS_PREFIX } from "../../../shared/verdict.ts";
import { dayOf, timeOf } from "../../../shared/conference.ts";
import { Camera } from "../camera.tsx";
import { Button, Dialog, Icon, useAwake } from "../ui.tsx";
import { message, toast } from "../lib/store.ts";
import { useHold } from "../lib/release.ts";
import { now, send } from "../lib/api.ts";
import { Entry, Field, matches, Screen, Search, Thread, useAsk, useId, when } from "./kit.tsx";
import { device, doneHere, flush, loadGates, loadRoster, record, savedGates, savedRoster, useScans } from "./scans.ts";

const SAY: Record<Verdict, string> = { ok: "Welcome", late: "Welcome, late", repeat: "Already here", wrong: "Not on this list", unknown: "Not a valid pass" };
let audio: AudioContext | null = null;
/* Two rising notes for yes, one low note for look again. */
function sound(good: boolean) {
  navigator.vibrate?.(good ? 60 : [120, 80, 120]);
  try { audio ??= new AudioContext(); void audio.resume(); for (const [f, at, len] of good ? [[660, 0, .09], [990, .09, .13]] : [[196, 0, .34]]) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at; o.frequency.value = f; o.type = good ? "sine" : "square"; g.gain.setValueAtTime(good ? .3 : .12, t); g.gain.exponentialRampToValueAtTime(.001, t + len); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len); } } catch { /* silent phone */ }
}
interface Seen { v: Verdict; person: RosterEntry | null; at: number; n: number }

export function Scan() {
  const id = useId(), [gates, setGates] = useState<Checkpoint[]>(savedGates);
  useEffect(() => { loadGates().then(setGates).catch((e) => { if (!savedGates().length) toast(message(e), true); }); }, []);
  const gate = gates.find((g) => g.id === id);
  return id && gate ? <Gate key={id} gate={gate} /> : <Gates gates={gates} />;
}
const moment = (g: Checkpoint) => g.lateAt ?? g.startsAt;
const dayFor = (g: Checkpoint) => (g.id.startsWith("breakfast:") ? g.id.slice(10) : moment(g) ?? g.closesAt ? dayOf((moment(g) ?? g.closesAt)!) : "");
/* The gate somebody needs now comes first, finished ones last. */
const rank = (g: Checkpoint) => { const t = now(), at = moment(g) ?? 0; return !at ? 1e15 : g.closesAt && g.closesAt < t ? 2e15 - at : Math.abs(at - t); };
function Gates({ gates }: { gates: Checkpoint[] }) {
  const [q, setQ] = useState(""), today = dayOf(now()), hit = gates.filter((g) => matches(q, g.label)), near = hit.filter((g) => !dayFor(g) || dayFor(g) === today), rest = hit.filter((g) => !near.includes(g));
  near.sort((a, b) => rank(a) - rank(b));
  /* The gate within 90 minutes of its start or late time is almost surely where the OC stands: mark it so one tap is enough. */
  const nowGate = near.find((g) => moment(g) && Math.abs(moment(g)! - now()) < 90 * 60_000 && !(g.closesAt && g.closesAt < now()));
  const line = (g: Checkpoint) => <Entry key={g.id} to={`/oc/scan/${encodeURIComponent(g.id)}`} title={g.id === nowGate?.id ? `Now: ${g.label}` : g.label} sub={[g.place, g.lateAt ? `Late from ${when(g.lateAt)}` : g.startsAt && `From ${when(g.startsAt)}`].filter(Boolean).join(". ") || undefined} end={<Icon n="next" size={18} />} />;
  return <Screen title="Scan"><p className="hint">Choose where you stand. The list is saved on this phone, so scanning works without signal.</p><Search value={q} onChange={setQ} label="Find a gate" />{near.map(line)}{rest.length > 0 && <section className="section"><div className="section-head"><h2>Other days</h2></div>{rest.map(line)}</section>}{!gates.length && <p className="hint">Loading the gates.</p>}</Screen>;
}

export function ScanBus({ id }: { id: string }) {
  const own = (l: Checkpoint[]) => l.find((g) => g.id === `bus:${id}`), [gate, setGate] = useState(() => own(savedGates())), [error, setError] = useState(""), parent = `/group/${encodeURIComponent(id)}`;
  useEffect(() => { loadGates().then((l) => setGate(own(l))).catch((e) => setError(message(e))); }, [id]);
  return gate ? <Gate gate={gate} parent={parent} /> : <Screen title="Check passes" parent={parent}><p className="hint">{error || "Loading your bus."}</p></Screen>;
}
function Gate({ gate, parent = "/oc/scan" }: { gate: Checkpoint; parent?: string }) {
  const [roster, setRoster] = useState<Roster | null>(() => savedRoster(gate.id)), [seen, setSeen] = useState<Seen | null>(null), [find, setFind] = useState(false), [guest, setGuest] = useState(false), [q, setQ] = useState(""), s = useScans(), last = useRef({ raw: "", at: 0 }), n = useRef(0), { ask, asking } = useAsk();
  useAwake();
  useHold(true, "scanner");
  const load = useCallback(() => loadRoster(gate.id).then(setRoster).catch(() => undefined), [gate.id]);
  useEffect(() => { void load(); const a = setInterval(load, 30_000), b = setInterval(ping, 60_000); ping(); return () => { clearInterval(a); clearInterval(b); }; function ping() { void send("POST", "/oc/devices", { device: device(), checkpoint: gate.id, unsent: snapshot.current }).catch(() => undefined); } }, [gate.id, load]);
  const snapshot = useRef(0); snapshot.current = s.waiting.length;
  const byHash = useMemo(() => new Map(roster?.people.map((p) => [p.passHash, p])), [roster]), expected = roster?.people.filter((p) => p.expected) ?? [], here = new Map([...doneHere(gate.id)]);
  const doneOf = (p: RosterEntry) => p.doneAt ?? here.get(p.id) ?? null, inside = expected.filter((p) => doneOf(p) !== null).length;

  /* One verdict for the camera and for the name list. */
  const decide = (p: RosterEntry | null, reason?: string) => {
    const t = now(), done = p ? doneOf(p) : null, v = judge(gate, p ? { expected: p.expected, doneAt: done } : null, t);
    if (p && (v === "ok" || v === "late" || (v === "wrong" && reason)) && !record({ checkpoint: gate.id, personId: p.id, ...(reason ? { reason } : {}) })) { toast("This phone is full. Write the name on paper.", true); return; }
    if (p && v === "repeat" && gate.once) record({ checkpoint: gate.id, personId: p.id });
    const good = v === "ok" || v === "late" || !!(v === "wrong" && reason);
    sound(good); setSeen({ v: good && v === "wrong" ? "ok" : v, person: p, at: done ?? t, n: ++n.current });
  };
  const code = async (raw: string) => {
    if (raw === last.current.raw && Date.now() - last.current.at < 4000) { last.current.at = Date.now(); return; }
    last.current = { raw, at: Date.now() };
    const value = codeValue(raw, PASS_PREFIX);
    decide(value && roster ? byHash.get(await passHash(value)) ?? null : null);
  };
  const shut = !!gate.strict && !gate.mayAdmit;
  const byHand = (p: RosterEntry) => !p.expected && shut ? ask({ title: `${p.name} is not on this list`, text: `${p.note ? `${p.note}. ` : ""}Do not let this person in yourself. Call the door lead.`, yes: "I am calling", run: () => true }) : ask({ title: p.name, text: p.expected ? `${p.committee}. Check the name card first.` : `${p.name} is not expected here. ${p.note ?? ""}`, yes: p.expected ? "Check in" : "Let in anyway", danger: !p.expected, reasons: ["Phone is empty", "No phone", "Pass does not scan", ...(p.expected ? [] : ["Change agreed with OC"])], run: (why) => { decide(p, why); setFind(false); setQ(""); } });
  const name = seen?.person?.name;
  return <Screen title={gate.label} parent={parent} className="oc-scan">
    <div className="gate"><span><strong>{inside} of {expected.length}</strong><small>{gate.lateAt ? `Late from ${timeOf(gate.lateAt)}` : roster ? `List of ${timeOf(roster.at)}` : "The list is loading"}</small></span><button className="text-link" onClick={() => { void load(); void flush(); }}>Refresh</button></div>
    <Thread n={inside} of={expected.length} label={`${inside} of ${expected.length} are in`} />
    <div className="scan-cols"><div>{roster ? <Camera onCode={(r) => void code(r)} hint="Hold the pass inside the frame" paused={find || guest} /> : <div className="camera wait"><p>The list must be loaded once before you can scan.</p></div>}</div><div>
      <div className={`verdict ${seen ? `${seen.v} pop` : ""}`} key={seen?.n ?? 0} role="status" aria-live="assertive">{seen ? <><Icon n={seen.v === "ok" || seen.v === "late" ? "check" : "close"} size={44} /><span><strong>{name ?? SAY[seen.v]}</strong>{name && <span>{SAY[seen.v]}{seen.v === "repeat" && `, since ${timeOf(seen.at)}`}</span>}<small>{seen.person ? [seen.person.committee, seen.person.note].filter(Boolean).join(". ") : "Ask for the name and use Find by name."}</small></span></> : <span><strong>Ready</strong><small>The answer appears here with a sound.</small></span>}</div>
      {seen?.v === "wrong" && seen.person && <Button kind="quiet" onClick={() => byHand(seen.person!)}>{shut ? "What do I do now?" : "Let in anyway"}</Button>}
      <div className="scan-foot"><Button kind="quiet" onClick={() => setFind(true)}>Find by name</Button><Button kind="quiet" onClick={() => setGuest(true)}>Not on the list</Button></div>
      {s.waiting.length > 0 ? <p className={`unsent ${s.failed ? "bad" : ""}`}>{s.waiting.length} {s.waiting.length === 1 ? "scan waits" : "scans wait"} for signal. Keep this phone and do not sign out.</p> : <p className="unsent">Everything is sent. {device()}</p>}
      {s.refused.length > 0 && <p className="unsent bad">{s.refused.length} not accepted: {s.refused.at(-1)!.reason}</p>}
    </div></div>
    <Dialog open={find} title="Find by name" onClose={() => { setFind(false); setQ(""); }}><Search auto value={q} onChange={setQ} label="Name or committee" />
      {(q ? roster?.people.filter((p) => matches(q, p.name, p.committee)) : expected.filter((p) => doneOf(p) === null))?.slice(0, 30).map((p) => <button key={p.id} className="row" onClick={() => (doneOf(p) !== null ? decide(p) : byHand(p))}><span className="row-main"><span className="row-title">{p.name}</span><span className="row-sub">{p.committee}{!p.expected && ", not expected here"}</span></span>{doneOf(p) !== null && <span className="say good">In {timeOf(doneOf(p)!)}</span>}</button>)}
    </Dialog>
    <Guest open={guest} close={() => setGuest(false)} gate={gate} />{asking}
  </Screen>;
}
function Guest({ open: on, close, gate }: { open: boolean; close: () => void; gate: Checkpoint }) {
  const [name, setName] = useState(""), [from, setFrom] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), evening = !!gate.strict;
  return <Dialog open={on} title="Not on the list" onClose={close}><p className="lead">{evening ? "Do not let this person in yourself. Call the door lead, then write the name here." : "Let the person in and write down who it is. The desk follows up."}</p>
    <Field label="Full name" value={name} onChange={setName} max={80} /><Field label="Committee" value={from} onChange={setFrom} max={80} /><Field label="Note (optional)" value={note} onChange={setNote} />
    <Button busy={busy} disabled={name.trim().length < 2 || !from.trim()} onClick={async () => { setBusy(true); try { await send("POST", "/oc/unlisted", { id: crypto.randomUUID(), checkpoint: gate.id, name: name.trim(), committee: from.trim(), note: note.trim() || null, at: now() }); toast("Written down. The desk sees it now."); setName(""); setFrom(""); setNote(""); close(); } catch (e) { toast(message(e), true); } setBusy(false); }}>Write down</Button></Dialog>;
}
