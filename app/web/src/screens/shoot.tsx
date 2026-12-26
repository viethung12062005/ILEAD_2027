/* The camera: frame, press, say a few words, share. */
import { useCallback, useEffect, useRef, useState } from "react";
import { CAPTION_MAX } from "../../../shared/photos.ts";
import { post } from "../lib/photos.ts";
import { grab, open, square, type Shot } from "../lib/picture.ts";
import { message, toast } from "../lib/store.ts";
import { useHold } from "../lib/release.ts";
import { back, go } from "../lib/router.ts";
import { Icon } from "../ui.tsx";
import { Choose } from "./locket.tsx";

export function Shoot() {
  const [shot, setShot] = useState<Shot | null>(null);
  useEffect(() => { document.title = "Take a photo · ILEAD 2027"; const m = document.querySelector('meta[name="theme-color"]'), was = m?.getAttribute("content") ?? ""; m?.setAttribute("content", "#061A2C"); document.documentElement.classList.add("is-dark"); return () => { m?.setAttribute("content", was); document.documentElement.classList.remove("is-dark"); }; }, []);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);
  useHold(!!shot, "photo");
  return <main className="shoot">{shot ? <Say shot={shot} again={() => setShot(null)} /> : <Frame onShot={setShot} />}</main>;
}

export function Frame({ onShot, title = "A moment for everybody", home = "/photos" }: { onShot: (s: Shot) => void; title?: string; home?: string }) {
  const video = useRef<HTMLVideoElement>(null), file = useRef<HTMLInputElement>(null), [side, setSide] = useState<"environment" | "user">("environment"), [state, setState] = useState<"wait" | "on" | "refused" | "none">("wait"), [flash, setFlash] = useState(false);
  useEffect(() => {
    let off = false, stream: MediaStream | null = null;
    const stop = () => { stream?.getTracks().forEach((x) => x.stop()); stream = null; };
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setState("none"); return; }
      try {
        const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: side, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (off || document.hidden) { got.getTracks().forEach((x) => x.stop()); return; }
        stop(); stream = got;
        const v = video.current!; v.srcObject = got; await v.play().catch(() => undefined); if (!off) setState("on");
      } catch (e) { if (!off) setState((e as Error).name === "NotAllowedError" ? "refused" : "none"); }
    };
    /* A phone stops the camera in the background, so it is opened again on return. */
    const seen = () => { if (document.hidden) stop(); else if (!stream) void start(); };
    void start(); document.addEventListener("visibilitychange", seen);
    return () => { off = true; stop(); document.removeEventListener("visibilitychange", seen); };
  }, [side]);
  const press = async () => { if (!video.current?.videoWidth) return; setFlash(true); navigator.vibrate?.(20); try { onShot(await grab(video.current)); } catch (e) { setFlash(false); toast(message(e), true); } };
  const pick = async (f?: File) => { if (f) try { onShot(await open(f)); } catch (e) { toast(message(e), true); } };
  return <>
    <header className="shoot-top"><button className="icon-btn" aria-label="Close the camera" onClick={() => back(home)}><Icon n="close" /></button><h1>{title}</h1></header>
    <div className={`woven finder ${state} ${side} ${flash ? "flash" : ""}`}><video ref={video} playsInline muted aria-label="Camera picture" />
      {state === "wait" && <p>Opening the camera</p>}
      {state === "refused" && <p>The camera is blocked for this app. Allow it in your browser settings, or choose a photo you already have.</p>}
      {state === "none" && <p>The camera did not open here. Choose a photo you already have.</p>}</div>
    <div className="shoot-acts"><button onClick={() => file.current!.click()}><Icon n="album" size={28} /><span>My photos</span></button>
      <button className="shutter" aria-label="Take the photo" disabled={state !== "on"} onClick={() => void press()}><i /></button>
      <button disabled={state !== "on"} onClick={() => { setState("wait"); setSide(side === "user" ? "environment" : "user"); }}><Icon n="flip" size={28} /><span>Turn</span></button></div>
    <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
  </>;
}

function Say({ shot, again }: { shot: Shot; again: () => void }) {
  const [caption, setCaption] = useState(""), [at, setAt] = useState(.5), [busy, setBusy] = useState(false), [friends, setFriends] = useState(false), drag = useRef<{ x: number; y: number; at: number } | null>(null), box = useRef<HTMLDivElement>(null);
  const tall = shot.h > shot.w * 1.02, wide = shot.w > shot.h * 1.02, free = tall || wide, clamp = (n: number) => Math.min(1, Math.max(0, n));
  const share = useCallback(async () => {
    setBusy(true);
    try { await post({ ...square(shot, at), caption: caption.trim().replace(/\s+/g, " ") }); go("/photos", true); }
    catch (e) { setBusy(false); toast(message(e), true); }
  }, [shot, at, caption]);
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const size = box.current!.clientWidth, room = size * (Math.max(shot.w, shot.h) / Math.min(shot.w, shot.h) - 1);
    setAt(clamp(d.at - (tall ? e.clientY - d.y : e.clientX - d.x) / room));
  };
  if (friends) return <Choose shot={shot} again={() => setFriends(false)} />;
  return <form className="say-it" onSubmit={(e) => { e.preventDefault(); if (!busy) void share(); }}>
    <header className="shoot-top"><button type="button" className="icon-btn" aria-label="Take another photo" onClick={again}><Icon n="back" /></button><h1>Share this moment</h1></header>
    <div ref={box} className={`woven finder on ${free ? "free" : ""}`} {...(free ? { role: "slider", tabIndex: 0, "aria-label": "Which part of the photo to keep", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(at * 100), onKeyDown: (e: React.KeyboardEvent) => { const k = { ArrowUp: -.05, ArrowLeft: -.05, ArrowDown: .05, ArrowRight: .05 }[e.key]; if (k) { e.preventDefault(); setAt(clamp(at + k)); } }, onPointerDown: (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, at }; e.currentTarget.setPointerCapture(e.pointerId); }, onPointerMove: move, onPointerUp: () => { drag.current = null; }, onPointerCancel: () => { drag.current = null; } } : {})}>
      <img src={shot.url} alt="Your photo" draggable={false} style={{ objectPosition: tall ? `50% ${at * 100}%` : `${at * 100}% 50%` }} />{free && <p className="drag-hint">Drag to move the picture</p>}</div>
    <label className="says"><span className="sr">A few words, if you like</span><input value={caption} maxLength={CAPTION_MAX} placeholder="A few words, if you like" enterKeyHint="send" autoComplete="off" onChange={(e) => setCaption(e.target.value)} />{caption.length > CAPTION_MAX - 20 && <small>{CAPTION_MAX - caption.length}</small>}</label>
    <button type="submit" className="btn main" disabled={busy} aria-busy={busy}>Share with everybody{busy && <i className="spin" />}</button>
    <button type="button" className="btn quiet" disabled={busy} onClick={() => setFriends(true)}>Only to my friends</button>
    <p className="shoot-note">Everybody who uses this app sees it with your name. Ask people first, and do not show the faces of children at the school.</p>
  </form>;
}
