/* My Weave: every session, person and thought becomes one band of cloth. The same thread always gives the same pattern. */
import { useHold } from "../lib/release.ts";
import { useEffect, useMemo, useState } from "react";
import { dateLabel, timeOf } from "../../../shared/conference.ts";
import type { Thread } from "../../../shared/types.ts";
import { handOver } from "../lib/picture.ts";
import { notesText } from "../lib/keepfile.ts";
import { useNow } from "../lib/time.ts";
import { expose, queue, toast, useApp, variant } from "../lib/store.ts";
import { Button, Choice, Dialog, Empty, Page, Section } from "../ui.tsx";

const W = 360, H = 26, CLOTH = ["#0F6F88", "#C03F57", "#123F65", "#F2B544", "#2E8F8A", "#8C2F4B"], LIGHT = ["#F8E8D2", "#F7C873", "#9BD3DB", "#F4A6A0"];
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const NAMES = { session: "Session", person: "Person", reflection: "Thought", commitment: "Promise" } as const;

/* Sessions are diamonds, people are two lines that cross, thoughts are waves, promises are stars. */
function band(x: Thread): { base: string; ink: string; second: string; d: string; dots: string } {
  const h = hash(x.id + x.kind), step = [18, 24, 30, 36][h % 4], base = CLOTH[(h >>> 3) % CLOTH.length], ink = LIGHT[(h >>> 7) % LIGHT.length], second = base === "#F2B544" ? "#8C2F4B" : "#F2B544";
  let d = "", dots = "";
  for (let i = 0; i <= W / step; i++) {
    const c = i * step + step / 2, w = step / 2;
    if (x.kind === "session") { d += `M${c - w * .8} 13L${c} 4L${c + w * .8} 13L${c} 22Z`; dots += `M${c - 3} 13l3-3.500 3 3.500-3 3.500z`; }
    else if (x.kind === "person") { d += `M${c - w} 5L${c} 21L${c + w} 5M${c - w} 21L${c} 5L${c + w} 21`; dots += `M${c - 2} 13l2-2 2 2-2 2z`; }
    else if (x.kind === "reflection") { d += `M${c - w} 13q${w / 2}-14 ${w} 0t${w} 0`; dots += `M${c - 1.500} 20h3v2h-3z`; }
    else { d += `M${c} 4L${c + 3} 10L${c + 9} 13L${c + 3} 16L${c} 22L${c - 3} 16L${c - 9} 13L${c - 3} 10Z`; dots += `M${c - 1.500} 11.500h3v3h-3z`; }
  }
  return { base, ink, second, d, dots };
}
export function Cloth({ threads, onPick, picked, empty = 0 }: { threads: Thread[]; onPick?: (t: Thread) => void; picked?: string; empty?: number }) {
  const bands = useMemo(() => threads.map((t) => ({ t, ...band(t) })), [threads]), total = (threads.length + empty) * H;
  return (
    <svg className="cloth" viewBox={`0 0 ${W} ${total + 20}`} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`A cloth of ${threads.length} threads`}>
      <g stroke="#B79B73" strokeWidth=".8" opacity=".55">{Array.from({ length: 61 }, (_, i) => <path key={i} d={`M${i * 6} ${threads.length * H}V${total + 20}`} />)}</g>
      {bands.map(({ t, base, ink, second, d, dots }, i) => {
        const solid = t.kind === "session" || t.kind === "commitment";
        return <g key={t.kind + t.id} className={`band ${picked && picked !== t.id ? "faded" : ""}`} transform={`translate(0 ${i * H})`} onClick={() => onPick?.(t)}>
          <rect width={W} height={H} fill={base} /><path d={`M0 1.500H${W}M0 ${H - 1.500}H${W}`} stroke={second} strokeWidth="1.500" strokeDasharray="5 3" />
          <path d={d} fill={solid ? ink : "none"} stroke={solid ? "none" : ink} strokeWidth="2.400" strokeLinejoin="round" /><path d={dots} fill={solid ? base : second} />
        </g>;
      })}
    </svg>
  );
}

async function picture(name: string, count: number): Promise<Blob> {
  const svg = document.querySelector(".weave-card .cloth")!.cloneNode(true) as SVGSVGElement, [, , , vh] = svg.getAttribute("viewBox")!.split(" ").map(Number);
  svg.setAttribute("width", String(W * 2)); svg.setAttribute("height", String(vh * 2));
  const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`; await img.decode();
  const c = document.createElement("canvas"), g = c.getContext("2d")!; c.width = 1080; c.height = 1350;
  g.fillStyle = "#F8E8D2"; g.fillRect(0, 0, 1080, 1350);
  const w = 920, full = w * vh / W, h = Math.min(960, full); g.save(); g.beginPath(); g.rect(80, 80, w, h); g.clip(); g.drawImage(img, 80, 80, w, full); g.restore();
  await document.fonts.load("72px Lourena"); g.fillStyle = "#123F65"; g.font = "72px Lourena"; g.fillText("My Weave", 80, 1160);
  g.font = "600 34px Montserrat"; g.fillText(name, 80, 1218); g.font = "400 28px Montserrat"; g.fillText(`${count} threads, ILEAD 2027, AIESEC in Vietnam`, 80, 1264);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/png"));
}

export function Weave() {
  const s = useApp(), b = s.boot!, t = useNow(), [picked, setPicked] = useState<string>(), [adding, setAdding] = useState(false), [kind, setKind] = useState<"reflection" | "commitment">("reflection"), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  /* Notes that wait for signal are already part of the cloth. */
  const removed = new Set(s.outbox.filter((p) => p.method === "DELETE").map((p) => p.path.slice(7))), mineNow: Thread[] = s.outbox.filter((p) => p.method === "PUT" && p.path.startsWith("/notes/")).map((p) => { const n = p.body as { kind: Thread["kind"]; text: string }; return { kind: n.kind, label: n.text, detail: null, at: t, id: p.path.slice(7) }; });
  const threads = [...b.threads.filter((x) => !removed.has(x.id) && !mineNow.some((m) => m.id === x.id)), ...mineNow], one = threads.find((x) => x.id === picked);
  const add = () => { const id = crypto.randomUUID(); queue({ key: `note:${id}`, method: "PUT", path: `/notes/${id}`, body: { kind, text: text.trim() }, label: "Your note" }); setText(""); setAdding(false); setPicked(undefined); };
  /* Experiment X2: people without a promise see an empty loom, or one question to answer. */
  const none = !threads.some((x) => x.kind === "commitment"), question = none && variant("X2") === "b";
  useEffect(() => { if (none) expose("X2"); }, [none]);
  useHold(adding && text.trim() !== "", "note");
  const save = async () => {
    setBusy(true);
    try {
      await handOver(await picture(b.person.name, threads.length), "my-weave.png");
    } catch { toast("The picture could not be saved. Try again.", true); }
    setBusy(false);
  };
  return (
    <Page title="My Weave" parent="/mine">
      <div className="weave-card"><Cloth threads={threads} onPick={(x) => setPicked(x.id === picked ? undefined : x.id)} picked={picked} empty={Math.max(2, 9 - threads.length)} /></div>
      {one ? <div className="thread-info"><p className="hint">{NAMES[one.kind]}, {dateLabel(one.at)}, {timeOf(one.at)}</p><p className="thread-label">{one.label}</p>{one.detail && <p>{one.detail}</p>}
        {(one.kind === "reflection" || one.kind === "commitment") && <button className="text-link danger" onClick={() => { queue({ key: `note:${one.id}`, method: "DELETE", path: `/notes/${one.id}`, body: {}, label: "Removing your note" }); setPicked(undefined); }}>Remove this thread</button>}</div>
        : <p className="hint">{threads.length ? "Touch a band to see what it stands for." : "Sessions you attend and people you meet are woven in here."}</p>}
      {question && <p className="lead">What is the first thing you will do when you are home?</p>}
      <div className="actions"><Button onClick={() => { if (question) setKind("commitment"); setAdding(true); }}>{question ? "Write my answer" : "Add a thought or promise"}</Button>{threads.length > 0 && <Button kind="quiet" busy={busy} onClick={save}>Save as a picture</Button>}{threads.some((x) => x.kind === "reflection" || x.kind === "commitment") && <Button kind="quiet" onClick={() => void handOver(new Blob([notesText(b.person.name, threads)], { type: "text/plain" }), "my-ilead-notes.txt").catch(() => toast("The file could not be saved. Try again.", true))}>Save my notes as text</Button>}</div>
      <Section title="All threads">{threads.length ? <ul className="people">{[...threads].reverse().map((x) => <li key={x.kind + x.id}><span>{x.label}</span><small>{NAMES[x.kind]}, {dateLabel(x.at)}</small></li>)}</ul> : <Empty title="No threads yet" />}</Section>
      <Dialog open={adding} title="A new thread" onClose={() => setAdding(false)}>
        <Choice label="Kind" value={kind} options={[["reflection", "Thought"], ["commitment", "Promise"]]} onChange={setKind} />
        <label className="field"><span>{kind === "reflection" ? "What stays with you?" : "What will you do when you are home?"}</span><textarea rows={4} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <p className="hint">Only you can read this. It is not on the picture.</p>
        <Button disabled={!text.trim()} onClick={add}>Weave it in</Button>
      </Dialog>
    </Page>
  );
}
