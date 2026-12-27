/* International guests with their buddies, and the travel of one person as the desk sees it. */
import { useState } from "react";
import type { PersonDetail } from "../../../shared/oc.ts";
import type { OcPerson } from "../../../shared/types.ts";
import { WAY_NAMES, WAYS, whatsappLink, type Guest } from "../../../shared/travel.ts";
import { Button, Dialog, Link, Section } from "../ui.tsx";
import { Count, Entry, Field, fromInput, matches, Nothing, plural, Say, Screen, Search, State, toInput, useAct, useLoad, when } from "./kit.tsx";

export function Guests() {
  const l = useLoad<{ guests: Guest[] }>("/oc/guests", 30_000), all = l.data?.guests ?? [], alone = all.filter((g) => !g.buddy).length;
  return <Screen title="International guests"><State of={l}><div className="counts"><Count n={all.length - alone} of={all.length} label="Have a buddy" /><Count n={all.filter((g) => g.travel.arrivesAt).length} of={all.length} label="Told us when they arrive" /></div>
    {[...all].sort((a, b) => +!!a.arrivedAt - +!!b.arrivedAt).map((g) => <Entry key={g.id} to={`/oc/people/${g.id}`} title={g.name} tone={g.arrivedAt ? "good" : g.buddy ? "" : "bad"} sub={<>{g.country ?? g.committee}. {g.arrivedAt ? `Arrived ${when(g.arrivedAt)}` : g.travel.arrivesAt ? `Expected ${when(g.travel.arrivesAt)}${g.travel.flightIn ? `, ${g.travel.flightIn}` : ""}` : "No arrival time yet"}{g.buddy && <><br />{g.buddy.name}{g.backup ? `, backup ${g.backup.name}` : ", no backup"}</>}</>} end={g.buddy ? undefined : <Say tone="bad">No buddy</Say>} />)}
    {l.data && !all.length && <Nothing title="No international guests yet" />}</State></Screen>;
}

type Act = ReturnType<typeof useAct>;
export function TravelOf({ d, act, busy, people }: { d: PersonDetail; act: Act["act"]; busy: Act["busy"]; people: OcPerson[] }) {
  const t = d.travel, [edit, setEdit] = useState(false), [pick, setPick] = useState(false), start = () => ({ arrivesAt: toInput(t?.arrivesAt ?? null), arrivesHow: t?.arrivesHow ?? "", flightIn: t?.flightIn ?? "", leavesAt: toInput(t?.leavesAt ?? null), flightOut: t?.flightOut ?? "" }), [f, setF] = useState(start), set = (k: string) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  if (!t) return null;
  const none = !t.arrivesAt && !t.leavesAt && !t.flightIn && !t.flightOut && !t.arrivesHow, others = d.buddies ?? [];
  return <><Section title="Travel" end={<button className="text-link" onClick={() => { setF(start()); setEdit(true); }}>Edit</button>}>{none ? <p className="hint">Nothing told yet.</p> : <ul className="log">{(t.arrivesAt || t.arrivesHow || t.flightIn) && <li><time>Comes</time><span>{[t.arrivesAt && when(t.arrivesAt), t.arrivesHow && WAY_NAMES[t.arrivesHow], t.flightIn].filter(Boolean).join(", ")}</span></li>}{(t.leavesAt || t.flightOut) && <li><time>Home</time><span>{[t.leavesAt && when(t.leavesAt), t.flightOut].filter(Boolean).join(", ")}</span></li>}</ul>}{t.whatsapp && <a className="text-link" href={whatsappLink(t.whatsapp)} target="_blank" rel="noopener">WhatsApp {t.whatsapp}</a>}</Section>
    {(d.kind === "idg" || others.length > 0) && <Section title={d.kind === "idg" ? "Buddy" : "Looks after"} end={d.kind === "idg" && <button className="text-link" onClick={() => setPick(true)}>Choose</button>}>{others.map((b) => <Link key={b.id + b.role} to={`/oc/people/${b.id}`} className="row"><span className="row-main"><span className="row-title">{b.name}</span><span className="row-sub">{b.role === "backup" ? "Backup. " : ""}{b.committee}</span></span>{b.role !== "guest" && !b.whatsapp && <span className="row-end">No number</span>}</Link>)}{!others.length && <p className="hint">Nobody yet. This guest has nobody to call.</p>}</Section>}
    <Dialog open={edit} title="Travel" onClose={() => setEdit(false)}><Field label="Arrives at Tam Chúc" type="datetime-local" value={f.arrivesAt} onChange={set("arrivesAt")} /><div className="two"><Field label="How" value={f.arrivesHow} onChange={set("arrivesHow")} list={[["", "Not known"], ...WAYS.map((w): [string, string] => [w, WAY_NAMES[w]])]} /><Field label="Flight or train" value={f.flightIn} onChange={set("flightIn")} max={40} /></div><Field label="Flight or train home leaves at" type="datetime-local" value={f.leavesAt} onChange={set("leavesAt")} /><Field label="Flight or train home" value={f.flightOut} onChange={set("flightOut")} max={40} />
      <Button busy={!!busy} onClick={async () => { if (await act("PUT", `/oc/people/${d.id}/travel`, { arrivesAt: f.arrivesAt ? fromInput(f.arrivesAt) : null, arrivesHow: f.arrivesHow || null, flightIn: f.flightIn.trim() || null, leavesAt: f.leavesAt ? fromInput(f.leavesAt) : null, flightOut: f.flightOut.trim() || null }, "Saved")) setEdit(false); }}>Save</Button></Dialog>
    {pick && <Pick d={d} people={people} busy={!!busy} close={() => setPick(false)} save={(body) => act("PUT", `/oc/people/${d.id}/buddy`, body, "Saved. They see it in the app now.")} />}</>;
}

/* First tap is the buddy, second the backup. */
function Pick({ d, people, busy, close, save }: { d: PersonDetail; people: OcPerson[]; busy: boolean; close: () => void; save: (b: { buddyId: string | null; backupId: string | null }) => Promise<unknown> }) {
  const [q, setQ] = useState(""), was = (r: string) => d.buddies?.find((b) => b.role === r)?.id ?? null, [ids, setIds] = useState<[string | null, string | null]>([was("buddy"), was("backup")]), name = (id: string) => people.find((p) => p.id === id)?.name ?? d.buddies?.find((b) => b.id === id)?.name ?? "";
  const hit = q.trim() ? people.filter((p) => p.id !== d.id && p.kind !== "night" && !ids.includes(p.id) && matches(q, p.name, p.committee)) : [], full = !!ids[0] && !!ids[1];
  return <Dialog open title={`Buddy of ${d.name}`} onClose={close}>{(["Buddy", "Backup"] as const).map((l, i) => <div className="row" key={l}><span className="row-main"><span className="row-title">{ids[i] ? name(ids[i]!) : "Nobody"}</span><span className="row-sub">{l}</span></span>{ids[i] && <button className="text-link" onClick={() => setIds(i ? [ids[0], null] : [ids[1], null])}>Remove</button>}</div>)}
    {!full && <><Search value={q} onChange={setQ} label="Name or committee" />{hit.slice(0, 6).map((p) => <button className="row" key={p.id} onClick={() => { setIds(ids[0] ? [ids[0], p.id] : [p.id, ids[1]]); setQ(""); }}><span className="row-main"><span className="row-title">{p.name}</span><span className="row-sub">{p.committee}</span></span></button>)}{hit.length > 6 && <p className="hint">{plural(hit.length - 6, "more person", "more people")}. Type more of the name.</p>}{q.trim() && !hit.length && <p className="hint">Nobody found.</p>}</>}
    <Button busy={busy} onClick={async () => { if (await save({ buddyId: ids[0], backupId: ids[1] })) close(); }}>Save</Button></Dialog>;
}
