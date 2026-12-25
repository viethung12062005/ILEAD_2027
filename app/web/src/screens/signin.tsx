import { useEffect, useRef, useState } from "react";
import { ApiError, send } from "../lib/api.ts";
import { message, refresh } from "../lib/store.ts";
import { useNow } from "../lib/time.ts";
import { Button, Scene } from "../ui.tsx";

type Step = "email" | "code" | "activation" | "oc";
export function SignIn() {
  const t = useNow(60_000), [step, setStep] = useState<Step>("email"), [email, setEmail] = useState(""), [code, setCode] = useState(""), [user, setUser] = useState(""), [password, setPassword] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [wait, setWait] = useState(0), field = useRef<HTMLInputElement>(null);
  useEffect(() => { document.title = "Sign in · ILEAD 2027"; }, []);
  useEffect(() => { if (step !== "email") field.current?.focus(); setError(""); }, [step]);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(id); }, [wait]);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(""); try { await f(); } catch (e) { setError(message(e)); if (e instanceof ApiError && e.code === "wrong_code") setCode(""); } setBusy(false); };
  const ask = () => run(async () => { await send("POST", "/auth/code", { email: email.trim() }); setStep("code"); setWait(45); });
  const verify = (c = code) => run(async () => { await send("POST", "/auth/verify", { email: email.trim(), code: c }); await refresh(); });
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (busy) return; if (step === "email") void ask(); else if (step === "code") void verify(); else if (step === "activation") void run(async () => { await send("POST", "/auth/activate", { code }); await refresh(); }); else void run(async () => { await send("POST", "/auth/oc", { user: user.trim(), password }); await refresh(); }); };
  return (
    <main className="page signin">
      <Scene t={t} tall><img className="brand" src="/art/ilead-2027.webp" alt="ILEAD 2027" /></Scene>
      <form onSubmit={submit}>
        {step === "email" && <><h1>Your road starts here</h1><label className="field"><span>The e-mail you registered with</span><input ref={field} type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><Button type="submit" busy={busy} disabled={!email.includes("@")}>Send me a code</Button></>}
        {step === "code" && <><h1>Check your e-mail</h1><p>If {email.trim()} is registered, a code with 6 numbers is on its way. Look in spam too.</p><label className="field code"><span>Code</span><input ref={field} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { const c = e.target.value.replace(/\D/g, ""); setCode(c); if (c.length === 6 && !busy) void verify(c); }} /></label><Button type="submit" busy={busy} disabled={code.length !== 6}>Open the app</Button></>}
        {step === "activation" && <><h1>Code from the OC</h1><p>The OC desk can give you a one-time code when your e-mail does not work.</p><label className="field code"><span>Code</span><input ref={field} autoCapitalize="characters" autoComplete="off" maxLength={12} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label><Button type="submit" busy={busy} disabled={code.length < 8}>Open the app</Button></>}
        {step === "oc" && <><h1>OC sign-in</h1><p>Use your ILEAD admin account.</p><label className="field"><span>User</span><input ref={field} autoComplete="username" autoCapitalize="none" value={user} onChange={(e) => setUser(e.target.value)} /></label><label className="field"><span>Password</span><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label><Button type="submit" busy={busy} disabled={!user || !password}>Sign in</Button></>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="alt">
          {step === "code" && <button type="button" className="text-link" disabled={wait > 0 || busy} onClick={ask}>{wait > 0 ? `Send again in ${wait} s` : "Send a new code"}</button>}
          {step !== "email" && <button type="button" className="text-link" onClick={() => { setCode(""); setStep("email"); }}>Use my e-mail</button>}
          {(step === "email" || step === "code") && <button type="button" className="text-link" onClick={() => { setCode(""); setStep("activation"); }}>I have a code from the OC</button>}
          {step === "email" && <button type="button" className="text-link" onClick={() => setStep("oc")}>OC sign-in</button>}
        </div>
      </form>
    </main>
  );
}
