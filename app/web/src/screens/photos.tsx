/* Moments: one woven strip of photos that everybody at ILEAD adds to and sees. */
import { useEffect, useRef, useState } from "react";
import { at, dateLabel, DAYS, dayOf, timeOf } from "../../../shared/conference.ts";
import { REACTIONS, type Photo, type Reaction } from "../../../shared/photos.ts";
import { again, dataUrl, discard, load, loadMine, loadMore, pictureOf, removePhoto, setReaction, usePhotos, type Unsent } from "../lib/photos.ts";
import { handOver } from "../lib/picture.ts";
import { keepsake } from "../lib/keepsake.ts";
import { send } from "../lib/api.ts";
import { flag, refresh, toast, useApp } from "../lib/store.ts";
import { go } from "../lib/router.ts";
import { useNow } from "../lib/time.ts";
import { Button, Choice, Dialog, Empty, Icon, Link, Page, Section } from "../ui.tsx";

type View = "all" | "mine" | "albums";
const PATH: Record<View, string> = { all: "/photos", mine: "/photos/mine", albums: "/photos/albums" };
const LABEL: Record<Reaction, string> = { heart: "Heart", smile: "Smile", star: "Star" };
const dayName = (day: string) => { const i = DAYS.findIndex((d) => d.date === day); return { when: `${i < 0 ? "" : `Day ${i + 1}, `}${dateLabel(at(day, "12:00"))}`, theme: DAYS[i]?.theme }; };
/* "14:20" today, "Wed 27 Jan, 14:20" on other days. */
const clock = (ms: number, t: number) => (dayOf(ms) === dayOf(t) ? timeOf(ms) : `${dateLabel(ms)}, ${timeOf(ms)}`);

export function Photos({ view: v }: { view?: string }) {
  const view: View = v === "mine" || v === "albums" ? v : "all", on = flag("photos");
  return (
    <Page title="Moments" parent="/" className="moments">
      {on && <Choice label="Which photos" value={view} options={[["all", "Everyone"], ["mine", "Mine"], ["albums", "Albums"]]} onChange={(x) => go(PATH[x], true)} />}
      {view === "all" ? <Everyone /> : view === "mine" ? <Own /> : <Albums />}
      {on && view !== "albums" && <Link to="/photos/new" className="shutter-link"><Icon n="camera" size={30} /><span className="sr">Take a photo</span></Link>}
    </Page>
  );
}

function Everyone() {
  const { all, unsent, more, error, loading } = usePhotos(), s = useApp(), latest = s.boot!.photos?.latest, t = useNow(60_000), end = useRef<HTMLDivElement>(null), [asking, setAsking] = useState<Photo | null>(null), [first, setFirst] = useState(true);
  useEffect(() => { void load().then(async () => { setFirst(false); await send("POST", "/photos/seen").then(refresh).catch(() => undefined); }); }, []);
  /* Somebody posted while this is open: at the top the strip grows by itself, further down a button offers it. */
  const waiting = !!latest && !first && !loading && latest.at > (all[0]?.at ?? 0);
  useEffect(() => { if (waiting && scrollY < 160) void load(); }, [waiting]);
  useEffect(() => {
    const el = end.current;
    if (!el || !more) return;
    const o = new IntersectionObserver((e) => { if (e[0].isIntersecting) void loadMore(); }, { rootMargin: "900px" });
    o.observe(el);
    return () => o.disconnect();
  }, [more, all.length]);
  let day = "";
  return <>
    {waiting && <button className="fresh" onClick={() => { scrollTo({ top: 0 }); void load(); }}><Icon n="up" size={18} />New moments</button>}
    {unsent.map((u) => <Pending key={u.id} u={u} />)}
    {all.map((p, i) => { const d = dayOf(p.at), head = d !== day; day = d; const n = dayName(d); return <div key={p.id}>{head && <div className="moment-day"><i className="knot" /><p>{n.when}</p>{n.theme && <strong>{n.theme}</strong>}</div>}<Moment p={p} t={t} eager={i < 2} onDelete={() => setAsking(p)} /></div>; })}
    {!all.length && !unsent.length && (first && !error ? <p className="hint">Opening</p> : error ? <Empty title="The photos need signal">{error}</Empty>
      : <div className="first-moment"><img src="/art/lantern.webp" alt="" /><p className="empty-title">The first moment is yours</p><p>Take a photo and everybody at ILEAD sees it here.</p></div>)}
    <div ref={end} />{loading && all.length > 0 && !first && <p className="hint">Looking for more</p>}
    {error && all.length > 0 && !loading && <p className="hint">{error} <button className="text-link" onClick={() => void (more ? loadMore() : load())}>Try again</button></p>}
    {!more && !error && !loading && all.length > 3 && <p className="moment-end">This is where the thread began.</p>}
    <Delete photo={asking} close={() => setAsking(null)} />
  </>;
}
function Moment({ p, t, eager, onDelete }: { p: Photo; t: number; eager: boolean; onDelete: () => void }) {
  const { boot } = useApp(), may = p.mine || boot!.person.duties.some((d) => d === "care" || d === "messages" || d === "admin"), tapped = useRef(0), [burst, setBurst] = useState(0), [lost, setLost] = useState(false);
  /* Two quick taps give a heart, like people expect from photos on a phone. */
  const tap = (e: React.PointerEvent) => { if (e.pointerType === "mouse" && e.button) return; const n = e.timeStamp; if (n - tapped.current < 320) { tapped.current = 0; setBurst((x) => x + 1); if (p.myReaction !== "heart") setReaction(p, "heart"); } else tapped.current = n; };
  return (
    <article className="moment">
      <div className="woven" onPointerUp={tap}>{lost ? <p>This photo opens when there is signal.</p> : <img src={pictureOf(p.id)} alt={p.caption || `Photo by ${p.person.name}`} width={960} height={960} loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setLost(true)} draggable={false} />}{burst > 0 && <i key={burst} className="burst"><Icon n="heart" size={120} /></i>}</div>
      {p.caption && <p className="moment-says">{p.caption}</p>}
      <div className="moment-foot"><p className="moment-who"><b>{p.mine ? "You" : p.person.name}</b> {p.person.committee}, {clock(p.takenAt, t)}</p>{may && <button className="icon-btn" aria-label="Delete this photo" onClick={onDelete}><Icon n="trash" size={22} /></button>}</div>
      <div className="moment-acts"><Reactions p={p} /></div>
    </article>
  );
}
const Reactions = ({ p }: { p: Photo }) => <div className="reacts">{REACTIONS.map((k) => { const n = p.counts[k] ?? 0, on = p.myReaction === k; return <button key={k} className={k} aria-pressed={on} aria-label={`${LABEL[k]}${n ? `, ${n}` : ""}`} onClick={() => setReaction(p, on ? null : k)}><Icon n={k} size={26} />{n > 0 && <span>{n}</span>}</button>; })}</div>;

function Pending({ u }: { u: Unsent }) {
  const { online } = useApp();
  return (
    <article className="moment is-waiting">
      <div className="woven"><img src={dataUrl(u.image)} alt={u.caption || "Your photo"} width={960} height={960} /></div>
      {u.caption && <p className="moment-says">{u.caption}</p>}
      <p className="moment-who" role="status"><b>{u.error ? "Not shared" : online ? "Sending" : "Waits for signal"}</b> {u.error ?? (online ? "It appears for everybody in a moment." : "It goes by itself, also if you close the app and come back.")}</p>
      <div className="moment-acts">{u.error && <button className="text-link" onClick={() => void again(u.id)}>Try again</button>}<button className="text-link danger" onClick={() => void discard(u.id)}>{u.error ? "Delete" : "Do not share"}</button></div>
    </article>
  );
}
function Delete({ photo, close, after }: { photo: Photo | null; close: () => void; after?: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Dialog open={!!photo} title="Delete this photo?" onClose={close}><p className="lead">{photo?.mine ? "It disappears for everybody and cannot come back." : `It is by ${photo?.person.name}. It disappears for everybody and cannot come back.`}</p>
    <Button kind="danger" busy={busy} onClick={async () => { setBusy(true); if (await removePhoto(photo!.id)) { close(); after?.(); } setBusy(false); }}>Delete</Button><Button kind="quiet" onClick={close}>Keep it</Button></Dialog>;
}

function Own() {
  const { mine, unsent, error } = usePhotos(), { boot } = useApp(), [one, setOne] = useState<string | null>(null), [gone, setGone] = useState<Photo | null>(null), [sheet, setSheet] = useState<{ day: string; blob: Blob; url: string } | null>(null), [busy, setBusy] = useState("");
  useEffect(() => { void loadMine(); }, []);
  useEffect(() => () => { if (sheet) URL.revokeObjectURL(sheet.url); }, [sheet]);
  const days = [...new Set((mine ?? []).map((p) => p.day))].sort().reverse(), open = mine?.find((p) => p.id === one) ?? null;
  const make = async (day: string) => {
    setBusy(day);
    try { const blob = await keepsake(day, mine!.filter((p) => p.day === day), boot!.person.name); setSheet({ day, blob, url: URL.createObjectURL(blob) }); }
    catch { toast("The picture needs signal once. Try again in a moment.", true); }
    setBusy("");
  };
  return <>
    {unsent.map((u) => <Pending key={u.id} u={u} />)}
    {days.map((d) => { const n = dayName(d), list = mine!.filter((p) => p.day === d); return <Section key={d} title={n.when} end={<button className="text-link" disabled={busy === d} onClick={() => void make(d)}>{busy === d ? "Making it" : "Keep this day"}</button>}>
      <ul className="own">{list.map((p) => { const sum = REACTIONS.reduce((a, k) => a + (p.counts[k] ?? 0), 0); return <li key={p.id}><button aria-label={`${p.caption || "Photo"}, ${timeOf(p.takenAt)}${sum ? `, ${sum} ${sum === 1 ? "reaction" : "reactions"}` : ""}`} onClick={() => setOne(p.id)}><img src={pictureOf(p.id, "thumb")} alt="" loading="lazy" />{sum > 0 && <span><Icon n="heart" size={16} />{sum}</span>}</button></li>; })}</ul></Section>; })}
    {!mine && <p className="hint">{error || "Opening"}</p>}
    {mine && !mine.length && !unsent.length && <Empty title="No photos of yours yet">What you share stays together here, day by day.</Empty>}
    <Dialog open={!!open && !gone} title={open ? dayName(open.day).when : ""} onClose={() => setOne(null)}>{open && <article className="moment in-sheet"><div className="woven"><img src={pictureOf(open.id)} alt={open.caption || "Your photo"} width={960} height={960} /></div>
      {open.caption && <p className="moment-says">{open.caption}</p>}<p className="moment-who">{timeOf(open.takenAt)}. {tally(open)}</p>
      <Button kind="quiet" onClick={() => setGone(open)}>Delete this photo</Button></article>}</Dialog>
    <Delete photo={gone} close={() => setGone(null)} after={() => setOne(null)} />
    <Dialog open={!!sheet} title="Your day" onClose={() => setSheet(null)}>{sheet && <><img className="keepsake" src={sheet.url} alt="Your photos of the day on one sheet" /><Button onClick={() => void handOver(sheet.blob, `ilead-2027-${sheet.day}.jpg`).catch(() => toast("The picture could not be saved. Try again.", true))}>Save or send</Button></>}</Dialog>
  </>;
}
const tally = (p: Photo) => { const said = REACTIONS.filter((k) => p.counts[k]).map((k) => `${p.counts[k]} ${k}${p.counts[k] === 1 ? "" : "s"}`); return said.length ? said.join(", ") : "No reactions yet"; };

function Albums() {
  const { boot } = useApp(), links = new Map((boot!.albums ?? []).map((a) => [a.day, a.url]));
  return <><p className="lead">The photo team shares its pictures of each day here. The album opens outside this app.</p>
    {DAYS.map((d, i) => { const url = links.get(d.date), inner = <><i className={`album-knot ${url ? "on" : ""}`} aria-hidden="true">{i + 1}</i><span className="row-main"><span className="row-title">{d.theme}</span><span className="row-sub">{dateLabel(at(d.date, "12:00"))}{!url && ". Not shared yet"}</span></span></>;
      return url ? <a key={d.date} className="row" href={url} target="_blank" rel="noopener noreferrer">{inner}<Icon n="next" size={18} /></a> : <div key={d.date} className="row away">{inner}</div>; })}</>;
}
