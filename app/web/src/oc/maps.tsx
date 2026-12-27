/* The OC adds a picture of the venue and touches it to mark a place. Names from the agenda link the session to the map. */
import { useRef, useState } from "react";
import { MAPS_MAX, pinOf, PINS_MAX, type Pin, type VenueMap } from "../../../shared/maps.ts";
import { getState, message, refresh, toast } from "../lib/store.ts";
import { open as read, sheet } from "../lib/picture.ts";
import { MapView } from "../screens/map.tsx";
import { Button, Dialog, Section } from "../ui.tsx";
import { Field, Nothing, plural, Screen, State, useAct, useAsk, useLoad } from "./kit.tsx";

export function Maps() {
  const l = useLoad<{ maps: VenueMap[] }>("/oc/maps", 60_000), { act, busy } = useAct(async () => { await l.reload(); void refresh(); }), maps = l.data?.maps ?? [], file = useRef<HTMLInputElement>(null), [target, setTarget] = useState<VenueMap | null>(null);
  const add = async (f?: File) => {
    if (!f) return;
    try {
      const p = await read(f), image = sheet(p); URL.revokeObjectURL(p.url);
      await act("PUT", `/oc/maps/${target?.id ?? crypto.randomUUID()}`, { title: target?.title ?? `Map ${maps.length + 1}`, note: target?.note ?? null, pins: target?.pins ?? [], image }, target ? "The new picture is in place. Check the marks." : "Added. Now touch the picture to mark places.");
    } catch (e) { toast(message(e), true); }
  };
  const choose = (m: VenueMap | null) => { setTarget(m); file.current!.click(); };
  return <Screen title="Maps" end={maps.length < MAPS_MAX ? <button className="btn main small" disabled={!!busy} onClick={() => choose(null)}>Add a map</button> : undefined}><input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />
    <State of={l}><p className="hint">Delegates find the maps under Guide. Phones keep them, so they open without signal. A clear picture with large names works best.</p>{maps.map((m) => <One key={`${m.id}-${m.version}`} m={m} act={act} change={() => choose(m)} all={maps} />)}{l.data && !maps.length && <Nothing title="No map yet">Add a picture of the site, a floor plan or a photo of the board at the entrance.</Nothing>}</State></Screen>;
}
function One({ m, all, act, change }: { m: VenueMap; all: VenueMap[]; act: ReturnType<typeof useAct>["act"]; change: () => void }) {
  const [on, setOn] = useState<string | null>(null), [spot, setSpot] = useState<{ x: number; y: number } | null>(null), [label, setLabel] = useState(""), [edit, setEdit] = useState(false), [title, setTitle] = useState(m.title), [note, setNote] = useState(m.note ?? ""), { ask, asking } = useAsk();
  const save = (pins: Pin[], done: string, more = {}) => act("PUT", `/oc/maps/${m.id}`, { title: m.title, note: m.note, pins, ...more }, done);
  const open = [...new Set((getState().boot?.items ?? []).map((i) => i.place))].filter((p) => !pinOf(all, p)).slice(0, 8), same = m.pins.some((p) => p.label.toLowerCase() === label.trim().toLowerCase());
  return <Section title={m.title} end={<button className="text-link" onClick={() => { setTitle(m.title); setNote(m.note ?? ""); setEdit(true); }}>Edit</button>}>
    <MapView map={m} on={on} onPick={(p) => setOn(p.label === on ? null : p.label)} onSpot={(x, y) => { if (m.pins.length < PINS_MAX) { setLabel(""); setSpot({ x, y }); } else toast(`A map has not more than ${PINS_MAX} places.`, true); }} />
    <p className="hint">{plural(m.pins.length, "place")} marked. Touch the picture to add one.</p>
    {m.pins.map((p) => <div className="row" key={p.label}><button className="row-main" onClick={() => setOn(p.label)}><span className="row-title">{p.label}</span></button><button className="text-link danger" onClick={() => void save(m.pins.filter((x) => x !== p), "Place removed")}>Remove</button></div>)}
    <Dialog open={!!spot} title="What is here?" onClose={() => setSpot(null)}><Field label="Name of the place" value={label} onChange={setLabel} max={60} hint="Use the name from the agenda, then each session there shows a link to the map. Also mark exits, first aid and toilets." />{open.length > 0 && <div className="cats">{open.map((p) => <button key={p} aria-pressed={label === p} onClick={() => setLabel(p.slice(0, 60))}>{p}</button>)}</div>}{same && <p className="warn">This name is already on the map.</p>}<Button disabled={!label.trim() || same} onClick={async () => { if (await save([...m.pins, { label: label.trim(), ...spot! }], "Place marked")) setSpot(null); }}>Mark it</Button></Dialog>
    <Dialog open={edit} title="Edit the map" onClose={() => setEdit(false)}><Field label="Name" value={title} onChange={setTitle} max={60} /><Field label="Note for delegates" value={note} onChange={setNote} rows={2} max={300} /><Button disabled={!title.trim()} onClick={async () => { if (await save(m.pins, "Saved", { title: title.trim(), note: note.trim() || null })) setEdit(false); }}>Save</Button><Button kind="quiet" onClick={() => { setEdit(false); change(); }}>Use another picture</Button><Button kind="danger" onClick={() => { setEdit(false); ask({ title: `Remove ${m.title}?`, text: "The picture and its places disappear for everybody.", yes: "Remove", danger: true, run: () => act("DELETE", `/oc/maps/${m.id}`, {}, "Removed") }); }}>Remove the map</Button></Dialog>{asking}</Section>;
}
