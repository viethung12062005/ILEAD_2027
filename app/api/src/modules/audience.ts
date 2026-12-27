import type { Q, Row } from "../platform/db.ts";
import { bad, HttpError } from "../platform/http.ts";
import { breakfastDays, DAYS, dayOf, presence } from "../../../shared/conference.ts";
import type { Presence, PersonBrief } from "../../../shared/oc.ts";
import type { Half, Kind } from "../../../shared/types.ts";

const FIXED = ["all", "idg", "faci", "oc", "night", "half1", "half2"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* A shift counts for "station:<name>" when it runs now or starts within this time. */
const STATION_AHEAD = 12 * 3600_000;

/* What may be asked for: the fixed words, group ids, committee:<name>, person:<id> and station:<name>. */
export async function readAudience(q: Q, v: unknown): Promise<string[]> {
  if (!Array.isArray(v) || !v.length || v.length > 40 || v.some((x) => typeof x !== "string" || !x || x.length > 120)) throw bad("Choose who receives this.");
  const list = [...new Set(v as string[])];
  const after = (prefix: string) => list.filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length));
  const people = after("person:"), stations = after("station:"), committees = after("committee:");
  const groups = list.filter((x) => !FIXED.includes(x) && !/^(person|station|committee):/.test(x));
  if (groups.length && (await q.query("SELECT id FROM groups WHERE id = ANY($1)", [groups])).rowCount !== groups.length) throw new HttpError(400, "One of the groups does not exist.", "unknown_group");
  if (committees.some((c) => !c)) throw bad("Name the committee.");
  if (people.length && (people.some((p) => !UUID.test(p)) || (await q.query("SELECT id FROM participants WHERE id = ANY($1::uuid[])", [people])).rowCount !== people.length)) throw new HttpError(400, "One of the people does not exist.", "unknown_person");
  if (stations.length && (await q.query("SELECT DISTINCT station FROM shifts WHERE station = ANY($1)", [stations])).rowCount !== stations.length) throw new HttpError(400, "One of the stations does not exist.", "unknown_station");
  return list;
}

/* station:<name> means the people on shift there at the moment of sending, so it is turned into person ids only then. */
export async function resolveStations(q: Q, list: string[], now: number): Promise<string[]> {
  const stations = list.filter((x) => x.startsWith("station:")).map((x) => x.slice(8));
  if (!stations.length) return list;
  const rows = (await q.query("SELECT person_id, backup_id FROM shifts WHERE station = ANY($1) AND ends_at > $2 AND starts_at < $3", [stations, new Date(now), new Date(now + STATION_AHEAD)])).rows;
  const ids = rows.flatMap((r) => [r.person_id, r.backup_id]).filter(Boolean).map((id) => `person:${id}`);
  return [...new Set([...list.filter((x) => !x.startsWith("station:")), ...ids])];
}

/* Every audience word a person belongs to. "all" means everybody who stays, so a Celebration Night guest is not in it. */
export const wordsOf = (p: { id?: string; kind: string; half: string | null; committee?: string; groups: string[] }): string[] =>
  [...(p.kind === "night" ? ["night"] : ["all", p.kind]), ...(p.half ? [p.half] : []), ...p.groups,
    ...(p.committee ? [`committee:${p.committee}`] : []), ...(p.id ? [`person:${p.id}`] : [])];

/* ---- Presence: the package rules plus the per-person exceptions. Everything that asks "is this person there" comes here. ---- */

export interface Exceptions { stay: Record<string, boolean>; breakfast: Record<string, boolean> }
type Packaged = { kind: Kind; half: Half; ex?: Exceptions };

export function presentAt(p: Packaged, at: number): boolean {
  const set = p.ex?.stay[dayOf(at)];
  if (set !== undefined) return set;
  const [from, to] = presence(p);
  return at >= from && at < to;
}
/* At the venue at some time of this day: the days daily feedback is asked for. */
export function onDay(p: Packaged, day: string): boolean {
  const [from, to] = presence(p);
  return p.ex?.stay[day] ?? (day >= dayOf(from) && day <= dayOf(to));
}
export const breakfastFor = (p: Packaged): string[] => {
  const usual = breakfastDays(p);
  return DAYS.map((d) => d.date as string).filter((d) => p.ex?.breakfast[d] ?? usual.includes(d));
};
export async function exceptionsOf(q: Q, ids?: string[]): Promise<Map<string, Exceptions>> {
  const rows = (await q.query(`SELECT participant_id, kind, day, allow FROM stay_exceptions WHERE removed_at IS NULL${ids ? " AND participant_id = ANY($1::uuid[])" : ""}`, ids ? [ids] : [])).rows;
  const map = new Map<string, Exceptions>();
  for (const r of rows) {
    const e = map.get(r.participant_id) ?? { stay: {}, breakfast: {} };
    e[r.kind as keyof Exceptions][r.day] = r.allow;
    map.set(r.participant_id, e);
  }
  return map;
}

/* Gone for good (withdrawn, left early, departed): never expected and never counted. */
export const GONE = ["WITHDRAWN", "LEFT", "DEPARTED"];
export const presenceOf = (r: Row): Presence =>
  r.state === "LEFT" || r.state === "DEPARTED" || r.state === "WITHDRAWN" ? "left" : r.away_reason ? "away" : r.state === "ARRIVED" ? "here" : "expected";
export const brief = (r: Row): PersonBrief => ({ id: r.id, name: r.name, committee: r.committee, kind: r.kind, half: r.half, diet: r.diet, presence: presenceOf(r) });

export interface Attendee { id: string; name: string; committee: string; kind: Kind; half: Half; diet: string | null; presence: Presence; awayReason: string | null; passToken: string; words: string[]; ex: Exceptions }
export async function attendees(q: Q): Promise<Attendee[]> {
  const [people, ex] = [await q.query(
    `SELECT p.id, p.name, p.committee, p.kind, p.half, p.diet, p.state, p.away_reason, p.pass_token, coalesce(array_agg(m.group_id) FILTER (WHERE m.group_id IS NOT NULL), '{}') AS groups
     FROM participants p LEFT JOIN group_members m ON m.participant_id = p.id WHERE p.state <> ALL($1) GROUP BY p.id ORDER BY p.name, p.id`, [GONE]), await exceptionsOf(q)];
  return people.rows.map((r) => ({ ...brief(r), awayReason: r.away_reason, passToken: r.pass_token, words: wordsOf(r as any), ex: ex.get(r.id) ?? { stay: {}, breakfast: {} } }));
}
/* A live moment runs until it is closed; a poll also stops at its closing time unless its results are on screen. Computed from the clock, no job. */
export const running = (m: Row, now: number) => m.state === "live" && (!m.closes_at || +m.closes_at > now || m.show_results);

export const reaches = (audience: string[], words: string[]) => audience.some((a) => words.includes(a));
/* A session is a person's own when the audience fits and they are at the venue when it starts. */
export const attends = (item: Row, p: Packaged & { words: string[] }) => reaches(item.audience, p.words) && presentAt(p, +item.starts_at);
