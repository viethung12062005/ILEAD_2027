/* After the last day: the five days on one page, and one file to keep when the app closes. */
import { useState } from "react";
import { APP_CLOSES, dateLabel, DAYS, dayOf } from "../../../shared/conference.ts";
import type { Thread } from "../../../shared/types.ts";
import { keepsakePage } from "../lib/keepfile.ts";
import { handOver } from "../lib/picture.ts";
import { flag, toast, useApp } from "../lib/store.ts";
import { Button, Empty, Page, Row, Section } from "../ui.tsx";
import { Cloth } from "./weave.tsx";

export function Keepsake() {
  const b = useApp().boot!, [busy, setBusy] = useState(false), threads = b.threads, of = (k: Thread["kind"]) => threads.filter((x) => x.kind === k), sessions = of("session"), people = of("person"), promises = of("commitment"), thoughts = of("reflection");
  const days = DAYS.map((d) => ({ d, list: sessions.filter((x) => dayOf(x.at) === d.date) })).filter((x) => x.list.length), lcs = new Set(people.map((x) => x.detail).filter(Boolean)).size;
  const keep = async () => { setBusy(true); try { const svg = document.querySelector(".weave-card .cloth"); await handOver(new Blob([keepsakePage(b.person.name, threads, svg ? new XMLSerializer().serializeToString(svg) : "")], { type: "text/html" }), "ilead-2027.html"); } catch { toast("The file could not be saved. Try again.", true); } setBusy(false); };
  if (!threads.length) return <Page title="Your five days" parent="/"><Empty title="Nothing is woven yet">Sessions you attend, people you meet and thoughts you write down come together here.</Empty></Page>;
  return <Page title="Your five days" parent="/">
    <p className="lead">{[sessions.length && `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`, people.length && `${people.length} new ${people.length === 1 ? "face" : "faces"}${lcs > 1 ? ` from ${lcs} committees` : ""}`, thoughts.length && `${thoughts.length} ${thoughts.length === 1 ? "thought" : "thoughts"} written down`].filter(Boolean).join(", ")}.</p>
    <div className="weave-card"><Cloth threads={threads} /></div>
    {promises.length > 0 && <Section title="What you promised">{promises.map((x) => <p className="quote" key={x.id}>{x.label}</p>)}</Section>}
    {thoughts.length > 0 && <Section title="What stays with you">{thoughts.map((x) => <p className="quote" key={x.id}>{x.label}</p>)}</Section>}
    {people.length > 0 && <Section title="People you met"><ul className="people">{people.map((x) => <li key={x.id}><span>{x.label}</span><small>{x.detail}</small></li>)}</ul></Section>}
    {days.map(({ d, list }) => <Section key={d.date} title={d.theme}><p className="hint">{dateLabel(list[0].at)}</p><ul className="people">{list.map((x) => <li key={x.id}><span>{x.label}</span><small>{x.detail}</small></li>)}</ul></Section>)}
    <Section title="Keep it"><p className="hint">The app closes on {dateLabel(APP_CLOSES)}. This file stays yours and opens in any browser. It holds your own notes, so think before you share it.</p><Button busy={busy} onClick={() => void keep()}>Save my five days</Button>{flag("photos") && <Row to="/photos/mine" title="Keep your moments" sub="One picture of each day, made from your photos" />}</Section>
  </Page>;
}
