/* Lists on paper, for when phones or the network fail. One room, bus or breakfast on each sheet. */
import { useState } from "react";
import type { PaperList } from "../../../shared/oc.ts";
import { Button } from "../ui.tsx";
import { Field, Nothing, Screen, State, useLoad, when } from "./kit.tsx";

const LISTS: [string, string][] = [["rooms", "Rooms"], ["buses", "Buses"], ["meals", "Meals"], ["attendance", "Attendance"]];
export function Print() {
  const [what, setWhat] = useState("rooms"), [item, setItem] = useState(""), l = useLoad<PaperList>(`/oc/lists/${what}${what === "attendance" && item ? `?item=${encodeURIComponent(item)}` : ""}`), d = l.data;
  return <Screen wide title="Print lists">
    <div className="filters">{LISTS.map(([k, n]) => <button key={k} aria-pressed={k === what} onClick={() => setWhat(k)}>{n}</button>)}</div>
    <State of={l}>{d && <>
      <div className="no-print">{what === "attendance" && <Field label="Session" value={item} onChange={setItem} list={[["", "Choose a session"], ...d.choices.map((c): [string, string] => [c.id, c.title])]} />}
        {d.pages.length > 0 && <><Button onClick={() => window.print()}>Print</Button><p className="hint">Paper lists hold names. Collect them again after use and destroy them.</p></>}</div>
      {d.pages.map((p, i) => <section className="paper" key={i}><h2>{p.title}</h2><p className="hint">{p.note}. Printed from the app: {when(d.at)}</p>
        <div className="paper-scroll"><table className="grid"><thead><tr>{p.head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{p.rows.map((row, k) => <tr key={k}>{row.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
        {!p.rows.length && <p className="hint">Nobody on this list yet.</p>}</section>)}
      {!d.pages.length && <Nothing title={what === "attendance" ? "Choose a session" : "Nothing to print yet"} />}
    </>}</State>
  </Screen>;
}
