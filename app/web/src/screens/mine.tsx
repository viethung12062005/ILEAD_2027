import { useEffect, useRef, useState } from "react";
import { at, dateLabel, DAYS, dayOf, presence, timeOf } from "../../../shared/conference.ts";
import { asksArrival } from "../../../shared/travel.ts";
import type { Group as Place, GroupKind } from "../../../shared/types.ts";
import { HOLD_MAX, type MyMerch, type MyShift } from "../../../shared/oc.ts";
import { useNow } from "../lib/time.ts";
import { detailsOf, newsOf } from "../lib/places.ts";
import { now, get, send } from "../lib/api.ts";
import { useChats } from "../lib/chat.ts";
import { useMine } from "../lib/feedback.ts";
import { dataUrl } from "../lib/photos.ts";
import { open, whole } from "../lib/picture.ts";
import { useHold } from "../lib/release.ts";
import { flag, message, queue, toast, useApp, waiting } from "../lib/store.ts";
import { Button, Dialog, Empty, Icon, Link, Page, Row, Section } from "../ui.tsx";
import { PACKAGE } from "./pass.tsx";

const KINDS: [GroupKind, string, string][] = [["room", "Room", "Rooms are shared a few days before you travel."], ["bus_out", "Bus, going", "Seats are shared a few days before you travel."], ["bus_return", "Bus, return", "Seats are shared during the conference."], ["bus_visit", "Bus to the school", "Seats are shared during the conference."],
  ["tribe", "Caravan", "You meet your Caravan on Day 1."], ["track", "Track", "Your track is being confirmed."], ["commission", "Commission space", "Your place is being confirmed."]];
export const kindName = (k: GroupKind) => KINDS.find((x) => x[0] === k)?.[1] ?? "Group";

export function Mine() {
  const s = useApp(), { oc } = s, b = s.boot!, t = useNow(), duties = b.person.duties.length > 0 || oc;
  /* A line without an answer is shown only for things everybody gets. */
  const expected = (k: GroupKind) => b.person.kind !== "night" && (k === "room" || k === "track" || k === "tribe" || (k === "bus_out" && b.person.half !== "half2" && b.person.kind !== "idg") || (k === "bus_return" && b.person.half !== "half1" && b.person.kind !== "idg"));
  const nextMeal = b.breakfast.find((d) => d.state === "open") ?? b.breakfast.find((d) => d.day >= dayOf(t));
  const trip = (waiting(s, "travel")?.body as typeof b.travel) ?? b.travel, guests = (b.buddies ?? []).filter((x) => x.role === "guest");
  return (
    <Page title="Mine">
      <div className="me"><h2>{b.person.name}</h2><p>{b.person.committee}, {PACKAGE(b.person)}</p>{b.person.diet && <p>Food: {b.person.diet}</p>}<Link to="/help/my-details" className="text-link">Something is wrong</Link></div>
      {duties && <Section title="My shift"><Row to="/oc" title="Open the OC side" sub="Scan, tasks and people" /></Section>}
      {(b.groups.length > 0 || b.person.kind !== "night") && <Section title="My places">
        {KINDS.map(([k, name, later]) => { const g = b.groups.filter((x) => x.kind === k); return g.length ? g.map((x) => <Row key={x.id} to={`/group/${x.id}`} title={x.name} sub={`${name}${x.isLeader ? ", you lead" : ""}${newsOf(x, t) ? `. ${newsOf(x, t)}` : headline(x.meta)}`} end={<ChatCount id={x.id} />} />) : expected(k) ? <Row key={k} title={name} sub={later} /> : null; })}
      </Section>}
      <Section title="My days">
        {nextMeal && <Row to={`/breakfast/${nextMeal.day}`} title="Breakfast" sub={nextMeal.state === "open" ? (nextMeal.choice || waiting(s, `breakfast:${nextMeal.day}`) ? `Chosen for ${dateLabel(at(nextMeal.day, "07:00"))}` : `Choose until ${timeOf(nextMeal.closesAt)}`) : t < nextMeal.opensAt ? `Next form opens ${dateLabel(nextMeal.opensAt)}, ${timeOf(nextMeal.opensAt)}` : `${nextMeal.choice === "skip" ? "No breakfast" : nextMeal.choice || "No choice"} for ${dateLabel(at(nextMeal.day, "07:00"))}. The form is closed`} />}
        <Row to="/travel" title="Getting there and home" sub={guests.length ? `You look after ${guests.map((x) => x.name).join(" and ")}` : trip?.arrivesAt ? `You arrive ${dateLabel(trip.arrivesAt)}, ${timeOf(trip.arrivesAt)}` : trip && asksArrival(b.person) && t < presence(b.person)[0] ? "Tell us when you arrive" : "Address for your driver, times and flights"} />
        {flag("connect") && <Row to="/meet" title="People to meet" sub="Your card, suggestions and people you met" />}
        {flag("play") && <Row to="/play" title="Badges and missions" sub="Three small missions every day" />}
        {flag("weave") && <Row to="/weave" title="My Weave" sub={`${b.threads.length} ${b.threads.length === 1 ? "thread" : "threads"} so far`} />}
        <Row to={flag("photos") ? "/photos/mine" : "/photos/albums"} title={flag("photos") ? "My moments" : "Photo albums"} sub={flag("photos") ? "Your photos and the albums of each day" : "Pictures of each day"} />
        {b.person.kind === "faci" && <Row to="/shift" title="Sessions I lead" sub="Where, when and how many people" />}
        {flag("merch") && <Row to="/merch" title="Merchandise" sub="Your orders, and things the desk keeps for you" />}
        {b.person.kind !== "night" && <Row to="/check-out" title="Check-out" sub={`Steps for your last day, ${dateLabel(presence(b.person)[1])}`} />}
      </Section>
    </Page>
  );
}
/* How many messages wait in the chat of this group. */
function ChatCount({ id }: { id: string }) {
  const seen = useChats((c) => c.seen[id] ?? 0), b = useApp((s) => s.boot?.chats?.find((x) => x.group === id)), on = useApp(() => flag("chat"));
  const n = b && on ? (b.last && seen >= b.last.n ? 0 : b.unread) : 0;
  return n ? <><b className="badge" aria-hidden="true">{n > 99 ? "99+" : n}</b><span className="sr">{n} new in the chat</span></> : null;
}
const headline = (m: Record<string, string>) => { const v = m.State ?? m.Leaves ?? m["Meeting point"]; return v ? `. ${v}` : ""; };

export function Group({ id }: { id: string }) {
  const { groups, person } = useApp().boot!, t = useNow(), g = groups.find((x) => x.id === id);
  if (!g) return <Page title="Group" parent="/mine"><Empty title="You are not in this group any more">Your current places are under Mine.</Empty></Page>;
  return (
    <Page title={g.name} parent="/mine">
      {newsOf(g, t) && <p className="lead place-news" role="status">{newsOf(g, t)}.</p>}
      {flag("chat") && (g.kind === "room" || g.kind === "tribe") && <Link to={`/chat/${encodeURIComponent(g.id)}`} className="btn quiet chat-link"><Icon n="chat" />Open the chat<ChatCount id={g.id} /></Link>}
      {g.isLeader && g.kind.startsWith("bus") && <BusLead g={g} />}
      {(g.isLeader || person.kind === "faci") && g.kind === "room" && <RoomCheck g={g} />}
      {detailsOf(g).length > 0 && <dl className="pairs">{detailsOf(g).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <Section title={`${g.members.length} ${g.members.length === 1 ? "person" : "people"}`}><ul className="people">{g.members.map((m, i) => <li key={i}><span>{m.name}</span><small>{m.committee}{m.leader && ", leader"}</small></li>)}</ul></Section>
    </Page>
  );
}

/* The room leader answers once after getting the key. A problem reaches the help desk at the same moment. */
function RoomCheck({ g }: { g: Place }) {
  const s = useApp(), [bad, setBad] = useState(false), [note, setNote] = useState(""), [photo, setPhoto] = useState(""), file = useRef<HTMLInputElement>(null), sent = waiting(s, `room:${g.id}`)?.body as { status: string } | undefined, now = sent?.status ?? g.check?.status;
  useHold(note.trim() !== "" || photo !== "", "room");
  const say = (status: "fine" | "problem") => { queue({ key: `room:${g.id}`, method: "POST", path: "/me/room-check", body: { status, ...(status === "problem" ? { note: note.trim(), ...(photo ? { photo } : {}) } : {}) }, label: "Your room check" }); setBad(false); setNote(""); setPhoto(""); };
  const pick = async (f?: File) => { if (f) try { const p = await open(f); setPhoto(whole(p)); URL.revokeObjectURL(p.url); } catch (e) { toast(message(e), true); } };
  if (now && !bad) return <div className="notice"><strong>{now === "fine" ? "The room is fine" : "The OC knows about the problem"}</strong> {sent ? "This goes to the OC as soon as there is signal." : now === "fine" ? "Thank you for checking." : "The answer appears under Guide, Write to the OC."}<button className="text-link" onClick={() => (now === "fine" ? setBad(true) : say("fine"))}>{now === "fine" ? "Something is wrong now" : "It is solved"}</button></div>;
  return <div className="notice"><strong>You lead this room.</strong> Look at the beds, lights, shower and lock, then tell us.
    {bad ? <><label className="field"><span>What is wrong?</span><textarea rows={2} maxLength={500} autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="with-photo">{photo && <img src={dataUrl(photo)} alt="Your photo of the problem" />}<button className="text-link" onClick={() => (photo ? setPhoto("") : file.current!.click())}>{!photo && <Icon n="camera" size={22} />}{photo ? "Remove the photo" : "Add a photo, seen only by the OC"}</button></div><input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <Button disabled={note.trim().length < 3} onClick={() => say("problem")}>Tell the OC</Button><Button kind="quiet" onClick={() => setBad(false)}>Cancel</Button></>
      : <div className="btn-pair"><Button onClick={() => say("fine")}>All fine</Button><Button kind="quiet" onClick={() => setBad(true)}>Something is wrong</Button></div>}</div>;
}
/* The bus leader checks passes at the door, then reports the head count before the bus leaves. */
function BusLead({ g }: { g: Place }) {
  const s = useApp(), sent = waiting(s, `bus:${g.id}`)?.body as { count: number } | undefined, last = sent?.count ?? g.report?.count, [n, setN] = useState(""), v = n === "" ? null : +n;
  return <div className="notice"><strong>You lead this bus.</strong> Check each pass at the door. Count heads again when everybody sits.
    <Link to={`/bus-scan/${encodeURIComponent(g.id)}`} className="btn main"><Icon n="scan" />Check passes</Link>
    <div className="headcount"><span>On the bus now<small>{last === undefined ? `${g.members.length} on the list` : sent ? "Not sent yet" : `You reported ${last}${g.report ? ` at ${timeOf(g.report.at)}` : ""}`}</small></span><input className="number" aria-label="People on the bus now" inputMode="numeric" autoComplete="off" maxLength={3} value={n} placeholder={last === undefined ? "0" : `${last}`} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} /></div>
    {v !== null && v !== g.members.length && <p className="hint">The list has {g.members.length}. Call the OC before you leave if somebody is missing.</p>}
    {v !== null && <Button onClick={() => { queue({ key: `bus:${g.id}`, method: "POST", path: `/me/bus/${encodeURIComponent(g.id)}/report`, body: { count: v }, label: "Your head count" }); setN(""); toast(s.online ? "The OC has your count." : "Your count goes when there is signal."); }}>Report {v} {v === 1 ? "person" : "people"}</Button>}</div>;
}

/* What I ordered, what the desk keeps for me, and what it still sells. The last answer stays on the phone. */
const vnd = (n: number) => `${new Intl.NumberFormat("en-US").format(n)} VND`, named = (x: { name: string; size: string | null }) => `${x.name}${x.size ? `, ${x.size}` : ""}`;
export function MyMerchPage() {
  const KEY = "il27.merch", [m, setM] = useState<MyMerch | null>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } }), [error, setError] = useState(""), t = useNow(60_000);
  const [pick, setPick] = useState<string | null>(null), [size, setSize] = useState(""), [busy, setBusy] = useState(false);
  const show = (x: MyMerch) => { setM(x); setError(""); try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* shown, not kept */ } };
  useEffect(() => { get<MyMerch>("/me/merch").then(show).catch((e) => setError(message(e))); }, []);
  if (!m) return <Page title="Merchandise" parent="/mine">{error ? <Empty title="This needs signal once">{error}</Empty> : <p className="hint">Opening</p>}</Page>;
  const open = m.orders.filter((o) => o.paid && o.lines.some((l) => l.given < l.qty)), goods = [...new Map(m.items.map((i) => [i.name, m.items.filter((x) => x.name === i.name)])).entries()];
  const hold = m.hold && m.hold.until > t ? m.hold : null, held = hold?.lines.reduce((n, l) => n + l.qty, 0) ?? 0, sorts = goods.find(([n]) => n === pick)?.[1] ?? [], chosen = sorts.find((x) => x.size === (size || null)) ?? (sorts.length === 1 ? sorts[0] : undefined);
  /* The stock decides, so this needs signal: nothing is promised from the phone alone. */
  const keep = async (lines: { sku: string; qty: number }[], done: string) => {
    setBusy(true);
    try { show(lines.length ? await send<MyMerch>("PUT", "/me/merch/hold", { lines }) : await send<MyMerch>("DELETE", "/me/merch/hold", {})); setPick(null); toast(done); }
    catch (e) { toast(message(e), true); void get<MyMerch>("/me/merch").then(show).catch(() => undefined); }
    setBusy(false);
  };
  const kept = (sku: string, by: number) => { const n = new Map((hold?.lines ?? []).map((l) => [l.sku, l.qty])); n.set(sku, (n.get(sku) ?? 0) + by); return [...n].filter(([, qty]) => qty > 0).map(([k, qty]) => ({ sku: k, qty })); };
  return <Page title="Merchandise" parent="/mine">
    {m.desk && <dl className="pairs"><div><dt>Desk</dt><dd>{m.desk.place}</dd></div><div><dt>Open</dt><dd>{m.desk.hours}</dd></div></dl>}
    {open.length > 0 && <p className="lead">{open.length === 1 ? "An order is" : `${open.length} orders are`} ready for you. Show your pass at the desk.</p>}
    {hold && <Section title="Kept for you"><article className="order"><p className="hint">Until {timeOf(hold.until)}, {dateLabel(hold.until)}. Show your pass at the desk and pay there.</p><ul>{hold.lines.map((l) => <li key={l.sku}><span>{l.qty > 1 && `${l.qty} × `}{named(l)}</span><button className="text-link" disabled={busy} aria-label={`Give back one ${named(l)}`} onClick={() => void keep(kept(l.sku, -1), "Given back.")}>{l.qty > 1 ? "One less" : "Give back"}</button></li>)}<li><span>To pay</span><b>{vnd(hold.total)}</b></li></ul></article></Section>}
    {(m.orders.length > 0 || !hold) && <Section title="Your orders">{m.orders.map((o) => <article className="order" key={o.code}><p className="hint">{o.code}{!o.paid && ". Not paid yet"}</p><ul>{o.lines.map((l, i) => <li key={i} className={l.given >= l.qty ? "got" : ""}><span>{named(l)}</span><b>{l.given >= l.qty ? "Collected" : l.given ? `${l.given} of ${l.qty} collected` : `${l.qty}`}</b></li>)}</ul></article>)}{!m.orders.length && <p className="hint">You have no order. The desk sells what is left below.</p>}</Section>}
    {goods.length > 0 && <Section title="At the desk"><ul className="goods-list">{goods.map(([name, all]) => { const left = all.filter((x) => !x.soldOut), pic = all.find((x) => x.image)?.image, low = Math.min(...all.map((x) => x.price)); return <li key={name} className={left.length ? "" : "out"}>{pic ? <img src={pic} alt="" loading="lazy" /> : <i><Icon n="bag" /></i>}<span><strong>{name}</strong><small>{!left.length ? "Sold out" : left[0].size ? `Sizes ${left.map((x) => `${x.size}${x.price > low ? ` (+${vnd(x.price - low)})` : ""}`).join(", ")}` : "Available"}</small>{left.length > 0 && all[0].sku && held < HOLD_MAX && <button className="text-link" aria-label={`Keep one ${name} for me`} onClick={() => { setSize(""); setPick(name); }}>Keep one for me</button>}</span><b>{vnd(low)}</b></li>; })}</ul><p className="hint">Pay in cash or by bank transfer at the desk. It keeps up to {HOLD_MAX} pieces for you, so you do not have to hurry in the break.</p></Section>}
    <Dialog open={!!pick} title={pick ?? ""} onClose={() => setPick(null)}>{sorts.length > 1 && <div className="cats" role="group" aria-label="Size">{sorts.map((x) => <button key={x.size} disabled={x.soldOut} aria-pressed={x.size === size} onClick={() => setSize(x.size ?? "")}>{x.size}{x.soldOut && ", sold out"}</button>)}</div>}<p className="hint">The desk puts it aside until 22:00. After 18:00 it stays until 22:00 the next day. You pay when you collect it.</p><Button busy={busy} disabled={!chosen?.sku} onClick={() => void keep(kept(chosen!.sku!, 1), "It is kept for you at the desk.")}>{chosen ? `Keep it, ${vnd(chosen.price)}` : "Choose a size"}</Button></Dialog>
  </Page>;
}

const HOUR = 3_600_000;
/* The room is counted once everybody sits. The OC compares it with the expected number. */
function TrackCount({ x }: { x: MyShift["sessions"][number] }) {
  const s = useApp(), sent = waiting(s, `count:${x.itemId}`)?.body as { count: number } | undefined, [saved, setSaved] = useState<number | null>(null), last = sent?.count ?? saved ?? x.count ?? null, [n, setN] = useState("");
  return <div className="notice"><div className="headcount"><span>People in the room<small>{last === null ? `${x.expected} expected` : sent ? "Not sent yet" : `You counted ${last}`}</small></span><input className="number" aria-label={`People in the room, ${x.title}`} inputMode="numeric" autoComplete="off" maxLength={3} value={n} placeholder={`${last ?? 0}`} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} /></div>
    {n !== "" && <Button onClick={() => { queue({ key: `count:${x.itemId}`, method: "POST", path: `/me/session/${encodeURIComponent(x.itemId)}/count`, body: { count: +n, at: now() }, label: "Your head count" }); setSaved(+n); setN(""); toast(s.online ? "The OC has your count." : "Your count goes when there is signal."); }}>Send {+n}</Button>}</div>;
}

/* For facilitators: every session of their groups, with the number of people to expect. */
export function ShiftPage() {
  const KEY = "il27.shift", faci = useApp((s) => s.boot!.person.kind === "faci"), [m, setM] = useState<MyShift | null>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } }), [error, setError] = useState(""), t = useNow();
  useEffect(() => { if (faci) get<MyShift>("/me/shift").then((x) => { setM(x); try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* shown, not kept */ } }).catch((e) => setError(message(e))); }, [faci]);
  const days = DAYS.map((d) => ({ d, list: (m?.sessions ?? []).filter((x) => dayOf(x.startsAt) === d.date && x.endsAt + HOUR > t) })).filter((x) => x.list.length);
  if (!faci) return <Page title="Sessions I lead" parent="/mine"><Empty title="This page is for facilitators">Your own sessions are in the Agenda.</Empty><Link to="/agenda" className="btn main">Open the Agenda</Link></Page>;
  return <Page title="Sessions I lead" parent="/mine">{!m && <p className="hint">{error || "Opening"}</p>}
    {days.map(({ d, list }) => <Section key={d.date} title={dateLabel(at(d.date, "12:00"))}>{list.map((x) => <div key={x.itemId}><Row to={`/session/${x.itemId}`} title={x.title} sub={`${timeOf(x.startsAt)} to ${timeOf(x.endsAt)}, ${x.place}`} end={`${x.expected} people`} />{t >= x.startsAt - HOUR / 4 && <TrackCount x={x} />}</div>)}</Section>)}
    {m && !days.length && <Empty title="Nothing left to lead">Your groups have no more sessions.</Empty>}</Page>;
}

export function Breakfast({ day }: { day: string }) {
  const s = useApp(), b = s.boot!, t = useNow(), d = b.breakfast.find((x) => x.day === day);
  if (!d) return <Page title="Breakfast" parent="/mine"><Empty title="Breakfast on this day is not part of your package" /></Page>;
  const wait = waiting(s, `breakfast:${day}`), choice = (wait?.body as { choice: string } | undefined)?.choice ?? d.choice, open = t >= d.opensAt && t < d.closesAt && d.state !== "collected";
  const pick = (c: string) => queue({ key: `breakfast:${day}`, method: "PUT", path: `/breakfast/${day}`, body: { choice: c, answeredAt: t }, label: "Your breakfast choice" });
  return (
    <Page title="Breakfast" parent="/mine">
      <div className="days few" role="group" aria-label="Day">{b.breakfast.map((x) => <Link key={x.day} replace to={`/breakfast/${x.day}`} className={x.day === day ? "on" : ""}><small>{dateLabel(at(x.day, "07:00")).slice(0, 3)}</small>{Number(x.day.slice(8))}</Link>)}</div>
      <p className="lead">{d.state === "collected" ? "You already collected this breakfast. Enjoy." : open ? `Choose until ${timeOf(d.closesAt)} on ${dateLabel(d.closesAt)}. You can change it until then.` : t < d.opensAt ? `The form opens on ${dateLabel(d.opensAt)} at ${timeOf(d.opensAt)}.` : choice ? "The form is closed. This is what the kitchen has for you." : "The form is closed and we have no choice from you. Please talk to the OC desk."}</p>
      <div className="options" role="radiogroup" aria-label="Breakfast">{[...d.options, "skip"].map((o) => <button key={o} role="radio" aria-checked={choice === o} disabled={!open} onClick={() => pick(o)}><i />{o === "skip" ? "No breakfast for me" : o}</button>)}</div>
      <p className="saved" role="status">{wait ? "Not sent yet. It goes as soon as there is signal." : choice && open ? "Saved. The kitchen will see it." : ""}</p>
      {b.person.diet ? <p className="hint">We have this about your food: {b.person.diet}.</p> : <p className="hint">Do you have an allergy? <Link to="/help/food" className="text-link">Tell the OC</Link></p>}
    </Page>
  );
}

/* Ticks stay on this phone: they are the person's own list. */
export function CheckOut() {
  const s = useApp(), { groups, person } = s.boot!, [mine] = useMine(), lead = groups.some((g) => g.kind === "room" && g.isLeader), KEY = "il27.checkout", t = useNow(), home = groups.find((g) => g.kind === "bus_return");
  const [done, setDone] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(done)), [done]);
  const steps = [["look", "Look under the bed, in the bathroom and at the sockets"], ["bag", "Bring your bags to the luggage area"], ["room", "Leave the room with the lights and heater off"], ...(lead ? [["count", "You lead the room: check that everybody is out"], ["key", "You lead the room: give the key back to the OC desk"]] : []), ["feedback", "Tell us how the conference was"], ["bus", person.kind === "idg" ? "Check your transfer with the International desk" : "Check your bus and its time"]];
  /* The feedback step ticks itself once the closing feedback is sent. */
  const sent = !!mine?.closing || !!waiting(s, "feedback:closing"), last = dayOf(t) >= dayOf(presence(person)[1]), isDone = (k: string) => done.includes(k) || (k === "feedback" && sent), left = steps.filter((x) => !isDone(x[0])).length;
  return (
    <Page title="Check-out" parent="/mine">
      <p className="lead">{!left ? "All done. Travel safely, and see you on the road." : `${left} ${left === 1 ? "step" : "steps"} left.`}</p>
      <ul className="ticks">{steps.map(([k, l]) => <li key={k}><label><input type="checkbox" checked={isDone(k)} disabled={k === "feedback" && sent} onChange={(e) => setDone(e.target.checked ? [...done, k] : done.filter((x) => x !== k))} /><span>{l}</span></label></li>)}</ul>
      <Section>{flag("feedback") && !sent && <Row to="/rate/closing" title="Give feedback" sub={last ? "Two minutes, seen without your name" : `Opens ${dateLabel(presence(person)[1])}`} />}<Row to={home ? `/group/${home.id}` : "/mine"} title="See my bus" sub={home ? newsOf(home, t) : undefined} /></Section>
    </Page>
  );
}
