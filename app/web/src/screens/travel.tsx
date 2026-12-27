/* Getting to Tam Chúc and home again. The address and the phrases work without signal. */
import { useState } from "react";
import { dateLabel, dayOf, presence, timeOf } from "../../../shared/conference.ts";
import { asksFlight, NO_TRAVEL, phoneOf, tight, TRAVEL_FROM, TRAVEL_UNTIL, WAY_NAMES, WAYS, whatsappLink, type Buddy, type Travel as Trip, type Way } from "../../../shared/travel.ts";
import { queue, toast, useApp, waiting } from "../lib/store.ts";
import { Button, Icon, Link, Page, Row, Section } from "../ui.tsx";

const ADDRESS = "Khách Xá Tam Chúc, Ba Sao, Kim Bảng, Hà Nam";
const PHRASES: [string, string][] = [[`Làm ơn đưa tôi đến Khách Xá Tam Chúc.`, "Please take me to Khách Xá Tam Chúc."], ["Bao nhiêu tiền?", "How much is it?"], ["Làm ơn gọi số này giúp tôi.", "Please call this number for me."]];
const show = (v: number | null) => (v ? `${dayOf(v)}T${timeOf(v)}` : ""), read = (v: string) => (v ? Date.parse(`${v}:00+07:00`) : null), day = (v: number) => `${dateLabel(v)}, ${timeOf(v)}`;

/* What the phone knows: the server's answer, or the newer one that still waits to be sent. */
function useTrip(): { trip: Trip; unsent: boolean } {
  const s = useApp(), wait = waiting(s, "travel")?.body as Trip | undefined;
  return { trip: wait ?? s.boot!.travel ?? NO_TRAVEL, unsent: !!wait };
}

function Person({ b, note }: { b: Buddy; note?: string }) {
  return <div className="row"><span className="row-main"><span className="row-title">{b.name}</span><span className="row-sub">{b.committee}{note && `. ${note}`}</span></span>{b.whatsapp ? <a className="text-link" href={whatsappLink(b.whatsapp)} target="_blank" rel="noopener">WhatsApp</a> : <span className="row-end">No number yet</span>}</div>;
}

export function Travel() {
  const b = useApp().boot!, { trip, unsent } = useTrip(), p = b.person, people = b.buddies ?? [], mine = people.filter((x) => x.role !== "guest"), guests = people.filter((x) => x.role === "guest"), home = b.groups.find((g) => g.kind === "bus_return"), abroad = p.kind === "idg";
  const close = tight(home?.bus?.departsAt ?? null, trip.leavesAt);
  const share = async () => { try { await navigator.clipboard.writeText(ADDRESS); toast("Address copied"); } catch { toast("Press and hold the address to copy it.", true); } };
  return <Page title="Getting there and home" parent="/mine">
    {guests.length > 0 && <Section title="You look after">{guests.map((g) => <Person key={g.id} b={g} note={g.travel?.arrivesAt ? `Arrives ${day(g.travel.arrivesAt)}${g.travel.flightIn ? `, ${g.travel.flightIn}` : ""}` : "No arrival time yet"} />)}</Section>}
    {abroad && <Section title="Your people here">{mine.map((x) => <Person key={x.id} b={x} note={x.role === "buddy" ? "Your buddy" : "When your buddy does not answer"} />)}{!mine.length && <p className="hint">The OC chooses a buddy for you before you travel. You see the name here.</p>}{b.contacts.slice(0, 2).map((c) => <a key={c.role + c.name} href={`tel:${c.phone}`} className="row"><span className="row-main"><span className="row-title">{c.name}</span><span className="row-sub">{c.role}, {c.phone}</span></span><Icon n="phone" /></a>)}</Section>}
    <Section title="Show this to your driver"><p className="address" lang="vi">{ADDRESS}</p><div className="btn-pair"><Button kind="quiet" onClick={() => void share()}>Copy address</Button><a className="btn quiet" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ADDRESS)}`} target="_blank" rel="noopener">Open a map</a></div></Section>
    {abroad && <Section title="On the way"><ul className="log">{PHRASES.map(([vi, en]) => <li key={vi}><span><b lang="vi">{vi}</b><br />{en}</span></li>)}</ul><p className="hint">Get a SIM card or an eSIM at the airport, so your buddy can reach you. This page also opens without signal.</p><Row to="/guide/words" title="More words of Vietnamese" /></Section>}
    {close && <p className="notice"><strong>Your bus and your flight are close together.</strong> {home!.name} leaves at {timeOf(home!.bus!.departsAt!)}, your flight at {day(trip.leavesAt!)}. The way to the airport takes about two hours. <Link to="/help/bus" className="text-link">Ask the OC for an earlier way</Link></p>}
    {b.travel ? <Plan key={JSON.stringify(b.travel)} trip={trip} unsent={unsent} flight={asksFlight(p)} phone={abroad || guests.length > 0} from={presence(p)[0]} /> : null}
  </Page>;
}

function Plan({ trip, unsent, flight, phone, from }: { trip: Trip; unsent: boolean; flight: boolean; phone: boolean; from: number }) {
  const online = useApp((s) => s.online), start = { arrivesAt: show(trip.arrivesAt), arrivesHow: trip.arrivesHow ?? "", flightIn: trip.flightIn ?? "", leavesAt: show(trip.leavesAt), flightOut: trip.flightOut ?? "", whatsapp: trip.whatsapp ?? "" }, [f, setF] = useState(start), [wrong, setWrong] = useState("");
  const set = (k: keyof typeof start) => (e: { target: { value: string } }) => { setWrong(""); setF((x) => ({ ...x, [k]: e.target.value })); }, changed = JSON.stringify(f) !== JSON.stringify(start);
  const save = () => {
    const arrivesAt = read(f.arrivesAt), leavesAt = read(f.leavesAt), number = f.whatsapp.trim() ? phoneOf(f.whatsapp) : null, off = (v: number | null) => v !== null && !(v >= TRAVEL_FROM && v <= TRAVEL_UNTIL);
    if (off(arrivesAt) || off(leavesAt)) return setWrong("Please check the date. The conference is from 27 to 31 January 2027.");
    if (arrivesAt && leavesAt && leavesAt <= arrivesAt) return setWrong("Your way home starts before you arrive. Please check both times.");
    if (f.whatsapp.trim() && !number) return setWrong("Write your WhatsApp number with the country code, for example +84 912 345 678.");
    const body: Trip = { arrivesAt, arrivesHow: (f.arrivesHow || null) as Way | null, flightIn: f.flightIn.trim().toUpperCase() || null, leavesAt, flightOut: f.flightOut.trim().toUpperCase() || null, whatsapp: number };
    queue({ key: "travel", method: "PUT", path: "/me/travel", body, label: "Your travel times" });
    setF({ ...f, flightIn: body.flightIn ?? "", flightOut: body.flightOut ?? "", whatsapp: number ?? "" });
    toast(online ? "Saved. The OC knows when to expect you." : "Saved here. It goes when there is signal.");
  };
  return <><Section title="When do you arrive?">
      <label className="field"><span>At Tam Chúc</span><input type="datetime-local" value={f.arrivesAt} min={show(TRAVEL_FROM)} max={show(TRAVEL_UNTIL)} onChange={set("arrivesAt")} /></label>
      <p className="hint">Vietnam time. Your package starts {day(from)}.</p>
      <label className="field"><span>How do you come?</span><select value={f.arrivesHow} onChange={set("arrivesHow")}><option value="">Not decided yet</option>{WAYS.map((w) => <option key={w} value={w}>{WAY_NAMES[w]}</option>)}</select></label>
      {flight && <label className="field"><span>Flight or train number, if you have one</span><input value={f.flightIn} maxLength={40} autoComplete="off" autoCapitalize="characters" placeholder="VN 123" onChange={set("flightIn")} /></label>}</Section>
    {flight && <Section title="How do you go home?"><label className="field"><span>Your flight or train leaves at</span><input type="datetime-local" value={f.leavesAt} min={show(TRAVEL_FROM)} max={show(TRAVEL_UNTIL)} onChange={set("leavesAt")} /></label><label className="field"><span>Flight or train number</span><input value={f.flightOut} maxLength={40} autoComplete="off" autoCapitalize="characters" onChange={set("flightOut")} /></label><p className="hint">Only if you have one. We use it to warn you when your bus would be too late.</p></Section>}
    {phone && <Section title="Your WhatsApp"><label className="field"><span>Number with country code</span><input type="tel" autoComplete="tel" value={f.whatsapp} maxLength={30} placeholder="+84 912 345 678" onChange={set("whatsapp")} /></label><p className="hint">Only if you want to share it. The person you are matched with and the OC see it. Leave it empty to take it back.</p></Section>}
    {wrong && <p className="field-error" role="alert">{wrong}</p>}
    <Button disabled={!changed} onClick={save}>Save</Button><p className="saved" role="status">{unsent ? "Not sent yet. It goes as soon as there is signal." : ""}</p></>;
}
