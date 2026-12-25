/* The app and Google Sheets show the same truth. Where both changed the same cell, a person decides. */
import type { SheetStatus } from "../../../shared/oc.ts";
import { Button, Section } from "../ui.tsx";
import { useNow } from "../lib/time.ts";
import { ago, Nothing, open, plural, Say, Screen, State, useAct, useAsk, useLoad, when } from "./kit.tsx";

type Tab = SheetStatus["tabs"][number];
export function Sheets() {
  const l = useLoad<SheetStatus>("/oc/sheets", 15_000), { act, busy } = useAct(l.reload), { ask, asking } = useAsk(), t = useNow(), s = l.data;
  const paused = s?.tabs.filter((x) => x.paused) ?? [], both = s?.tabs.filter((x) => x.direction === "both") ?? [], live = s?.tabs.filter((x) => x.direction === "to_sheet") ?? [];
  const late = !s?.lastAt || t - s.lastAt > 5 * 60_000;
  const settle = (tab: Tab, take: boolean) => act("POST", "/oc/sheets/paused", { tab: tab.name, take }, take ? "The app took the changes" : "The sheet shows the app's values again");
  return <Screen wide title="Google Sheets"><State of={l}>{s && (!s.configured ? <Nothing title="The spreadsheet is not connected">The technical team connects a spreadsheet once. Until then the app works on its own.</Nothing> : <>
    <div className="post-line"><Say tone={s.lastError ? "bad" : late ? "soon" : "good"}>{s.lastError ? "Needs attention" : !s.lastAt ? "Not exchanged yet" : late ? `Last exchange ${ago(s.lastAt, t)} ago` : "In step with the sheet"}</Say><Button kind="quiet" busy={!!busy} onClick={() => void act("POST", "/oc/sheets/sync", {}, "Exchanged with the sheet")}>Exchange now</Button></div>
    {s.lastError && <p className="warn">{s.lastError}{s.lastAt && ` Last exchange: ${when(s.lastAt)}.`}</p>}
    {s.url && <p><a className="text-link" href={s.url} target="_blank" rel="noreferrer">Open the spreadsheet</a></p>}
    {paused.length > 0 && <Section title="Paused, to be safe">{paused.map((x) => <div className="versus" key={x.name}><p><b>{x.name}</b><br />{x.paused!.reason}. Neither side was changed.</p>
      <div><button onClick={() => ask({ title: `Put the app's values back into ${x.name}?`, text: `${plural(x.paused!.people, "row")} in the sheet will show what the app has now.`, yes: "Put them back", run: () => settle(x, false) })}><span>It was a mistake</span><em>Put the app's values back</em></button>
        {x.paused!.kind === "changes" && <button onClick={() => ask({ title: `Take ${plural(x.paused!.people, "row")} from ${x.name}?`, text: "Delegates see the new values at once.", yes: "Take them", run: () => settle(x, true) })}><span>It was on purpose</span><em>Take the changes</em></button>}</div></div>)}</Section>}
    {s.conflicts.length > 0 && <Section title={`${plural(s.conflicts.length, "decision")} for you`}>{s.conflicts.map((c) => {
      const keep = (side: "app" | "sheet", done: string) => () => void act("POST", `/oc/sheets/conflicts/${c.id}`, { keep: side }, done), gone = c.field === "Row";
      return <div className="versus" key={c.id}><p><b>{c.row}</b>{gone ? " was removed from the sheet" : `, ${c.field}`} <small>{c.tab}, {when(c.at)}</small></p>
        <div><button onClick={keep("app", gone ? "The row is back in the sheet" : "The app value stays")}><small>In the app</small><span>{gone ? "Still there" : c.app || "Empty"}</span><em>{gone ? "Put the row back" : "Keep this"}</em></button>
          {c.locked ? <p className="hint">{c.locked}</p> : <button onClick={gone ? () => ask({ title: `Remove "${c.row}" from the app?`, yes: "Remove", danger: true, run: () => act("POST", `/oc/sheets/conflicts/${c.id}`, { keep: "sheet" }, "Removed") }) : keep("sheet", "The sheet value stays")}><small>In the sheet</small><span>{c.sheet || "Empty"}</span><em>{gone ? "Remove it here too" : "Keep this"}</em></button>}</div></div>;
    })}</Section>}
    {s.drafts > 0 && <button className="band-note" onClick={() => open("agenda", "draft")}><span><b>{plural(s.drafts, "agenda change")} from the sheet</b><small>The agenda desk publishes them.</small></span><em>Compare</em></button>}
    <Section title="Edit here or in the sheet">{both.map((x) => <Line key={x.name} x={x} />)}</Section>
    <Section title="For reading in the sheet">{live.map((x) => <Line key={x.name} x={x} />)}</Section>
    <p className="hint">The Sync column in the sheet says why a change was not taken. Deleting a row there never deletes a person.</p></>)}</State>{asking}</Screen>;
}
const Line = ({ x }: { x: Tab }) => <div className="row"><i className={`knot-mark ${x.paused ? "bad" : "good"}`} /><span className="row-main"><span className="row-title">{x.name.replace(" (live)", "")}</span><span className="row-sub">{x.paused ? "Paused" : plural(x.rows, "row")}{x.lastAt ? `, ${when(x.lastAt)}` : ""}</span></span></div>;
