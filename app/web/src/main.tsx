import { type ComponentType, lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { flag, refresh, start, useApp } from "./lib/store.ts";
import { go, usePath } from "./lib/router.ts";
import { startRelease } from "./lib/release.ts";
import { closed, useNow } from "./lib/time.ts";
import { applyTheme } from "./theme.ts";
import { Button, Empty, Guard, Link, Page, Tabs, Toast } from "./ui.tsx";
import { SignIn } from "./screens/signin.tsx";
import { Chats, Today } from "./screens/today.tsx";
import { Agenda, Session } from "./screens/agenda.tsx";
import { Hello, Pass } from "./screens/pass.tsx";
import { startPhotos } from "./lib/photos.ts";
import { startMaps } from "./lib/maps.ts";
import { startChat } from "./lib/chat.ts";

/* Behave like an installed app: no pinch zoom and no double-tap zoom. iOS Safari ignores user-scalable=no, so its gesture events are stopped too. Text stays at 16px or more, so focusing a field does not zoom either. */
for (const type of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(type, (e) => e.preventDefault());
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

/* On a weak line an empty screen looks broken, so it says what it waits for. */
function Opening() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(t); }, []);
  return <main className="page" aria-busy="true">{slow && <p className="hint" role="status">Waiting for signal. This screen opens by itself.</p>}</main>;
}
/* Only Today, Agenda, Pass and sign-in are in the first download; the other screens load when opened. The service worker already holds every file for offline use, so after the first visit they open from the phone. */
/* No module means the file did not load: lib/release.ts reloads when the server answers, until then the waiting line stays. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pick = <M extends Record<string, ComponentType<any>>, K extends keyof M>(load: () => Promise<M>, k: K) => lazy(() => load().then((m: M | undefined) => (m ? { default: m[k] } : new Promise<never>(() => {}))));
const mine = () => import("./screens/mine.tsx"), guide = () => import("./screens/guide.tsx"), moment = () => import("./screens/moment.tsx"), locket = () => import("./screens/locket.tsx");
const Breakfast = pick(mine, "Breakfast"), CheckOut = pick(mine, "CheckOut"), Group = pick(mine, "Group"), Mine = pick(mine, "Mine"), MyMerchPage = pick(mine, "MyMerchPage"), ShiftPage = pick(mine, "ShiftPage");
const Guide = pick(guide, "Guide"), Help = pick(guide, "Help"), Messages = pick(guide, "Messages"), Topic = pick(guide, "Topic");
const Feedback = pick(moment, "Feedback"), LiveNow = pick(moment, "LiveNow");
const rate = () => import("./screens/rate.tsx"), Closing = pick(rate, "Closing"), Rate = pick(rate, "Rate");
const Travel = pick(() => import("./screens/travel.tsx"), "Travel");
const VenueMaps = pick(() => import("./screens/map.tsx"), "VenueMaps"), Keepsake = pick(() => import("./screens/keepsake.tsx"), "Keepsake");
const Play = pick(() => import("./screens/play.tsx"), "Play");
const meet = () => import("./screens/meet.tsx"), CardEdit = pick(meet, "CardEdit"), Meet = pick(meet, "Meet");
const LocketAdd = pick(locket, "LocketAdd"), LocketBoard = pick(locket, "LocketBoard"), LocketSend = pick(locket, "LocketSend"), LocketWith = pick(locket, "LocketWith");
const Weave = pick(() => import("./screens/weave.tsx"), "Weave"), Photos = pick(() => import("./screens/photos.tsx"), "Photos"), Chat = pick(() => import("./screens/chat.tsx"), "Chat"), Shoot = pick(() => import("./screens/shoot.tsx"), "Shoot"), Find = pick(() => import("./screens/find.tsx"), "Find");
const Oc = pick(() => import("./oc/oc.tsx"), "default");
const BusScan = pick(() => import("./oc/leader.tsx"), "default");

/* A damaged link is an unknown page, not a crash. */
const part = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };

function Screen({ path }: { path: string }) {
  useApp((s) => s.boot?.flags);
  const [, a, x] = path.split("/").map(part);
  switch (a) {
    case "": return <Today />;
    case "agenda": return <Agenda />;
    case "session": return <Session id={x} />;
    case "pass": return <Pass />;
    case "hello": return flag("hello") ? <Hello /> : <Closed parent="/pass" />;
    case "mine": return <Mine />;
    case "group": return <Group id={x} />;
    case "breakfast": return <Breakfast key={x} day={x} />;
    case "weave": return flag("weave") ? <Weave /> : <Closed parent="/mine" />;
    case "rate": return flag("feedback") ? (x === "closing" ? <Closing /> : <Rate />) : <Closed parent="/" />;
    case "check-out": return <CheckOut />;
    case "map": return <VenueMaps key={x} place={x} />;
    case "keepsake": return flag("weave") ? <Keepsake /> : <Closed parent="/" />;
    case "travel": return <Travel />;
    case "guide": return x ? <Topic id={x} /> : <Guide />;
    case "help": return <Help topic={x} />;
    case "messages": return <Messages />;
    case "feedback": return flag("feedback") ? <Feedback key={x} day={x} /> : <Closed parent="/" />;
    case "shift": return <ShiftPage />;
    case "merch": return flag("merch") ? <MyMerchPage /> : <Closed parent="/mine" />;
    case "photos": return !flag("photos") && x !== "albums" ? <Closed parent="/" /> : x === "new" ? <Shoot /> : <Photos view={x} />;
    case "chat": return flag("chat") ? <Chat key={x} id={x ?? ""} /> : <Closed parent="/" />;
    case "locket": return !flag("photos") ? <Closed parent="/" /> : !x ? <LocketBoard /> : x === "add" ? <LocketAdd /> : x === "send" ? <LocketSend /> : <LocketWith key={x} id={x} />;
    case "find": return flag("chat") ? <Find /> : <Closed parent="/" />;
    case "meet": return !flag("connect") ? <Closed parent="/mine" /> : x === "card" ? <CardEdit /> : <Meet />;
    case "play": return flag("play") ? <Play /> : <Closed parent="/mine" />;
    case "live": return flag("live") ? <LiveNow /> : <Closed parent="/" />;
    default: return <Page title="Not here" parent="/"><Empty title="This page does not exist"><Link to="/" className="text-link">Go to Today</Link></Empty></Page>;
  }
}
const Closed = ({ parent }: { parent: string }) => <Page title="Not open" parent={parent}><Empty title="This is closed for a moment">The OC has paused it. Nothing you saved is lost.</Empty></Page>;
/* A wide screen shows the list of chats beside the open one. */
const ChatSide = ({ id }: { id: string }) => <aside className="chat-side" aria-label="All chats"><Chats t={useNow(60_000)} now={id} /></aside>;
function App() {
  const phase = useApp((s) => s.phase), online = useApp((s) => s.online), hasBoot = useApp((s) => !!s.boot), duties = useApp((s) => s.boot?.person.duties.length ?? 0), at = useApp((s) => s.at);
  const path = usePath(), t = useNow(60_000);
  useEffect(() => { applyTheme(); }, [t, at]);
  const oc = path.startsWith("/oc") || phase === "oc";
  let body;
  if (phase === "loading") body = <main className="page splash"><img src="/art/star.webp" alt="" /><p>ILEAD 2027</p>{!online && <><p className="hint" role="status">No connection yet. The app opens as soon as there is signal.</p><Button kind="quiet" onClick={() => void refresh()}>Try again</Button></>}</main>;
  else if (phase === "out") body = <SignIn />;
  else if (closed(t)) body = <main className="page"><Empty title="The road goes on"><span>ILEAD 2027 has ended and this app is closed. Thank you for being part of it.</span></Empty><Button kind="quiet" onClick={() => void refresh()}>Try again</Button></main>;
  else if (oc && (phase === "oc" || (hasBoot && duties > 0))) body = <Suspense fallback={<Opening />}><Oc path={path} /></Suspense>;
  else if (path.startsWith("/bus-scan/")) body = <Suspense fallback={<Opening />}><BusScan id={part(path.split("/")[2] ?? "")} /></Suspense>;
  else body = <>{path.startsWith("/chat/") && <ChatSide id={part(path.split("/")[2] ?? "")} />}<Guard key={path}><Suspense fallback={<Opening />}><Screen path={path} /></Suspense></Guard>{path !== "/photos/new" && path !== "/locket/send" && <Tabs />}</>;
  return <>{body}<Toast /></>;
}

applyTheme();
startRelease();
start();
startPhotos();
startChat();
startMaps();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
navigator.serviceWorker?.addEventListener("message", (e) => { const to = e.data?.go; if (typeof to === "string" && to.startsWith("/")) { void refresh(); go(to); } });
