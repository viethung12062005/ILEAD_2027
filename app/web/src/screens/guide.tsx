import { useEffect, useState } from "react";
import { dateLabel, timeOf } from "../../../shared/conference.ts";
import type { HelpRequest } from "../../../shared/types.ts";
import { useNow } from "../lib/time.ts";
import { demoOn, send, setDemo } from "../lib/api.ts";
import { useHold } from "../lib/release.ts";
import { message, queue, refresh, signOut, toast, useApp, waiting } from "../lib/store.ts";
import { usePhotos } from "../lib/photos.ts";
import { applyTheme, themeChoice, type Theme } from "../theme.ts";
import { Button, Choice, Dialog, Empty, Icon, Page, Row, Section } from "../ui.tsx";

const TOPICS: { id: string; title: string; sub: string; body: (string | string[])[] }[] = [
  { id: "packing", title: "What to pack", sub: "Warm layers, shoes, papers", body: ["Tam Chúc lies between a lake and limestone hills. In late January the evenings are cold and the air is damp.", ["Your ID card or passport", "A warm jacket and one more layer for the evening", "Shoes you can walk in all day", "A small umbrella or rain jacket", "Your own medicine", "Phone charger and power bank", "A water bottle", "Your best pyjamas for the Sleepover Party", "Something from home to share"]] },
  { id: "place", title: "The venue", sub: "Khách Xá Tam Chúc", body: ["The conference stays at Khách Xá Tam Chúc in Ba Sao, Kim Bang, Ha Nam.", "Part of the area is a pagoda. Please keep your voice low there, cover shoulders and knees, and take off your shoes where others do.", "The site map is added here before you travel."] },
  { id: "phone", title: "Get your phone ready", sub: "Home screen and news", body: [] },
  { id: "food", title: "Food", sub: "Meals, breakfast and allergies", body: ["Lunch and dinner are served in the dining hall. Breakfast is different: you choose it the day before, from 08:00 to 12:00.", "Show your pass when you collect breakfast.", "If you have an allergy, tell the OC desk in person as well as in the app."] },
  { id: "manners", title: "Being together", sub: "Respect, photos and quiet hours", body: ["Be on time. When you arrive after the door has closed, wait for the OC to let you in at a good moment.", "Ask before you take a photo of a person. At the schools, take no photos of children unless the school has agreed.", "After the last gathering, keep the corridors quiet. Others may sleep.", "If anything makes you feel unsafe, talk to any OC member. You do not need to explain it in the app."] },
  { id: "privacy", title: "Your data", sub: "What the app keeps, and until when", body: ["The app uses your name, committee, package, room, bus and food needs from your registration. The OC needs them to run the five days.", ["Your pass is read at doors, buses and breakfast. The OC sees where and when.", "A friend who scans your hello code sees your name and committee, nothing else.", "My Weave notes are yours. The OC does not read them.", "Daily feedback is shown to the OC without your name.", "Votes are counted. No screen shows who chose what."], "The app closes when 14 February 2027 begins. After that the OC removes your personal data from it.", "Something is wrong, or you want your data removed? Write to the OC under Guide."] },
  { id: "words", title: "A few words of Vietnamese", sub: "For our international friends", body: [["Xin chào: hello", "Cảm ơn: thank you", "Xin lỗi: sorry, excuse me", "Ngon quá: so tasty", "Bao nhiêu tiền?: how much is it?", "Nước: water", "Nhà vệ sinh ở đâu?: where is the toilet?", "Hẹn gặp lại: see you again"], "People are happy when you try, even when it comes out wrong."] }
];
export function Guide() {
  const photos = usePhotos().unsent.length;
  const s = useApp(), b = s.boot!, [theme, setTheme] = useState<Theme>(themeChoice()), [leaving, setLeaving] = useState(false), [busy, setBusy] = useState(false);
  const open = b.requests.filter((r) => r.state === "open").length;
  return (
    <Page title="Guide">
      <Section title="Need somebody?">
        {b.contacts.map((c) => <a key={c.role + c.name} href={`tel:${c.phone}`} className="row"><span className="row-main"><span className="row-title">{c.name}</span><span className="row-sub">{c.role}</span></span><Icon n="phone" /></a>)}
        <Row to="/help" title="Write to the OC" sub={open ? `${open} waiting for an answer` : "For anything that is not urgent"} mark={b.requests.some((r) => r.state === "answered")} />
      </Section>
      <Section title="Good to know">{TOPICS.map((x) => <Row key={x.id} to={`/guide/${x.id}`} title={x.title} sub={x.sub} />)}</Section>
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
  return <Page title={x.title} parent="/guide" className="topic">{id === "phone" && <PhoneReady />}{x.body.map((p, i) => typeof p === "string" ? <p key={i}>{p}</p> : <ul key={i}>{p.map((l) => <li key={l}>{l}</li>)}</ul>)}</Page>;
}

let install: (Event & { prompt: () => Promise<void> }) | null = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e as typeof install; });
const bytes = (k: string) => Uint8Array.from(atob(k.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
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
    {state === "on" ? <p>Done. We write when your plan changes, not more.</p> : state === "blocked" ? <p>News is blocked on this phone. Allow notifications for ILEAD 2027 in your phone settings. The app also shows every message under the bell.</p> : !key || state === "none" ? <p>{ios && !standalone ? "On iPhone this works after step 1. Open the app from your home screen and come back here." : "This phone or browser cannot show news from the app. Every message is also under the bell on Today."}</p> : <><p>We write when a time or a place changes, and before a form closes.</p><Button busy={busy} onClick={allow}>Allow news</Button></>}
    <h2>3. Open it once before you travel</h2><p>After that your pass and agenda work without signal.</p>
  </>;
}

export function Messages() {
  const s = useApp(), list = s.boot!.messages, [fresh] = useState(() => new Set(list.filter((m) => m.unread).map((m) => m.id)));
  useEffect(() => { if (list.some((m) => m.unread)) void send("PUT", "/messages/read").then(refresh, () => undefined); }, [list]);
  return <Page title="Messages" parent="/">{list.length ? <ul className="messages">{list.map((m) => <li key={m.id} className={m.urgent ? "is-urgent" : ""}><p className="hint">{dateLabel(m.at)}, {timeOf(m.at)}{fresh.has(m.id) && <b> New</b>}</p><h2>{m.title}</h2><p>{m.body}</p>{m.ack && (m.seen || waiting(s, `seen:${m.id}`) ? <p className="confirmed"><Icon n="check" size={18} />You confirmed this</p> : <Button onClick={() => queue({ key: `seen:${m.id}`, method: "POST", path: `/me/messages/${m.id}/seen`, body: {}, label: "Your confirmation" })}>I have read this</Button>)}{m.link?.startsWith("/") && <Row to={m.link} title="Open" />}</li>)}</ul> : <Empty title="No messages yet">Changes to your plan arrive here.</Empty>}</Page>;
}

const CATS: [string, string][] = [["my details", "My details"], ["room", "Room"], ["bus", "Bus"], ["health", "Health"], ["lost item", "Lost item"], ["app", "This app"], ["other", "Something else"]];
export function Help({ topic }: { topic?: string }) {
  const s = useApp(), b = s.boot!, [cat, setCat] = useState(CATS.find(([c]) => c.replace(" ", "-") === topic)?.[0] ?? ""), [text, setText] = useState("");
  useHold(text.trim() !== "", "help");
  const mine = s.outbox.filter((p) => p.path.startsWith("/requests/"));
  const submit = () => { const id = crypto.randomUUID(); queue({ key: `help:${id}`, method: "PUT", path: `/requests/${id}`, body: { category: cat, text: text.trim() }, label: "Your message" }); setText(""); setCat(""); toast(s.online ? "Sent to the OC." : "It goes to the OC as soon as there is signal."); };
  return (
    <Page title="Write to the OC" parent="/guide">
      <p className="lead">If it cannot wait, call. The numbers are under Guide.</p>
      <fieldset className="cats"><legend>What is it about?</legend>{CATS.map(([c, l]) => <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)}>{l}</button>)}</fieldset>
      {cat === "health" && <p className="notice"><strong>Feeling unwell now?</strong> Call or walk to the OC desk. Do not write medical details here: just ask somebody to come to you.</p>}
      {cat && <><label className="field"><span>{cat === "lost item" ? "What did you lose, and where did you see it last?" : "Tell us what you need"}</span><textarea rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label><Button disabled={text.trim().length < 3} onClick={submit}>Send</Button></>}
      {(b.requests.length > 0 || mine.length > 0) && <Section title="Your messages">{mine.map((p) => <div className="said" key={p.id}><p>{(p.body as { text: string }).text}</p><p>Not sent yet</p></div>)}{b.requests.map((r) => <Asked key={r.id} r={r} />)}</Section>}
    </Page>
  );
}
/* One request and its answer. When the answer did not help, the person can say so in one step. */
function Asked({ r }: { r: HelpRequest }) {
  const s = useApp(), [on, setOn] = useState(false), [more, setMore] = useState(""), sent = waiting(s, `reopen:${r.id}`);
  useHold(more.trim() !== "", "reopen");
  return <div className="said"><p>{r.text}</p><p>{r.answer ?? "The OC has it. The answer appears here."}</p>
    {r.answer && (sent ? <p className="hint">You asked again. The OC looks at it now.</p> : on ? <><label className="field"><span>What is still open?</span><textarea rows={2} maxLength={600} autoFocus value={more} onChange={(e) => setMore(e.target.value)} /></label><Button disabled={more.trim().length < 3} onClick={() => { queue({ key: `reopen:${r.id}`, method: "POST", path: `/me/help/${r.id}/reopen`, body: { text: more.trim() }, label: "Your message" }); setMore(""); setOn(false); }}>Ask again</Button></> : <button className="text-link" onClick={() => setOn(true)}>This did not solve it</button>)}</div>;
}
