/* The venue on the phone. Touch a place in the list and the map shows it. */
import { useEffect, useRef, useState } from "react";
import { pinOf, type Pin, type VenueMap } from "../../../shared/maps.ts";
import { useApp } from "../lib/store.ts";
import { useMap } from "../lib/maps.ts";
import { Button, Choice, Empty, Page, Section } from "../ui.tsx";

export function MapView({ map, on, onPick, onSpot }: { map: VenueMap; on: string | null; onPick: (p: Pin) => void; onSpot?: (x: number, y: number) => void }) {
  const src = useMap(map), box = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), pin = map.pins.find((p) => p.label === on);
  /* The chosen place comes to the middle, also after zooming. */
  useEffect(() => { const b = box.current; if (b && pin) b.scrollTo({ left: pin.x / 1000 * b.scrollWidth - b.clientWidth / 2, top: pin.y / 1000 * b.scrollHeight - b.clientHeight / 2 }); }, [near, on, src]);
  if (src === null) return <Empty title="This map is not on your phone yet">It loads by itself when there is signal.</Empty>;
  return <><div className="map" ref={box} tabIndex={0} aria-label={map.title}><div className={near ? "near" : ""} onClick={(e) => { if (!onSpot) return; const r = e.currentTarget.getBoundingClientRect(); onSpot(Math.round((e.clientX - r.left) / r.width * 1000), Math.round((e.clientY - r.top) / r.height * 1000)); }}>
    {src && <img src={src} alt={map.note ?? map.title} />}{src && map.pins.map((p) => <button key={p.label} className={p.label === on ? "on" : ""} style={{ left: `${p.x / 10}%`, top: `${p.y / 10}%` }} aria-label={p.label} onClick={(e) => { e.stopPropagation(); onPick(p); }}><i />{p.label === on && <span>{p.label}</span>}</button>)}</div></div>
    <Button kind="quiet" onClick={() => setNear(!near)}>{near ? "Show the whole map" : "Look closer"}</Button></>;
}

export function VenueMaps({ place }: { place?: string }) {
  const maps = useApp((s) => s.boot!.maps) ?? [], start = pinOf(maps, place), [id, setId] = useState(start?.map.id ?? maps[0]?.id), [on, setOn] = useState<string | null>(start?.pin.label ?? null), map = maps.find((m) => m.id === id) ?? maps[0];
  if (!map) return <Page title="Map" parent="/guide"><Empty title="The map comes before you travel">The OC adds it here. After that it also opens without signal.</Empty></Page>;
  return <Page title="Map" parent={place ? "/agenda" : "/guide"}>
    {maps.length > 1 && <Choice label="Which map" value={map.id} options={maps.map((m): [string, string] => [m.id, m.title])} onChange={(v) => { setId(v); setOn(null); }} />}
    {map.note && <p className="lead">{map.note}</p>}
    <MapView key={map.id} map={map} on={on} onPick={(p) => setOn(p.label === on ? null : p.label)} />
    {map.pins.length > 0 && <Section title="Places">{map.pins.map((p) => <button key={p.label} className="row" aria-pressed={p.label === on} onClick={() => { setOn(p.label); scrollTo({ top: 0, behavior: "smooth" }); }}><span className="row-main"><span className="row-title">{p.label}</span></span>{p.label === on && <span className="row-end">Shown</span>}</button>)}</Section>}
  </Page>;
}
