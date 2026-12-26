import { lazy, StrictMode, Suspense, useEffect } from "react";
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
import { Breakfast, CheckOut, Group, Mine, MyMerchPage, ShiftPage } from "./screens/mine.tsx";
import { Weave } from "./screens/weave.tsx";
import { Guide, Help, Messages, Topic } from "./screens/guide.tsx";
import { Feedback, LiveNow } from "./screens/moment.tsx";
import { Photos } from "./screens/photos.tsx";
import { Chat } from "./screens/chat.tsx";
import { Shoot } from "./screens/shoot.tsx";
import { LocketAdd, LocketBoard, LocketSend, LocketWith } from "./screens/locket.tsx";
import { Find } from "./screens/find.tsx";
import { CardEdit, Meet } from "./screens/meet.tsx";
import { Play } from "./screens/play.tsx";
import { startPhotos } from "./lib/photos.ts";
import { startChat } from "./lib/chat.ts";

const Oc = lazy(() => import("./oc/oc.tsx"));
const BusScan = lazy(() => import("./oc/leader.tsx"));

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
    case "check-out": return <CheckOut />;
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
  else if (oc && (phase === "oc" || (hasBoot && duties > 0))) body = <Suspense fallback={<main className="page"><p className="hint">Opening</p></main>}><Oc path={path} /></Suspense>;
  else if (path.startsWith("/bus-scan/")) body = <Suspense fallback={<main className="page"><p className="hint">Opening</p></main>}><BusScan id={part(path.split("/")[2] ?? "")} /></Suspense>;
  else body = <>{path.startsWith("/chat/") && <ChatSide id={part(path.split("/")[2] ?? "")} />}<Guard key={path}><Screen path={path} /></Guard>{path !== "/photos/new" && path !== "/locket/send" && <Tabs />}</>;
  return <>{body}<Toast /></>;
}

applyTheme();
startRelease();
start();
startPhotos();
startChat();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
navigator.serviceWorker?.addEventListener("message", (e) => { const to = e.data?.go; if (typeof to === "string" && to.startsWith("/")) { void refresh(); go(to); } });
