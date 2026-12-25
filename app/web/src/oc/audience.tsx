/* Who gets it. The same words for messages, sessions and polls. */
import { useState } from "react";
import type { Overview } from "../../../shared/types.ts";
import { useLoad } from "./kit.tsx";
import { GROUP } from "./people.tsx";

export const FIXED: Record<string, string> = { all: "Everybody who stays", half1: "First half", half2: "Second half", idg: "International guests", faci: "Facilitators", oc: "OC", night: "Celebration Night only" };
export function useWords() {
  const o = useLoad<Overview>("/oc/overview"), groups = o.data?.groups ?? [];
  return { groups, say: (w: string) => FIXED[w] ?? groups.find((g) => g.id === w)?.name ?? w.replace(/^(committee|station|person):/, "") };
}
export function Audience({ value, onChange, label = "Who receives it" }: { value: string[]; onChange: (v: string[]) => void; label?: string }) {
  const { groups, say } = useWords(), [kind, setKind] = useState(""), flip = (w: string) => onChange(value.includes(w) ? value.filter((x) => x !== w) : [...value, w]), extra = value.filter((w) => !FIXED[w]);
  return <fieldset className="field"><legend>{label}</legend><div className="cats">{Object.entries(FIXED).map(([w, l]) => <button type="button" key={w} aria-pressed={value.includes(w)} onClick={() => flip(w)}>{l}</button>)}{extra.map((w) => <button type="button" key={w} aria-pressed onClick={() => flip(w)}>{say(w)}</button>)}</div>
    {groups.length > 0 && <div className="two"><select aria-label="Kind of group" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Another group</option>{[...new Set(groups.map((g) => g.kind))].map((k) => <option key={k} value={k}>{GROUP[k]}</option>)}</select>{kind && <select aria-label="Group" value="" onChange={(e) => { if (e.target.value) flip(e.target.value); }}><option value="">Add one</option>{groups.filter((g) => g.kind === kind && !value.includes(g.id)).map((g) => <option key={g.id} value={g.id}>{g.name}, {g.size}</option>)}</select>}</div>}</fieldset>;
}
