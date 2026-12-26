import { useCallback, useEffect, useRef, useState } from "react";
import type { Bootstrap } from "../../../shared/types.ts";
import { ApiError, send } from "../lib/api.ts";
import { flag, message, refresh, useApp } from "../lib/store.ts";
import { Button, Choice, Icon, Link, Offline, Page, Qr, useAwake } from "../ui.tsx";
import type { Card } from "../../../shared/cards.ts";
import { CardFacts } from "./meet.tsx";
import { Camera } from "../camera.tsx";

const PACKAGE = (p: Bootstrap["person"]) => p.kind === "night" ? "Evening pass, 30 January" : p.kind === "oc" ? "Organizing Committee" : p.kind === "faci" ? "Facilitator" : p.half === "half1" ? "27 to 29 January" : p.half === "half2" ? "29 to 31 January" : "27 to 31 January";
export { PACKAGE };

export function Pass() {
  const { person: p, passCode } = useApp().boot!;
  useAwake();
  useEffect(() => { document.title = "Pass · ILEAD 2027"; }, []);
  return (
    <main className="page pass">
      <Offline />
      <article className="ticket">
        <img className="ticket-art" src="/art/ribbon-road.webp" alt="" />
        <Qr value={passCode} label="My pass code" />
        <h1>{p.name}</h1><p>{p.committee}</p><p className="ticket-pack">{PACKAGE(p)}</p>
      </article>
      <p className="hint">Show this to the OC at the door, the bus and breakfast. It works without signal.</p>
      {flag("hello") && <Link to="/hello" className="btn quiet">Say hello to somebody</Link>}
    </main>
  );
}

export function Hello() {
  const { helloCode, threads, person } = useApp().boot!, [side, setSide] = useState<"show" | "scan">("show"), [met, setMet] = useState<{ name: string; committee: string; already: boolean; card?: Card | null } | null>(null), [error, setError] = useState("");
  const people = threads.filter((x) => x.kind === "person").length, busy = useRef(false);
  useAwake();
  const found = useCallback(async (code: string) => {
    if (busy.current) return;
    busy.current = true; setError("");
    try { setMet(await send("POST", "/hello", { code })); navigator.vibrate?.(40); void refresh(); }
    catch (e) { setError(e instanceof ApiError && !e.status ? "You need signal to save a hello. Try again in a moment." : message(e)); setTimeout(() => { busy.current = false; }, 1500); }
  }, []);
  return (
    <Page title="Say hello" parent="/pass" className="hello">
      {met ? <div className="met"><img src="/art/ribbon.webp" alt="" /><p>{met.already ? "You already met" : "You met"}</p><h2>{met.name}</h2><p>{met.committee}</p>{met.card && <CardFacts card={met.card} />}
        <p className="ask">{ASK[(people + met.name.length) % ASK.length]}</p>
        <Button onClick={() => { busy.current = false; setMet(null); }}>Meet somebody else</Button>{flag("photos") && <Link to="/photos/new" className="btn quiet"><Icon n="camera" />Take a photo together</Link>}<Link to="/weave" className="text-link">See My Weave</Link></div> : <>
        <Choice label="My code or camera" value={side} options={[["show", "My code"], ["scan", "Scan"]]} onChange={(v) => { setError(""); busy.current = false; setSide(v); }} />
        {side === "show" ? <div className="hello-code"><Qr value={helloCode} label="My hello code" /><h2>{person.name}</h2><p className="hint">Let a new friend scan this. They see only your name, committee and card. It does not open any door.</p></div>
          : <Camera onCode={found} hint="Point at your friend's hello code" />}
        {error && <p className="field-error" role="alert">{error}</p>}
        <p className="hint">{people ? `You have met ${people} ${people === 1 ? "person" : "people"} so far.` : "Every person you meet becomes a thread in My Weave."}</p>
      </>}
    </Page>
  );
}
const ASK = ["Ask them: which food from home would you bring to this table?", "Ask them: what made you say yes to ILEAD?", "Ask them: what is one thing people get wrong about your city?", "Ask them: who should you both meet next?", "Ask them: what are you proud of this year?", "Ask them: which session are you waiting for?"];
