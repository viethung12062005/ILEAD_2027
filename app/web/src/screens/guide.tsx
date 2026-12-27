import { useEffect, useRef, useState } from "react";
import { dateLabel, dayOf, timeOf } from "../../../shared/conference.ts";
import type { Bootstrap, HelpRequest } from "../../../shared/types.ts";
import { URGENT } from "../../../shared/oc.ts";
import { useNow } from "../lib/time.ts";
import { demoOn, send, setDemo } from "../lib/api.ts";
import { useHold } from "../lib/release.ts";
import { newsOf, plain } from "../lib/places.ts";
import { kindName } from "./mine.tsx";
import { flag, message, queue, refresh, signOut, toast, useApp, waiting } from "../lib/store.ts";
import { open, whole } from "../lib/picture.ts";
import { dataUrl, usePhotos } from "../lib/photos.ts";
import { applyTheme, themeChoice, type Theme } from "../theme.ts";
import { Button, Choice, Dialog, Empty, Icon, Page, Row, Section } from "../ui.tsx";

const TOPICS: { id: string; title: string; sub: string; body: (string | string[])[] }[] = [
  { id: "packing", title: "What to pack", sub: "Warm layers, shoes, papers", body: ["Tam Chúc lies between a lake and limestone hills. In late January the evenings are cold and the air is damp.", ["Your ID card or passport", "A warm jacket and one more layer for the evening", "Shoes you can walk in all day", "A small umbrella or rain jacket", "Your own medicine", "Phone charger and power bank", "A water bottle", "Your best pyjamas for the Sleepover Party", "Something from home to share"]] },
  { id: "place", title: "The venue", sub: "Khách Xá Tam Chúc", body: ["The conference stays at Khách Xá Tam Chúc in Ba Sao, Kim Bang, Ha Nam.", "Part of the area is a pagoda. Please keep your voice low there, cover shoulders and knees, and take off your shoes where others do.", "Coming by taxi? The address to show is under Mine, Getting there and home.", "The map also opens without signal, once this phone has loaded it."] },
  { id: "phone", title: "Get your phone ready", sub: "Home screen and news", body: [] },
  { id: "food", title: "Food", sub: "Meals, breakfast and allergies", body: ["Lunch and dinner are served in the dining hall. Breakfast is different: you choose it the day before, from 08:00 to 12:00.", "Show your pass when you collect breakfast.", "If you have an allergy, tell the OC desk in person as well as in the app."] },
  { id: "manners", title: "Being together", sub: "Respect, photos and quiet hours", body: ["Be on time. When you arrive after the door has closed, wait for the OC to let you in at a good moment.", "Ask before you take a photo of a person. At the schools, take no photos of children unless the school has agreed.", "After the last gathering, keep the corridors quiet. Others may sleep.", "If anything makes you feel unsafe, talk to any OC member. You do not need to explain it in the app."] },
  { id: "privacy", title: "Your data", sub: "What the app keeps, and until when", body: ["The app uses your name, committee, package, room, bus and food needs from your registration. The OC needs them to run the five days.", ["Your pass is read at doors, buses and breakfast. The OC sees where and when.", "A friend who scans your hello code sees your name and committee, nothing else.", "My Weave notes are yours. The OC does not read them.", "Daily feedback is shown to the OC without your name.", "Votes are counted. No screen shows who chose what.", "Travel times and flights you type are seen by the OC. A WhatsApp number is seen by the OC and by your buddy or guest, and you can remove it any time."], "The app closes when 14 February 2027 begins. After that the OC removes your personal data from it.", "Something is wrong, or you want your data removed? Write to the OC under Guide."] },
  { id: "words", title: "A few words of Vietnamese", sub: "For our international friends", body: [["Xin chào: hello", "Cảm ơn: thank you", "Xin lỗi: sorry, excuse me", "Ngon quá: so tasty", "Bao nhiêu tiền?: how much is it?", "Nước: water", "Nhà vệ sinh ở đâu?: where is the toilet?", "Hẹn gặp lại: see you again"], "People are happy when you try, even when it comes out wrong."] }
];
/* Looks through the guide, the person's own plan and places. All of it is on the phone, so it also works without signal. */
const SAME: [RegExp, string][] = [[/\b(wifi|wi-fi|internet|network|4g)\b/, "phone"], [/\b(eat|eating|meal|hungry|vegetarian|vegan|allergy|lunch|dinner)\b/, "food"], [/\b(sleep|bed|key|roommate|roommates|hotel)\b/, "room"], [/\b(coach|transport|transfer|leave|departure|go home)\b/, "bus"], [/\b(clothes|wear|dress|weather|cold|rain|bring|luggage)\b/, "pack"], [/\b(toilet|map|address|location|where)\b/, "venue"], [/\b(tribe|group|team)\b/, "caravan"], [/\b(notification|notifications|install|home screen)\b/, "phone"], [/\b(shirt|merch|shop|buy)\b/, "merchandise"], [/\b(doctor|medicine|sick|ill|hurt|hospital)\b/, "health"]];
const LITTLE = new Set("a an the is are am i my me do does can to of in on at for and or what when how who which there it you we with be have has will".split(" "));
interface Found { to: string; title: string; sub: string; n: number }
function find(q: string, b: Bootstrap, t: number): Found[] {
  const asked = plain(q).replace(/[^a-z0-9 -]/g, " "), words = [...new Set([...asked.split(/\s+/).filter((w) => w.length > 1 && !LITTLE.has(w)), ...SAME.filter(([r]) => r.test(asked)).map(([, w]) => w)])];
  const rank = (title: string, rest: string) => { const [a, z] = [plain(title), plain(rest)]; return words.reduce((n, w) => n + (a.includes(w) ? 3 : z.includes(w) ? 1 : 0), 0); };
  const all: Found[] = [
    ...TOPICS.map((x) => ({ to: `/guide/${x.id}`, title: x.title, sub: x.sub, n: rank(`${x.title} ${x.sub}`, x.body.flat().join(" ")) })),
    ...b.items.filter((x) => x.mine && x.endsAt > t).map((x) => ({ to: `/session/${x.id}`, title: x.title, sub: `${dateLabel(x.startsAt)}, ${timeOf(x.startsAt)}, ${x.place}`, n: rank(x.title, `${x.place} ${x.kind} ${x.about ?? ""} ${x.bring ?? ""} ${x.wear ?? ""}`) })),
    ...b.groups.map((g) => ({ to: `/group/${g.id}`, title: g.name, sub: `${kindName(g.kind)}${newsOf(g, t) ? `. ${newsOf(g, t)}` : ""}`, n: rank(`${g.name} ${kindName(g.kind)}`, Object.values(g.meta).join(" ")) })),
    ...b.breakfast.slice(0, 1).map(() => ({ to: `/breakfast/${(b.breakfast.find((d) => d.state === "open") ?? b.breakfast.find((d) => d.day >= dayOf(t)) ?? b.breakfast[0]).day}`, title: "Breakfast", sub: "Choose or see your breakfast", n: rank("breakfast food", "") })),
    { to: "/pass", title: "My pass", sub: "The code for doors, buses and breakfast", n: rank("pass qr code ticket", "") }, { to: "/check-out", title: "Check-out", sub: "Steps for your last day", n: rank("check-out checkout", "leave bus luggage") }, { to: "/travel", title: "Getting there and home", sub: "Address, arrival time and flights", n: rank("travel address flight airport taxi venue", "bus arrive arrival train buddy whatsapp") },
    ...(flag("merch") ? [{ to: "/merch", title: "Merchandise", sub: "Your orders and what the desk sells", n: rank("merchandise", "") }] : []),
    ...(b.maps ?? []).flatMap((m) => m.pins.map((p) => ({ to: `/map/${encodeURIComponent(p.label)}`, title: p.label, sub: `On the map, ${m.title}`, n: rank(p.label, "map where place") }))),
    { to: "/help/health", title: "I need health help", sub: "Call the OC, or write", n: rank("health", "") }
  ];
  return all.filter((x) => x.n > 0).sort((x, y) => y.n - x.n).slice(0, 6);
}
export function Guide() {
  const photos = usePhotos().unsent.length;
  const t = useNow(), s = useApp(), b = s.boot!, [theme, setTheme] = useState<Theme>(themeChoice()), [leaving, setLeaving] = useState(false), [busy, setBusy] = useState(false);
  const open = b.requests.filter((r) => r.state !== "answered").length;
  const [q, setQ] = useState(""), found = q.trim().length > 1 ? find(q, b, t) : null;
  return (
    <Page title="Guide">
      <label className="find guide-find"><Icon n="search" size={20} /><input type="search" value={q} placeholder="Find a place, a time or an answer" aria-label="Find a place, a time or an answer" autoComplete="off" onChange={(e) => setQ(e.target.value)} /></label>
      {found && <Section title={found.length ? "Found" : "Nothing found"}>{found.map((x) => <Row key={x.to + x.title} to={x.to} title={x.title} sub={x.sub} />)}<Row to="/help" title="Ask the OC instead" sub="A person answers you here" /></Section>}
      <Section title="Need somebody?">
        {b.contacts.map((c) => <a key={c.role + c.name} href={`tel:${c.phone}`} className="row"><span className="row-main"><span className="row-title">{c.name}</span><span className="row-sub">{c.role}</span></span><Icon n="phone" /></a>)}
        <Row to="/help" title="Write to the OC" sub={open ? `${open} waiting for an answer` : "For anything that is not urgent"} mark={b.requests.some((r) => r.state === "answered")} />
      </Section>
      <Section title="Good to know"><Row to="/map" title="Map" sub="Where everything is at Tam Chúc" />{TOPICS.map((x) => <Row key={x.id} to={`/guide/${x.id}`} title={x.title} sub={x.sub} />)}</Section>
      <Section title="This app">
        <div className="setting"><span>Colors</span><Choice label="Colors" value={theme} options={[["auto", "By time"], ["day", "Day"], ["evening", "Evening"]]} onChange={(v) => { setTheme(v); applyTheme(v); }} /></div>
        <Row title="Sign out" sub="Removes your data from this phone" onClick={() => setLeaving(true)} />
        {import.meta.env.DEV && <DemoClock />}
      </Section>
      <Dialog open={leaving} title="Sign out?" onClose={() => setLeaving(false)}>
        <p>{s.outbox.length ? `${s.outbox.length} of your changes are not sent yet and would be lost. ` : ""}{photos ? `${photos} ${photos === 1 ? "photo is" : "photos are"} not shared yet and would be lost. ` : ""}You need a new code from your e-mail to come back. Your pass will not be on this phone.</p>
        <Button kind="danger" busy={busy} onClick={async () => { setBusy(true); try { await signOut(); history.replaceState({ d: 0 }, "", "/"); } catch (e) { toast(message(e), true); } setBusy(false); }}>Sign out</Button>
        <Button kind="quiet" onClick={() => setLeaving(false)}>Stay</Button>
      </Dialog>
    </Page>
  );
}
function DemoClock() {
  const t = useNow(1000), v = new Date(t + 7 * 3_600_000).toISOString().slice(0, 16);
  return <div className="setting"><label className="field"><span>Test clock (development only)</span><input type="datetime-local" value={v} onChange={(e) => { if (e.target.value) { setDemo(Date.parse(`${e.target.value}:00+07:00`)); void refresh(); } }} /></label>{demoOn() && <button className="text-link" onClick={() => { setDemo(null); void refresh(); }}>Use the real time</button>}</div>;
}
export function Topic({ id }: { id: string }) {
  const x = TOPICS.find((y) => y.id === id);
  if (!x) return <Page title="Guide" parent="/guide"><Empty title="This page does not exist" /></Page>;
  return <Page title={x.title} parent="/guide" className="topic">{id === "phone" && <PhoneReady />}{id === "place" && <Row to="/map" title="Open the map" sub="Halls, dining, exits and first aid" />}{x.body.map((p, i) => typeof p === "string" ? <p key={i}>{p}</p> : <ul key={i}>{p.map((l) => <li key={l}>{l}</li>)}</ul>)}</Page>;
}

let install: (Event & { prompt: () => Promise<void> }) | null = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e as typeof install; });
const bytes = (k: string) => Uint8Array.from(atob(k.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const TOPIC_LABEL: [string, string][] = [["session", "Sessions starting soon"], ["meal", "Meals"], ["bus", "Buses"], ["news", "News from the OC"]];
/* The reminders come 15 minutes before and never at night. This only chooses which kinds reach the phone. */
function Topics() {
  const [off, setOff] = useState<string[] | null>(null);
  useEffect(() => { void send<{ off: string[] }>("GET", "/notify").then((r) => setOff(r.off), () => undefined); }, []);
  if (!off) return null;
  const flip = (t: string) => { const next = off.includes(t) ? off.filter((x) => x !== t) : [...off, t]; setOff(next); void send("PUT", "/notify", { off: next }).catch((e) => { setOff(off); toast(message(e), true); }); };
  return <fieldset className="topics"><legend>Tell me about</legend>{TOPIC_LABEL.map(([t, l]) => <label key={t}><input type="checkbox" checked={!off.includes(t)} onChange={() => flip(t)} />{l}</label>)}<p className="hint">Urgent messages and changes to your plan always reach you.</p></fieldset>;
}
function PhoneReady() {
  const { boot } = useApp(), key = boot!.pushKey, standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true, ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const [state, setState] = useState<"off" | "on" | "blocked" | "none">("none"), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!("PushManager" in window) || !("Notification" in window)) return;
    if (Notification.permission === "denied") { setState("blocked"); return; }
    void navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((x) => setState(x ? "on" : "off"));
  }, []);
  const allow = async () => {
    setBusy(true);
    try {
      if (await Notification.requestPermission() !== "granted") { setState("blocked"); return; }
      const reg = await navigator.serviceWorker.ready, sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key!) })).toJSON();
      await send("PUT", "/push", { endpoint: sub.endpoint, p256dh: sub.keys!.p256dh, auth: sub.keys!.auth }); setState("on");
    } catch (e) { toast(message(e), true); } finally { setBusy(false); }
  };
  return <>
    <h2>1. Keep it on your home screen</h2>
    {standalone ? <p>Done. You opened the app from your home screen.</p> : ios ? <ul><li>Open this page in Safari</li><li>Touch Share at the bottom of the screen</li><li>Choose Add to Home Screen</li></ul> : install ? <Button onClick={() => void install!.prompt()}>Add to home screen</Button> : <ul><li>Open the browser menu</li><li>Choose Add to Home screen or Install app</li></ul>}
    <h2>2. Allow news</h2>
    {state === "on" ? <><p>Done. We write when your plan changes, not more.</p><Topics /></> : state === "blocked" ? <p>News is blocked on this phone. Allow notifications for ILEAD 2027 in your phone settings. The app also shows every message under the bell.</p> : !key || state === "none" ? <p>{ios && !standalone ? "On iPhone this works after step 1. Open the app from your home screen and come back here." : "This phone or browser cannot show news from the app. Every message is also under the bell on Today."}</p> : <><p>We write when a time or a place changes, and before a form closes.</p><Button busy={busy} onClick={allow}>Allow news</Button></>}
    <h2>3. Open it once before you travel</h2><p>After that your pass and agenda work without signal.</p>
  </>;
}

export function Messages() {
  const s = useApp(), list = s.boot!.messages, [fresh] = useState(() => new Set(list.filter((m) => m.unread).map((m) => m.id)));
  useEffect(() => { if (list.some((m) => m.unread)) void send("PUT", "/messages/read").then(refresh, () => undefined); }, [list]);
  return <Page title="Messages" parent="/">{list.length ? <ul className="messages">{list.map((m) => <li key={m.id} className={m.urgent ? "is-urgent" : ""}><p className="hint">{dateLabel(m.at)}, {timeOf(m.at)}{fresh.has(m.id) && <b> New</b>}</p><h2>{m.title}</h2><p>{m.body}</p>{m.ack && (m.seen || waiting(s, `seen:${m.id}`) ? <p className="confirmed"><Icon n="check" size={18} />You confirmed this</p> : <Button onClick={() => queue({ key: `seen:${m.id}`, method: "POST", path: `/me/messages/${m.id}/seen`, body: {}, label: "Your confirmation" })}>I have read this</Button>)}{m.link?.startsWith("/") && <Row to={m.link} title="Open" />}</li>)}</ul> : <Empty title="No messages yet">Changes to your plan arrive here.</Empty>}</Page>;
}

/* The numbers stay on the phone, so this works without signal for data. */
export function CallOc({ n = 2 }: { n?: number }) {
  const { contacts } = useApp().boot!;
  return <div className="calls">{contacts.slice(0, n).map((c) => <a key={c.role + c.name} href={`tel:${c.phone}`} className="btn main"><Icon n="phone" />Call {c.role}</a>)}</div>;
}
const CATS: [string, string][] = [["health", "Health"], ["safety", "I do not feel safe"], ["my details", "My details"], ["room", "Room"], ["bus", "Bus"], ["food", "Food"], ["lost item", "Lost item"], ["app", "This app"], ["other", "Something else"]];
export function Help({ topic }: { topic?: string }) {
  const s = useApp(), b = s.boot!, [cat, setCat] = useState(CATS.find(([c]) => c.replace(" ", "-") === topic)?.[0] ?? ""), [text, setText] = useState(""), [photo, setPhoto] = useState(""), file = useRef<HTMLInputElement>(null);
  useHold(text.trim() !== "" || !!photo, "help");
  const pick = async (f?: File) => { if (f) try { const p = await open(f); setPhoto(whole(p)); URL.revokeObjectURL(p.url); } catch (e) { toast(message(e), true); } };
  const mine = s.outbox.filter((p) => p.path.startsWith("/requests/")), stuck = mine.some((p) => URGENT.includes((p.body as { category: string }).category));
  const submit = () => { const id = crypto.randomUUID(); queue({ key: `help:${id}`, method: "PUT", path: `/requests/${id}`, body: { category: cat, text: text.trim(), ...(cat === "lost item" && photo ? { photo } : {}) }, label: "Your message" }); setText(""); setCat(""); setPhoto(""); toast(s.online ? "On its way to the OC." : "It goes to the OC as soon as there is signal."); };
  return (
    <Page title="Write to the OC" parent="/guide">
      {stuck ? <div className="notice"><strong>Your message has not left this phone.</strong> Please call, or walk to the OC desk.<CallOc /></div> : <p className="lead">If it cannot wait, call. For anything else, write here.</p>}
      <fieldset className="cats"><legend>What is it about?</legend>{CATS.map(([c, l]) => <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)}>{l}</button>)}</fieldset>
      {cat === "health" && <div className="notice"><strong>Feeling unwell now?</strong> Call or walk to the OC desk. No medical details are needed here: just ask somebody to come to you.<CallOc /></div>}
      {cat === "safety" && <div className="notice"><strong>In danger now?</strong> Call first. Only the care team of the OC reads what you write here, and you do not need to explain it.<CallOc /></div>}
      {cat === "food" && <p className="notice"><strong>An allergy?</strong> Write what you cannot eat, and tell the OC desk in person before the next meal.</p>}
      {cat && <><label className="field"><span>{cat === "lost item" ? "What did you lose, and where did you see it last?" : cat === "safety" ? "Where are you, and what do you need?" : "Tell us what you need"}</span><textarea rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label>{cat === "lost item" && <><div className="with-photo">{photo && <img src={dataUrl(photo)} alt="Your photo" />}<button className="text-link" onClick={() => (photo ? setPhoto("") : file.current!.click())}>{!photo && <Icon n="camera" size={22} />}{photo ? "Remove the photo" : "Add a photo of it, seen only by the OC"}</button></div><input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></>}<Button disabled={text.trim().length < 3} onClick={submit}>Send</Button></>}
      {(b.requests.length > 0 || mine.length > 0) && <Section title="Your messages">{mine.map((p) => <div className="said" key={p.id}><p>{(p.body as { text: string }).text}</p><p>Not sent yet</p></div>)}{b.requests.map((r) => <Asked key={r.id} r={r} />)}</Section>}
    </Page>
  );
}
/* One request and its answer. When the answer did not help, the person can say so in one step. */
function Asked({ r }: { r: HelpRequest }) {
  const s = useApp(), [on, setOn] = useState(false), [more, setMore] = useState(""), sent = waiting(s, `reopen:${r.id}`);
  useHold(more.trim() !== "", "reopen");
  return <div className="said"><p>{r.text}</p><p>{r.answer ?? (r.state === "taken" ? "Somebody from the OC is looking after this now." : "The OC has it. The answer appears here.")}</p>
    {r.answer && (sent ? <p className="hint">You asked again. The OC looks at it now.</p> : on ? <><label className="field"><span>What is still open?</span><textarea rows={2} maxLength={600} autoFocus value={more} onChange={(e) => setMore(e.target.value)} /></label><Button disabled={more.trim().length < 3} onClick={() => { queue({ key: `reopen:${r.id}`, method: "POST", path: `/me/help/${r.id}/reopen`, body: { text: more.trim() }, label: "Your message" }); setMore(""); setOn(false); }}>Ask again</Button></> : <button className="text-link" onClick={() => setOn(true)}>This did not solve it</button>)}</div>;
}
