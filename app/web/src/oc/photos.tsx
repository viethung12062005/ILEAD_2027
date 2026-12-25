/* Photos for the OC: the album link of each day, and every shared photo in case somebody asks to take one down. */
import { useEffect, useState } from "react";
import { at, dateLabel, DAYS } from "../../../shared/conference.ts";
import type { DayAlbum, Photo, PhotoPage } from "../../../shared/photos.ts";
import { get } from "../lib/api.ts";
import { pictureOf } from "../lib/photos.ts";
import { message, refresh } from "../lib/store.ts";
import { Button, Dialog, Section } from "../ui.tsx";
import { Field, Nothing, Screen, State, useAct, useAsk, useLoad, when } from "./kit.tsx";

export function PhotoDesk() {
  const albums = useLoad<{ albums: DayAlbum[] }>("/oc/albums"), { act, busy } = useAct(async () => { await albums.reload(); void refresh(); }), { ask, asking } = useAsk(), [day, setDay] = useState<string | null>(null), [url, setUrl] = useState("");
  const [list, setList] = useState<Photo[] | null>(null), [more, setMore] = useState<string | null>(null), [error, setError] = useState(""), links = new Map((albums.data?.albums ?? []).map((a) => [a.day, a.url]));
  const read = async (before?: string) => { try { const p = await get<PhotoPage>(`/photos${before ? `?before=${before}` : ""}`); setList((l) => (before ? [...(l ?? []), ...p.photos] : p.photos)); setMore(p.more); setError(""); } catch (e) { setError(message(e)); } };
  useEffect(() => { void read(); }, []);
  const remove = (p: Photo) => ask({ title: "Delete this photo?", text: `It is by ${p.person.name}, ${p.person.committee}. It disappears for everybody and cannot come back.`, yes: "Delete", danger: true, run: async () => { if (await act("DELETE", `/photos/${p.id}`, {}, "The photo is deleted")) setList((l) => l!.filter((x) => x.id !== p.id)); } });
  return <Screen wide title="Photos">
    <div className="cols"><Section title="Album of each day"><p className="hint">Paste the link of the shared album. Delegates find it under Moments, Albums.</p>
      <State of={albums}>{DAYS.map((d, i) => <div className="row" key={d.date}><i className={`knot-mark ${links.has(d.date) ? "good" : ""}`} /><span className="row-main"><span className="row-title">Day {i + 1}, {dateLabel(at(d.date, "12:00"))}</span><span className="row-sub album-link">{links.get(d.date) ?? "No link yet"}</span></span><button className="text-link" onClick={() => { setUrl(links.get(d.date) ?? ""); setDay(d.date); }}>{links.has(d.date) ? "Change" : "Add link"}</button></div>)}</State></Section>
      <Section title="Shared by everybody"><p className="hint">Photos appear at once. Delete one when a person in it asks you to.</p>
        {error && <p className="warn">{error}</p>}{list && !list.length && <Nothing title="No photos yet" />}
        <ul className="wall-of">{list?.map((p) => <li key={p.id}><button aria-label={`Delete the photo by ${p.person.name}`} onClick={() => remove(p)}><img src={pictureOf(p.id, "thumb")} alt={p.caption} loading="lazy" /></button><b>{p.person.name}</b><small>{when(p.at)}</small></li>)}</ul>
        {more && <Button kind="quiet" onClick={() => void read(more)}>Older photos</Button>}</Section></div>
    <Dialog open={!!day} title={day ? `Album of ${dateLabel(at(day, "12:00"))}` : ""} onClose={() => setDay(null)}><Field label="Link" value={url} onChange={setUrl} type="url" max={500} hint="Set the album so that everybody with the link can look at it." />
      <Button busy={!!busy} disabled={!url.trim()} onClick={async () => { if (await act("PUT", `/oc/albums/${day}`, { url: url.trim() }, "Delegates see the link now")) setDay(null); }}>Save the link</Button>
      {day && links.has(day) && <Button kind="quiet" onClick={async () => { if (await act("PUT", `/oc/albums/${day}`, { url: null }, "The link is removed")) setDay(null); }}>Remove the link</Button>}</Dialog>{asking}</Screen>;
}
