/* The few shared pieces. A screen should read well with only these. */
import { Component, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { END, sky, START } from "./lib/time.ts";
import { back, go, TABS, usePath } from "./lib/router.ts";
import { unreadOf, useChats } from "./lib/chat.ts";
import { flag, useApp } from "./lib/store.ts";
import { timeOf } from "../../shared/conference.ts";

const PATHS = {
  today: "M3 17c3-3 6-3 9 0s6 3 9 0M12 14V4l6 8H12M9 12h3", agenda: "M6 4v16M6 7h13M6 12h10M6 17h13", pass: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2",
  mine: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 20c1-4 4-6 8-6s7 2 8 6", guide: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15.5 8.5l-2 5-5 2 2-5z",
  chat: "M4 5h16v11H11l-5 4v-4H4zM8 9.500h8M8 12.500h5", copy: "M9 9h11v11H9zM5 15H4V4h11v1", shield: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z",
  key: "M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 11h9v4M17 11v3",
  back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4", check: "M5 12.5l4.5 4.5L19 7", close: "M6 6l12 12M18 6L6 18", pin: "M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11ZM12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z",
  phone: "M6 3h3l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3Z", scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16",
  up: "M12 19V5M6 11l6-6 6 6", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l5 5", wear: "M8 4l4 3 4-3 5 4-3 3v9H6v-9L3 8z", bag: "M5 8h14l1 12H4zM9 8a3 3 0 0 1 6 0", light: "M13 3L5 14h6l-1 7 8-11h-6z", plus: "M12 5v14M5 12h14", more: "M5 12h.01M12 12h.01M19 12h.01",
  camera: "M4 8h4l1.500-3h5L16 8h4a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 16.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7Z", flip: "M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5", album: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9h.01",
  heart: "M12 20s-8-5-8-10.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8 2.500C20 15 12 20 12 20Z", smile: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 14c1 1.700 2.400 2.500 4 2.500s3-.8 4-2.500M9 9.500v.5M15 9.500v.5", star: "M12 3l2.500 6 6.500.5-5 4.200 1.600 6.300L12 16.500 6.400 20 8 13.700 3 9.500 9.500 9z", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ n, size = 24 }: { n: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={n === "more" ? 3 : 1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]} /></svg>
);

export function Link({ to, children, className, replace, ...aria }: { to: string; children: ReactNode; className?: string; replace?: boolean; "aria-label"?: string; "aria-current"?: "page" }) {
  return <a href={to} className={className} {...aria} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(to, replace); }}>{children}</a>;
}
/* A line that opens another screen. */
export function Row({ to, title, sub, end, mark, onClick }: { to?: string; title: ReactNode; sub?: ReactNode; end?: ReactNode; mark?: boolean; onClick?: () => void }) {
  const inner = <><span className="row-main"><span className="row-title">{mark && <i className="dot" />}{title}</span>{sub && <span className="row-sub">{sub}</span>}</span>{end && <span className="row-end">{end}</span>}{(to || onClick) && <Icon n="next" size={18} />}</>;
  return to ? <Link to={to} className="row">{inner}</Link> : onClick ? <button className="row" onClick={onClick}>{inner}</button> : <div className="row">{inner}</div>;
}
export const Section = ({ title, end, children }: { title?: string; end?: ReactNode; children: ReactNode }) => (
  <section className="section">{title && <div className="section-head"><h2>{title}</h2>{end}</div>}{children}</section>
);
export function Page({ title, parent, end, children, className = "" }: { title: string; parent?: string; end?: ReactNode; children: ReactNode; className?: string }) {
  useEffect(() => { document.title = `${title} · ILEAD 2027`; }, [title]);
  return (
    <main className={`page ${parent ? "pushed" : ""} ${className}`}>
      <header className="bar">{parent && <button className="icon-btn" aria-label="Back" onClick={() => back(parent)}><Icon n="back" /></button>}<h1>{title}</h1>{end}</header>
      <Offline />{children}
    </main>
  );
}
export function Offline() {
  const online = useApp((s) => s.online), at = useApp((s) => (s.online ? 0 : s.at)), n = useApp((s) => (s.online ? 0 : s.outbox.length));
  if (online) return null;
  return <p className="offline" role="status">{at ? `Offline. Showing what was saved at ${timeOf(at)}.` : "Offline."}{n > 0 && ` ${n} ${n === 1 ? "change is" : "changes are"} waiting to send.`}</p>;
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><p className="empty-title">{title}</p>{children && <p>{children}</p>}</div>;
export function Button({ children, busy, kind = "main", ...p }: { children: ReactNode; busy?: boolean; kind?: "main" | "quiet" | "danger"; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean }) {
  return <button type="button" {...p} className={`btn ${kind}`} disabled={p.disabled || busy} aria-busy={busy}>{children}{busy && <i className="spin" />}</button>;
}
export function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div className="choice" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

const TAB: [string, string, IconName][] = [["/", "Today", "today"], ["/agenda", "Agenda", "agenda"], ["/pass", "Pass", "pass"], ["/mine", "Mine", "mine"], ["/guide", "Guide", "guide"]];
const OWNER: Record<string, string> = { agenda: "/agenda", session: "/agenda", pass: "/pass", hello: "/pass", guide: "/guide", help: "/guide", messages: "/", chat: "/", photos: "/", feedback: "/", live: "/", merch: "/mine", shift: "/mine" };
export function Tabs() {
  const path = usePath(), first = path.split("/")[1], on = TABS.includes(path) ? path : OWNER[first] ?? "/mine";
  const chats = useApp((s) => s.boot?.chats), chatOn = useApp(() => flag("chat"));
  const fresh = useChats((c) => chatOn && !!chats?.some((b) => !b.muted && unreadOf(c, b) > 0));
  return <nav className={`tabs ${first === "chat" ? "in-chat" : ""}`} aria-label="Main">{TAB.map(([to, l, i]) => <Link key={to} to={to} className={`tab ${i === "pass" ? "tab-pass" : ""} ${on === to ? "on" : ""}`}><Icon n={i} /><span>{l}</span>{fresh && to === "/" && <><i className="dot tab-dot" /><span className="sr">, new messages in a chat</span></>}</Link>)}</nav>;
}
export function Toast() {
  const toast = useApp((s) => s.toast);
  return <div className="toast-area" role="status" aria-live="polite">{toast && <p key={toast.n} className={`toast ${toast.bad ? "bad" : ""}`}>{toast.text}</p>}</div>;
}

export function Qr({ value, label }: { value: string; label: string }) {
  const q = qrcode(0, "M");
  q.addData(value); q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`;
  return <svg className="qr" viewBox={`0 0 ${n + 4} ${n + 4}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" /><path d={d} fill="#081F33" /></svg>;
}

const TOP = { dawn: "#F6D8C6", day: "#B9DDE4", dusk: "#E9A27F", night: "#061A2C" };
/* The lake at Tam Chuc. The sky follows the hour, and the boat crosses the lake during the five days. */
export function Scene({ t, children, tall }: { t: number; children?: ReactNode; tall?: boolean }) {
  const s = sky(t), way = Math.min(1, Math.max(0, (t - START) / (END - START)));
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]'), before = getComputedStyle(document.documentElement).getPropertyValue("--page").trim();
    meta?.setAttribute("content", TOP[s]);
    return () => meta?.setAttribute("content", before);
  }, [s]);
  return (
    <div className={`scene ${s} ${tall ? "tall" : ""}`} style={{ "--way": way } as CSSProperties}>
      <div className="scene-art" aria-hidden="true">
        <i className="orb" /><img className="cloud c1" src="/art/cloud.webp" alt="" /><img className="cloud c2" src="/art/cloud.webp" alt="" />
        <img className="karst k1" src="/art/karst-a.webp" alt="" /><img className="karst k2" src="/art/karst-b.webp" alt="" /><img className="karst k3" src="/art/karst-a.webp" alt="" />
        <i className="wave far" /><img className="boat" src="/art/boat.webp" alt="" /><i className="wave near" />
      </div>
      <div className="scene-text">{children}</div>
    </div>
  );
}

/* Keeps the screen awake while a code is shown to somebody. */
export function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null, off = false;
    const take = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { if (off) void l.release(); else lock = l; }).catch(() => undefined); };
    take(); document.addEventListener("visibilitychange", take);
    return () => { off = true; document.removeEventListener("visibilitychange", take); void lock?.release(); };
  }, []);
}
export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), head = useRef<HTMLHeadingElement>(null);
  /* The browser would put the focus on the close button. The title is read first instead, unless a field asked for the focus. */
  useEffect(() => { const d = ref.current!; if (open && !d.open) { d.showModal(); if (!d.contains(document.activeElement) || document.activeElement?.classList.contains("icon-btn")) head.current?.focus(); } if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} className="sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={title}><div className="sheet-in"><div className="sheet-head"><h2 ref={head} tabIndex={-1}>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon n="close" /></button></div>{open && children}</div></dialog>;
}

/* One broken screen never takes the others with it: the tabs stay, and opening another screen tries again. */
export class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(e: unknown) { reportError(e); }
  render() {
    return this.state.broken ? <main className="page"><Empty title="This screen did not open"><span>Everything you saved is safe, and the OC gets a report. The other screens still work.</span></Empty><Button onClick={() => location.reload()}>Open it again</Button></main> : this.props.children;
  }
}
