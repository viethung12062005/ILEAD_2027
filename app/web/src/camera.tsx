/* One camera reader for hello codes and for the gates. */
import { useEffect, useRef, useState } from "react";

declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (v: CanvasImageSource) => Promise<{ rawValue: string }[]> } } }
export function Camera({ onCode, hint, paused }: { onCode: (raw: string) => void; hint: string; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null), cb = useRef(onCode), stop = useRef(paused), [state, setState] = useState<"wait" | "on" | "refused" | "none">("wait");
  cb.current = onCode; stop.current = paused;
  useEffect(() => {
    let off = false, stream: MediaStream | null = null, timer = 0;
    const canvas = document.createElement("canvas");
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setState("none"); return; }
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false }); }
      catch (e) { if (!off) setState((e as Error).name === "NotAllowedError" ? "refused" : "none"); return; }
      if (off) { stream.getTracks().forEach((x) => x.stop()); return; }
      const v = video.current!;
      v.srcObject = stream; await v.play().catch(() => undefined); setState("on");
      let native: InstanceType<NonNullable<Window["BarcodeDetector"]>> | null = null;
      try { native = window.BarcodeDetector ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null; } catch { /* the script reader takes over */ }
      const jsqr = native ? null : (await import("jsqr")).default;
      const look = async () => {
        if (off) return;
        if (!stop.current && v.videoWidth) try {
          let raw = "";
          if (native) raw = (await native.detect(v))[0]?.rawValue ?? "";
          else {
            const w = 480, h = Math.round(w * v.videoHeight / v.videoWidth), g = canvas.getContext("2d", { willReadFrequently: true })!;
            canvas.width = w; canvas.height = h; g.drawImage(v, 0, 0, w, h);
            raw = jsqr!(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" })?.data ?? "";
          }
          if (raw && !off) cb.current(raw);
        } catch { /* a blurred picture: the next one follows */ }
        timer = window.setTimeout(look, 140);
      };
      void look();
    })();
    return () => { off = true; clearTimeout(timer); stream?.getTracks().forEach((x) => x.stop()); };
  }, []);
  return (
    <div className={`camera ${state}`}><video ref={video} playsInline muted aria-label="Camera" />
      {state === "on" && <><i className="frame" /><p>{hint}</p></>}{state === "wait" && <p>Opening the camera</p>}
      {state === "refused" && <p>The camera is blocked for this app. Allow it in your browser settings, then open this screen again.</p>}
      {state === "none" && <p>No camera was found on this device.</p>}</div>
  );
}
