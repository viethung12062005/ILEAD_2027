/* A/B tests (RELEASE.md section 7). The server picks the version; only actions the app already stores are counted. */
import crypto from "node:crypto";
import type { Db, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import { dayOf } from "../../../shared/conference.ts";
import type { ExperimentAdmin, ExperimentResult, MeasureEstimate, Variant } from "../../../shared/types.ts";

/* The only things that may be measured. */
export const MEASURES = ["daily_feedback", "weave_commitment", "push_off"] as const;
type Measure = (typeof MEASURES)[number];
const MIN_GROUP = 10, Z = 1.959963984540054;

export function assign(experiment: string, unit: string, design: "between" | "crossover", day: string): Variant {
  const first = crypto.createHash("sha256").update(`${experiment}:${unit}`).digest()[0] & 1;
  /* Crossover: the version changes each day, and half of the units start with each one. */
  const shift = design === "crossover" ? Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000) : 0;
  return (first + shift) % 2 ? "b" : "a";
}

export interface ExperimentPerson { id: string; kind: string; room: string | null }
const unitOf = (e: Row, p: ExperimentPerson) => (p.kind === "oc" ? null : e.unit === "room" ? p.room : p.id);

/* Only this person's versions. At most one experiment runs on any day (see "start"). */
export async function experimentsFor(db: Db, p: ExperimentPerson, now: number): Promise<Record<string, Variant>> {
  const rows = (await db.shared("experiments", ["experiments"], async () => (await db.query("SELECT * FROM experiments WHERE state='running' ORDER BY id")).rows)).filter((e) => +e.starts_at <= now && +e.ends_at > now).slice(0, 1);
  const out: Record<string, Variant> = {};
  for (const e of rows) { const unit = unitOf(e, p); if (unit) out[e.id] = assign(e.id, unit, e.design, dayOf(now)); }
  return out;
}

const wilson = (k: number, n: number): [number, number] => {
  const p = k / n, d = 1 + Z * Z / n, mid = (p + Z * Z / (2 * n)) / d, half = Z * Math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n)) / d;
  return [mid - half, mid + half];
};
/* Newcombe (1998), method 10: 95% interval of rate B minus rate A. */
export function newcombe(kA: number, nA: number, kB: number, nB: number): [number, number] {
  const a = kA / nA, b = kB / nB, [la, ua] = wilson(kA, nA), [lb, ub] = wilson(kB, nB);
  return [b - a - Math.hypot(b - lb, ua - a), b - a + Math.hypot(ub - b, a - la)];
}

/* One row per person and day on which the version was seen. */
export interface Seen { person: string; variant: Variant; hit: boolean }
export function between(rows: Seen[]): MeasureEstimate | null {
  const people = new Map<string, Seen>();
  for (const r of rows) { const had = people.get(r.person); people.set(r.person, had ? { ...had, hit: had.hit || r.hit } : r); }
  const side = (v: Variant) => { const list = [...people.values()].filter((x) => x.variant === v), k = list.filter((x) => x.hit).length; return { n: list.length, k, rate: list.length ? k / list.length : 0 }; };
  const a = side("a"), b = side("b");
  if (a.n < MIN_GROUP || b.n < MIN_GROUP) return null;
  return { a, b, diff: b.rate - a.rate, ci: newcombe(a.k, a.n, b.k, b.n) };
}
/* People who saw both versions. */
const pairs = (rows: Seen[]) => {
  const people = new Map<string, Record<Variant, { n: number; k: number }>>();
  for (const r of rows) {
    const x = people.get(r.person) ?? { a: { n: 0, k: 0 }, b: { n: 0, k: 0 } };
    x[r.variant].n++; x[r.variant].k += r.hit ? 1 : 0;
    people.set(r.person, x);
  }
  return [...people.values()].filter((x) => x.a.n && x.b.n);
};
/* Crossover: each person is compared with themself. n and k count person-days; rate is the mean of the personal rates. */
export function paired(rows: Seen[]): MeasureEstimate | null {
  const list = pairs(rows), n = list.length;
  if (n < MIN_GROUP) return null;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const side = (v: Variant) => ({ n: list.reduce((s, x) => s + x[v].n, 0), k: list.reduce((s, x) => s + x[v].k, 0), rate: mean(list.map((x) => x[v].k / x[v].n)) });
  const d = list.map((x) => x.b.k / x.b.n - x.a.k / x.a.n), diff = mean(d);
  const half = Z * Math.sqrt(d.reduce((s, x) => s + (x - diff) ** 2, 0) / (n - 1) / n);
  return { a: side("a"), b: side("b"), paired: n, diff, ci: [diff - half, diff + half] };
}

const toAdmin = (e: Row): ExperimentAdmin => ({
  id: e.id, question: e.question, owner: e.owner, unit: e.unit, design: e.design, variantA: e.variant_a, variantB: e.variant_b,
  mainMeasure: e.main_measure, guardrail: e.guardrail, target: e.target, startsAt: +e.starts_at, endsAt: +e.ends_at, state: e.state,
  startedAt: e.started_at ? +e.started_at : null, stoppedAt: e.stopped_at ? +e.stopped_at : null, stopReason: e.stop_reason
});

/* What may change while it is a draft. */
function edited(b: Record<string, unknown>, e: Row) {
  const pick = (v: unknown, list: readonly string[], field: string): string => { if (typeof v !== "string" || !list.includes(v)) throw bad(`Unknown ${field}.`); return v; };
  const when = (v: unknown, field: string) => new Date(int(v, field, 0, 4_000_000_000_000));
  const next = {
    question: b.question === undefined ? e.question : text(b.question, "question", 200, 3),
    owner: b.owner === undefined ? e.owner : text(b.owner, "owner", 80, 0),
    unit: b.unit === undefined ? e.unit : pick(b.unit, ["person", "room"], "unit"),
    design: b.design === undefined ? e.design : pick(b.design, ["between", "crossover"], "design"),
    variant_a: b.variantA === undefined ? e.variant_a : text(b.variantA, "variantA", 120),
    variant_b: b.variantB === undefined ? e.variant_b : text(b.variantB, "variantB", 120),
    main_measure: b.mainMeasure === undefined ? e.main_measure : pick(b.mainMeasure, MEASURES, "measure"),
    guardrail: b.guardrail === undefined ? e.guardrail : pick(b.guardrail, MEASURES, "guardrail"),
    target: b.target === undefined ? e.target : int(b.target, "target", 2 * MIN_GROUP, 10_000),
    starts_at: b.startsAt === undefined ? e.starts_at : when(b.startsAt, "startsAt"),
    ends_at: b.endsAt === undefined ? e.ends_at : when(b.endsAt, "endsAt")
  };
  if (next.ends_at <= next.starts_at) throw bad("The end must be after the start.");
  return next;
}

export function experimentRoutes(db: Db, auth: Auth): Route[] {
  const find = async (id: string): Promise<Row> => {
    const e = (await db.query("SELECT * FROM experiments WHERE id=$1", [id])).rows[0];
    if (!e) throw new HttpError(404, "Not found.", "not_found");
    return e;
  };
  async function result(e: Row): Promise<ExperimentResult> {
    const rows = (await db.query(`SELECT x.participant_id AS person, x.variant, x.push_off,
        EXISTS (SELECT 1 FROM feedback f WHERE f.participant_id = x.participant_id AND f.day = x.day) AS daily_feedback,
        EXISTS (SELECT 1 FROM notes n WHERE n.participant_id = x.participant_id AND n.kind = 'commitment' AND n.at >= x.at AND n.at < $2) AS weave_commitment
      FROM experiment_exposures x WHERE x.experiment_id = $1`, [e.id, e.ends_at])).rows;
    const seen = (m: Measure): Seen[] => rows.map((r) => ({ person: r.person, variant: r.variant, hit: r[m] }));
    const crossover = e.design === "crossover", estimate = crossover ? paired : between;
    const totalPeople = crossover ? pairs(seen("push_off")).length : new Set(rows.map((r) => r.person)).size;
    return { experiment: toAdmin(e), status: totalPeople < e.target ? "not_enough_data" : "ready", totalPeople, target: e.target,
      main: estimate(seen(e.main_measure)), guardrail: estimate(seen(e.guardrail)) };
  }

  return [
    route("POST", "/experiments/:id/exposure", async (r) => {
      const me = await auth.participant(r), e = await find(r.params[0]), variant = r.body.variant;
      if (variant !== "a" && variant !== "b") throw bad("Unknown version.");
      /* A phone without signal reports later, with the time it showed the version. */
      const at = typeof r.body.at === "number" && r.body.at <= r.now && r.body.at > r.now - 5 * 86_400_000 ? Math.round(r.body.at) : r.now;
      const p = (await db.query("SELECT id, kind, (SELECT g.id FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.participant_id = p.id AND g.kind = 'room' ORDER BY g.id LIMIT 1) AS room FROM participants p WHERE id=$1", [me])).rows[0];
      const unit = unitOf(e, p as unknown as ExperimentPerson);
      const running = e.state !== "draft" && at >= +e.starts_at && at < +e.ends_at && (!e.stopped_at || at < +e.stopped_at);
      /* A phone that shows an old version (another day, offline) did not see the difference planned for that day. */
      if (!unit || !running || assign(e.id, unit, e.design, dayOf(at)) !== variant) return { body: { ok: true, counted: false } };
      await db.query("INSERT INTO experiment_exposures (experiment_id, participant_id, day, variant, at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [e.id, me, dayOf(at), variant, new Date(at)]);
      return { body: { ok: true, counted: true } };
    }),
    route("GET", "/oc/experiments", async (r) => {
      await auth.duty(r, "admin");
      return { body: { experiments: (await db.query("SELECT * FROM experiments ORDER BY id")).rows.map(toAdmin), measures: MEASURES } };
    }),
    route("GET", "/oc/experiments/:id", async (r) => {
      await auth.duty(r, "admin");
      return { body: await result(await find(r.params[0])) };
    }),
    route("POST", "/oc/experiments/:id", async (r) => {
      const who = await auth.duty(r, "admin"), action = r.body.action;
      if (action !== "save" && action !== "start" && action !== "stop") throw bad("Unknown action.");
      await db.tx(async (q) => {
        /* One lock for all of them, so two cannot be started into the same days. */
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:experiments'))");
        const e = (await q.query("SELECT * FROM experiments WHERE id=$1", [r.params[0]])).rows[0];
        if (!e) throw new HttpError(404, "Not found.", "not_found");
        const now = new Date(r.now);
        if (action === "stop") {
          if (e.state !== "running") throw new HttpError(409, "It is not running.", "not_running");
          const reason = text(r.body.reason, "reason", 200, 3);
          await q.query("UPDATE experiments SET state='stopped', stopped_at=$2, stop_reason=$3, updated_at=$2 WHERE id=$1", [e.id, now, reason]);
          await audit(q, who.actor, "experiment_stop", e.id, r.now, { reason });
          return;
        }
        if (e.state !== "draft") throw new HttpError(409, "After the start only stopping is possible.", "locked");
        if (action === "save") {
          const n = edited(r.body, e);
          await q.query("UPDATE experiments SET question=$2, owner=$3, unit=$4, design=$5, variant_a=$6, variant_b=$7, main_measure=$8, guardrail=$9, target=$10, starts_at=$11, ends_at=$12, updated_at=$13 WHERE id=$1",
            [e.id, n.question, n.owner, n.unit, n.design, n.variant_a, n.variant_b, n.main_measure, n.guardrail, n.target, n.starts_at, n.ends_at, now]);
          await audit(q, who.actor, "experiment_save", e.id, r.now, n);
          return;
        }
        if (!e.owner) throw new HttpError(409, "Name the owner before the start.", "no_owner");
        if (e.ends_at <= now) throw new HttpError(409, "The end date has passed.", "ended");
        /* One experiment per person at a time: running ones must use other days. */
        if ((await q.query("SELECT 1 FROM experiments WHERE state='running' AND starts_at < $2 AND ends_at > $1", [e.starts_at, e.ends_at])).rowCount) throw new HttpError(409, "Another experiment runs on these days.", "busy");
        await q.query("UPDATE experiments SET state='running', started_at=$2, updated_at=$2 WHERE id=$1", [e.id, now]);
        await audit(q, who.actor, "experiment_start", e.id, r.now);
      });
      return { body: { ok: true } };
    })
  ];
}
