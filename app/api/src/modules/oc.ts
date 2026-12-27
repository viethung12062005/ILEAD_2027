/* Onsite operations: checkpoints and scans, agenda changes, breakfast totals. Also the helpers the other OC modules share. */
import type { Db, Q, Row } from "../platform/db.ts";
import { sha, type Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Req, type Route } from "../platform/http.ts";
import { attendees, attends, breakfastFor, readAudience, type Attendee } from "./audience.ts";
import { toItem } from "./me.ts";
import { postMessage, quietUntil } from "./messages.ts";
import { APP_CLOSES, at, dayOf, DAYS, timeOf } from "../../../shared/conference.ts";
import { judge } from "../../../shared/verdict.ts";
import type { Note, Push } from "../platform/push.ts";
import type { AgendaDiff } from "../../../shared/oc.ts";
import type { Checkpoint, Duty, ImportError, RosterEntry } from "../../../shared/types.ts";

const MIN = 60_000;
export const BUS_KINDS = ["bus_out", "bus_return", "bus_visit"];
const ITEM_KINDS = ["plenary", "track", "meal", "break", "evening", "travel", "activity"];

export const audit = (q: Q, actor: string, action: string, target: string, now: number, detail: unknown = {}) =>
  q.query("INSERT INTO audit (actor, action, target, detail, at) VALUES ($1,$2,$3,$4,$5)", [actor, action, target, JSON.stringify(detail), new Date(now)]);

export async function anyDuty(auth: Auth, r: Req, duties: Duty[]) {
  const who = await auth.who(r);
  if (!duties.some((d) => who.duties.includes(d))) throw new HttpError(403, "You do not have access to this.", "forbidden");
  return who;
}
/* Any member of the OC: a duty, or an OC profile without one yet. */
export async function ocMember(db: Q, auth: Auth, r: Req) {
  const who = await auth.who(r);
  if (who.duties.length) return who;
  if (who.participantId && (await db.query("SELECT 1 FROM participants WHERE id=$1 AND kind='oc'", [who.participantId])).rowCount) return who;
  throw new HttpError(403, "This is for the organising committee.", "forbidden");
}
/* A group is led by its marked leaders and by the facilitators in it. */
export const leads = async (q: Q, participantId: string | null | undefined, kinds: string[]): Promise<string[]> => !participantId ? [] :
  (await q.query(`SELECT g.id FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id
    WHERE m.participant_id=$1 AND g.kind = ANY($2) AND (m.leader OR p.kind='faci') AND p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED')`, [participantId, kinds])).rows.map((g) => g.id as string);

/* Who may scan: the duty "scan" everywhere, a bus leader for the own bus only (`only` lists those checkpoints). */
export async function scanner(db: Q, auth: Auth, r: Req): Promise<{ who: Awaited<ReturnType<Auth["who"]>>; only: string[] | null }> {
  const who = await auth.who(r);
  if (who.duties.includes("scan")) return { who, only: null };
  const own = await leads(db, who.participantId, BUS_KINDS);
  if (!own.length) throw new HttpError(403, "You do not have access to this.", "forbidden");
  return { who, only: own.map((id) => `bus:${id}`) };
}
const ownOnly = (only: string[] | null, checkpoint: string) => {
  if (only && !only.includes(checkpoint)) throw new HttpError(403, "You may scan only for your own bus.", "forbidden");
};

/* ---- Agenda ---- */
export async function readItem(q: Q, b: Record<string, unknown>, id: string) {
  if (!/^[\w.-]{1,60}$/.test(id)) throw bad("The id may use letters, numbers, dots and dashes.");
  const from = at("2027-01-27", "00:00"), to = at("2027-02-01", "00:00"), start = int(b.startsAt, "startsAt", from, to), end = int(b.endsAt, "endsAt", from, to);
  if (end <= start) throw bad("The end must be after the start.");
  if (!ITEM_KINDS.includes(b.kind as string)) throw bad("Unknown kind of session.");
  const optional = (v: unknown, field: string, max: number) => (v ? text(v, field, max) : null);
  return {
    id, starts_at: new Date(start), ends_at: new Date(end), title: text(b.title, "title", 120), about: optional(b.about, "about", 600), place: text(b.place, "place", 120),
    kind: b.kind as string, audience: await readAudience(q, b.audience), wear: optional(b.wear, "wear", 160), bring: optional(b.bring, "bring", 160),
    late_after_min: b.lateAfter == null ? null : int(b.lateAfter, "lateAfter", 0, 240)
  };
}
type ItemRow = Awaited<ReturnType<typeof readItem>>;
const FIELDS: [keyof ItemRow, string][] = [["starts_at", "startsAt"], ["ends_at", "endsAt"], ["title", "title"], ["about", "about"], ["place", "place"], ["kind", "kind"], ["audience", "audience"], ["wear", "wear"], ["bring", "bring"], ["late_after_min", "lateAfter"]];
const changedFields = (a: Row, b: Row) => FIELDS.filter(([k]) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(([, name]) => name);

/* What a change does to the outside world: the kitchen (meals) or the bus company. */
function touches(changes: { before: Row | null; after: Row | null }[], all: Row[]): ("meal" | "bus")[] {
  const kinds = new Set<"meal" | "bus">();
  const mark = (i: Row) => {
    if (i.kind === "meal") kinds.add("meal");
    if (i.kind === "travel" || /\bbus(es)?\b/i.test(i.place)) kinds.add("bus");
  };
  const overlap = (a: Row, b: Row) => +a.starts_at < +b.ends_at && +a.ends_at > +b.starts_at;
  for (const { before, after } of changes) {
    if (before && after && +before.starts_at === +after.starts_at && +before.ends_at === +after.ends_at && before.place === after.place) continue;
    for (const i of [before, after]) if (i) mark(i);
    if (after) for (const o of all) if (o.id !== after.id && overlap(after, o) && !(before && overlap(before, o))) mark(o);
  }
  return [...kinds].sort();
}
function vendorFor(list: string[], v: unknown) {
  if (!list.length) return null;
  if (v !== "told" && v !== "not_reached") throw new HttpError(400, "Say whether the vendor was told about this change.", "vendor_required");
  return v;
}
async function lockAgenda(q: Q, seen: number): Promise<number> {
  await q.query("SELECT pg_advisory_xact_lock(hashtext('app:agenda'))");
  const cur = (await q.query("SELECT coalesce(max(version),0) AS v FROM agenda_versions")).rows[0].v as number;
  if (cur !== seen) throw new HttpError(409, "Somebody published a change before you. Check the new agenda first.", "stale");
  return cur;
}
const snapshot = (q: Q, version: number, author: string, reason: string, now: number) =>
  q.query("INSERT INTO agenda_versions (version, author, reason, at, snapshot) SELECT $1,$2,$3,$4, coalesce(json_agg(a),'[]'::json) FROM agenda_items a", [version, author, reason, new Date(now)]);
const upsert = (q: Q, i: ItemRow) => q.query(`INSERT INTO agenda_items (id,starts_at,ends_at,title,about,place,kind,audience,wear,bring,late_after_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  ON CONFLICT (id) DO UPDATE SET starts_at=$2, ends_at=$3, title=$4, about=$5, place=$6, kind=$7, audience=$8, wear=$9, bring=$10, late_after_min=$11`,
  [i.id, i.starts_at, i.ends_at, i.title, i.about, i.place, i.kind, i.audience, i.wear, i.bring, i.late_after_min]);

/* A notice about the agenda, to the people the items concern. It waits out the quiet hours unless the item starts before they end. */
async function notify(q: Q, items: Row[], words: { title: string; body: string; link: string }, actor: string, now: number): Promise<Note | null> {
  const audience = (await attendees(q)).filter((p) => items.some((i) => attends(i, p))).map((p) => `person:${p.id}`);
  if (!audience.length) return null;
  const morning = quietUntil(now), urgent = morning !== null && items.some((i) => +i.starts_at >= now && +i.starts_at <= morning);
  return (await postMessage(q, { ...words, audience, author: actor, urgent }, now, urgent ? null : morning)).note;
}

export function ocRoutes(db: Db, auth: Auth, push: Push): Route[] {
  async function checkpoints(): Promise<Checkpoint[]> {
    /* Meals and evenings have a gate too, but without a late limit nobody is late for them. */
    const all = (await db.query("SELECT * FROM agenda_items WHERE late_after_min IS NOT NULL OR kind IN ('meal','evening') ORDER BY starts_at")).rows;
    const buses = (await db.query("SELECT g.id, g.name, s.place, s.departs_at FROM groups g LEFT JOIN bus_state s ON s.group_id=g.id WHERE g.kind = ANY($1) ORDER BY g.id", [BUS_KINDS])).rows;
    const days = (await db.query("SELECT day FROM breakfast_days ORDER BY day")).rows;
    /* A morning meal on a day with breakfast orders uses the breakfast gate, which knows who ordered what. */
    const morning = (i: Row) => i.kind === "meal" && timeOf(+i.starts_at) < "10:00" && days.some((d) => d.day === dayOf(+i.starts_at));
    const items = all.filter((i) => !morning(i)), served = (day: string) => all.find((i) => morning(i) && dayOf(+i.starts_at) === day);
    return [
      { id: "arrival", label: "Arrival at the venue", place: null, startsAt: null, lateAt: null, closesAt: null, once: true },
      ...items.map((i) => ({ id: `session:${i.id}`, label: `${i.title}, ${timeOf(+i.starts_at)}`, place: i.place, startsAt: +i.starts_at, lateAt: i.late_after_min === null ? null : +i.starts_at + i.late_after_min * MIN, closesAt: +i.ends_at, once: true, ...(i.kind === "evening" ? { strict: true } : {}) })),
      ...buses.map((b) => ({ id: `bus:${b.id}`, label: `Boarding ${b.name}`, place: b.place, startsAt: b.departs_at ? +b.departs_at : null, lateAt: null, closesAt: null, once: true })),
      ...days.map((d) => { const m = served(d.day); return { id: `breakfast:${d.day}`, label: `Breakfast, day ${DAYS.findIndex((x) => x.date === d.day) + 1}`, place: m?.place ?? null, startsAt: m ? +m.starts_at : null, lateAt: null, closesAt: m ? +m.ends_at : null, once: true }; })
    ];
  }
  const find = async (id: string) => {
    const cp = (await checkpoints()).find((c) => c.id === id);
    if (!cp) throw new HttpError(404, "Unknown checkpoint.", "not_found");
    return cp;
  };

  /* Who is expected at a checkpoint, and a short note for the operator. */
  async function expectation(cp: string): Promise<(p: Attendee) => { expected: boolean; note: string | null }> {
    const [type, ref] = [cp.split(":")[0], cp.slice(cp.indexOf(":") + 1)];
    if (type === "session") {
      const items = (await db.query("SELECT * FROM agenda_items")).rows, item = items.find((i) => i.id === ref)!;
      return (p) => {
        if (attends(item, p)) return { expected: true, note: null };
        const other = items.find((i) => i.id !== ref && attends(i, p) && +i.starts_at < +item.ends_at && +i.ends_at > +item.starts_at);
        return { expected: false, note: other ? `Goes to ${other.place}: ${other.title}` : "Not on the list for this session" };
      };
    }
    if (type === "bus") {
      const names = new Map((await db.query("SELECT id, name FROM groups WHERE kind = ANY($1)", [BUS_KINDS])).rows.map((g) => [g.id, g.name]));
      return (p) => {
        if (p.words.includes(ref)) return { expected: true, note: null };
        const own = p.words.filter((w) => names.has(w)).map((w) => names.get(w));
        return { expected: false, note: own.length ? `Own bus: ${own.join(", ")}` : "No bus assigned" };
      };
    }
    if (type === "breakfast") {
      const orders = new Map((await db.query("SELECT participant_id, choice, released_at FROM breakfast_orders WHERE day=$1", [ref])).rows.map((o) => [o.participant_id, o]));
      return (p) => {
        const o = orders.get(p.id), c = o?.choice;
        if (!breakfastFor(p).includes(ref)) return { expected: false, note: "Breakfast not included today" };
        if (o?.released_at) return { expected: true, note: `${c}. This portion was given away, see what is left` };
        return c && c !== "skip" ? { expected: true, note: c } : { expected: false, note: c ? "Chose to skip" : "Did not order" };
      };
    }
    return () => ({ expected: true, note: null });
  }
  const doneAt = async (checkpoint: string) => new Map((await db.query("SELECT participant_id, at FROM checkins WHERE checkpoint=$1", [checkpoint])).rows.map((c) => [c.participant_id as string, +c.at]));

  async function shiftPlan(q: Q, body: Record<string, unknown>, lock: boolean) {
    const id = text(body.itemId, "itemId", 60), minutes = int(body.minutes, "minutes", -240, 240), following = body.following === true;
    const place = body.place ? text(body.place, "place", 120) : null;
    if (!minutes && !place) throw bad("Change the time or the place.");
    const all = (await q.query(`SELECT * FROM agenda_items ORDER BY starts_at, id${lock ? " FOR UPDATE" : ""}`)).rows;
    const base = all.find((i) => i.id === id);
    if (!base) throw new HttpError(404, "This session does not exist.", "not_found");
    const day = dayOf(+base.starts_at);
    const moved = !minutes ? [base] : all.filter((i) => i === base || (following && dayOf(+i.starts_at) === day && +i.starts_at >= +base.starts_at));
    const people = await attendees(q);
    const after = new Map(moved.map((i) => [i.id, { ...i, starts_at: new Date(+i.starts_at + minutes * MIN), ends_at: new Date(+i.ends_at + minutes * MIN), place: place && i === base ? place : i.place } as Row]));
    const affectedPeople = people.filter((p) => moved.some((i) => attends(i, p) || attends(after.get(i.id)!, p)));
    const warnings: string[] = [];
    for (const m of after.values()) {
      if (dayOf(+m.starts_at) !== day || dayOf(+m.ends_at) !== day) warnings.push(`${m.title} would leave the day.`);
      for (const o of all) {
        if (after.has(o.id) || +o.starts_at >= +m.ends_at || +o.ends_at <= +m.starts_at) continue;
        const was = moved.find((x) => x.id === m.id)!;
        if (+o.starts_at < +was.ends_at && +o.ends_at > +was.starts_at) continue;
        const both = people.filter((p) => attends(m, p) && attends(o, p)).length;
        if (both) warnings.push(`${m.title} now overlaps ${o.title} (${timeOf(+o.starts_at)}) for ${both} people.`);
      }
    }
    const reached = touches(moved.map((i) => ({ before: i, after: after.get(i.id)! })), all.map((i) => after.get(i.id) ?? i));
    return { base, moved, after, place, minutes, affected: affectedPeople.length, affectedPeople, warnings, touches: reached };
  }

  return [
    route("GET", "/oc/overview", async (r) => {
      /* Each screen needs the agenda and group data; personal data is added only for the duty that acts on it. */
      const who = await anyDuty(auth, r, ["people", "agenda", "messages", "stage", "logistics", "care", "admin"]);
      const has = (...d: Duty[]) => d.some((x) => who.duties.includes(x)), only = <T>(ok: boolean, rows: T[]) => (ok ? rows : []);
      const people = await attendees(db), arrived = (await db.query("SELECT count(*) AS n FROM checkins c JOIN participants p ON p.id=c.participant_id WHERE c.checkpoint='arrival' AND p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED')")).rows[0].n;
      const active = (await db.query("SELECT count(*) AS n FROM participants WHERE state IN ('ACTIVE','ARRIVED')")).rows[0].n;
      const items = (await db.query("SELECT * FROM agenda_items ORDER BY starts_at, id")).rows;
      const version = (await db.query("SELECT coalesce(max(version),0) AS v FROM agenda_versions")).rows[0].v;
      const history = (await db.query("SELECT version, author, reason, at FROM agenda_versions ORDER BY version DESC LIMIT 10")).rows;
      const breakfast = (await db.query(`SELECT d.day, d.closes_at, coalesce(json_object_agg(o.choice, o.n) FILTER (WHERE o.choice IS NOT NULL), '{}') AS totals
        FROM breakfast_days d LEFT JOIN (SELECT day, choice, count(*) AS n FROM breakfast_orders GROUP BY 1,2) o ON o.day=d.day GROUP BY d.day ORDER BY d.day`)).rows;
      const feedback = (await db.query("SELECT day, count(*) AS n, round(avg(energy),1)::float AS energy, round(avg(clarity),1)::float AS clarity, round(avg(value),1)::float AS value, coalesce(array_agg(change ORDER BY at DESC) FILTER (WHERE change IS NOT NULL), '{}') AS notes FROM feedback GROUP BY day ORDER BY day")).rows;
      const help = (await db.query("SELECT h.id, h.category, h.body, h.at, p.name, p.committee FROM help_requests h JOIN participants p ON p.id=h.participant_id WHERE h.answer IS NULL ORDER BY h.at")).rows;
      const conflicts = (await db.query("SELECT s.checkpoint, s.at, s.device, p.name, p.committee FROM scans s JOIN participants p ON p.id=s.participant_id WHERE s.conflict AND s.undone_at IS NULL ORDER BY s.at DESC LIMIT 50")).rows;
      const counts = new Map((await db.query("SELECT item_id, sum(count)::int AS n FROM track_counts GROUP BY 1")).rows.map((c) => [c.item_id, c.n as number]));
      return { body: {
        people: people.length, active, arrived, version, items: items.map((i) => ({ ...toItem(i, false), audience: i.audience, lateAfter: i.late_after_min, expected: people.filter((p) => attends(i, p)).length, counted: counts.get(i.id) ?? null })),
        history: history.map((h) => ({ ...h, at: +h.at })),
        breakfast: breakfast.map((b) => ({ day: b.day, closesAt: +b.closes_at, eligible: people.filter((p) => breakfastFor(p).includes(b.day)).length, totals: b.totals })),
        feedback: only(has("care", "admin"), feedback), help: only(has("care"), help).map((h) => ({ ...h, at: +h.at })), conflicts: only(has("people", "scan"), conflicts).map((c) => ({ ...c, at: +c.at })),
        groups: (await db.query(`SELECT g.id, g.kind, g.name, g.meta, g.capacity, (SELECT count(*) FROM group_members m JOIN participants p ON p.id=m.participant_id
          WHERE m.group_id=g.id AND p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED')) AS size FROM groups g ORDER BY g.kind, g.id`)).rows,
        log: only(has("admin"), (await db.query("SELECT actor, action, target, at FROM audit ORDER BY id DESC LIMIT 60")).rows).map((l) => ({ ...l, at: +l.at }))
      } };
    }),

    route("GET", "/oc/checkpoints", async (r) => {
      const { who, only } = await scanner(db, auth, r), decides = who.duties.includes("people") || who.duties.includes("admin");
      return { body: { checkpoints: (await checkpoints()).filter((c) => !only || only.includes(c.id)).map((c) => (c.strict ? { ...c, mayAdmit: decides } : c)) } };
    }),
    /* The scanner keeps this list for offline use, so it holds hashes instead of pass codes. */
    route("GET", "/oc/roster/:checkpoint", async (r) => {
      const { only } = await scanner(db, auth, r);
      ownOnly(only, r.params[0]);
      const checkpoint = await find(r.params[0]), expect = await expectation(checkpoint.id), done = await doneAt(checkpoint.id);
      const people = (await attendees(db)).map((p): RosterEntry => {
        const e = expect(p);
        return { id: p.id, name: p.name, committee: p.committee, passHash: sha(p.passToken), expected: e.expected, note: p.awayReason ? `Away: ${p.awayReason}` : e.note, doneAt: done.get(p.id) ?? null };
      });
      return { body: { checkpoint, people, at: r.now } };
    }),
    /* Repeating a batch is safe: a scan id is stored once, and the earliest check-in wins whatever the arrival order. One bad item never rejects the batch.
       A scan that was undone keeps its id, so a late delivery of it changes nothing. */
    route("POST", "/oc/scans", async (r) => {
      const { who, only } = await scanner(db, auth, r);
      if (!Array.isArray(r.body.scans) || !r.body.scans.length || r.body.scans.length > 200) throw bad("Send 1 to 200 scans.");
      const known = new Map((await checkpoints()).map((c) => [c.id, c])), people = new Map((await attendees(db)).map((p) => [p.id, p]));
      const evening = new Set((await db.query("SELECT id FROM agenda_items WHERE kind='evening'")).rows.map((i) => `session:${i.id}`));
      const override = who.duties.includes("people") || who.duties.includes("admin");
      const expects = new Map<string, Awaited<ReturnType<typeof expectation>>>();
      const results: { id: string; status: string; reason?: string; at?: number }[] = [];
      for (const s of r.body.scans as Row[]) {
        const rawId = typeof s?.id === "string" ? s.id : "";
        let id: string, when: number, device: string, reason: string | null;
        try {
          if (!s || typeof s !== "object") throw bad("Scan item must be an object.");
          id = uuid(s.id, "id");
          if (typeof s.at !== "number" || !Number.isInteger(s.at)) throw bad('"at" must be a whole number.');
          /* Clamp future phone clocks to server time BEFORE the range check. */
          when = Math.min(s.at, r.now);
          if (when < 0 || when > APP_CLOSES) throw bad(`"at" must be a whole number from 0 to ${APP_CLOSES}.`);
          device = text(s.device, "device", 60);
          reason = s.reason ? text(s.reason, "reason", 200) : null;
        } catch (e) {
          results.push({ id: rawId, status: "refused", reason: (e as Error).message });
          continue;
        }
        const cp = typeof s.checkpoint === "string" ? known.get(s.checkpoint) : undefined;
        if (!cp) { results.push({ id, status: "refused", reason: "Unknown checkpoint." }); continue; }
        if (only && !only.includes(cp.id)) { results.push({ id, status: "refused", reason: "You may scan only for your own bus." }); continue; }
        const person = typeof s.personId === "string" ? people.get(s.personId) : undefined;
        if (!person) { results.push({ id, status: "refused", reason: "Unknown person." }); continue; }
        if (!expects.has(cp.id)) expects.set(cp.id, await expectation(cp.id));
        const { expected } = expects.get(cp.id)!(person);
        results.push(await db.tx(async (q) => {
          await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${cp.id}|${person.id}`]);
          if ((await q.query("SELECT 1 FROM scans WHERE id=$1", [id])).rowCount) return { id, status: "stored" };
          const prev = (await q.query("SELECT at, device FROM checkins WHERE checkpoint=$1 AND participant_id=$2", [cp.id, person.id])).rows[0];
          const verdict = judge(cp, { expected, doneAt: prev ? +prev.at : null }, when);
          /* At an evening event somebody who is not on the list needs a reason from the people or admin duty. */
          const admit = expected || (!!reason && (!evening.has(cp.id) || override));
          const conflict = !!prev && cp.id.startsWith("breakfast:") && prev.device !== device;
          await q.query("INSERT INTO scans (id, checkpoint, participant_id, at, verdict, conflict, device, operator, reason, received_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            [id, cp.id, person.id, new Date(when), verdict, conflict, device, who.actor, reason, new Date(r.now)]);
          if (admit) {
            await q.query(`INSERT INTO checkins (checkpoint, participant_id, at, late, device) VALUES ($1,$2,$3,$4,$5)
              ON CONFLICT (checkpoint, participant_id) DO UPDATE SET at=excluded.at, late=excluded.late, device=excluded.device WHERE excluded.at < checkins.at`,
              [cp.id, person.id, new Date(when), cp.lateAt !== null && when > cp.lateAt, device]);
            if (cp.id === "arrival") await q.query("UPDATE participants SET state='ARRIVED', away_reason=NULL WHERE id=$1 AND state IN ('READY','INVITED','ACTIVE','ARRIVED')", [person.id]);
          }
          if (reason) await audit(q, who.actor, admit ? "manual_check_in" : "check_in_refused", person.id, r.now, { checkpoint: cp.id, reason });
          return { id, status: conflict ? "conflict" : admit ? "stored" : "not_admitted" };
        }));
      }
      return { body: { results } };
    }),
    route("GET", "/oc/attendance/:checkpoint", async (r) => {
      await auth.duty(r, "scan");
      const cp = await find(r.params[0]), expect = await expectation(cp.id), done = await doneAt(cp.id);
      const expected = (await attendees(db)).filter((p) => expect(p).expected);
      const isLate = (atMs: number) => cp.lateAt !== null && atMs > cp.lateAt;
      return { body: {
        checkpoint: cp, expected: expected.length,
        onTime: expected.filter((p) => done.has(p.id) && !isLate(done.get(p.id)!)).length,
        late: expected.filter((p) => done.has(p.id) && isLate(done.get(p.id)!)).length,
        missing: expected.filter((p) => !done.has(p.id) && !p.awayReason).map((p) => ({ id: p.id, name: p.name, committee: p.committee })),
        away: expected.filter((p) => !done.has(p.id) && p.awayReason).map((p) => ({ id: p.id, name: p.name, committee: p.committee, note: p.awayReason }))
      } };
    }),

    route("POST", "/oc/agenda/preview", async (r) => {
      await auth.duty(r, "agenda");
      const s = await shiftPlan(db, r.body, false);
      return { body: { affected: s.affected, warnings: s.warnings, touches: s.touches, items: s.moved.map((i) => ({ id: i.id, title: i.title, from: +i.starts_at, to: +s.after.get(i.id)!.starts_at, place: s.after.get(i.id)!.place })) } };
    }),
    route("POST", "/oc/agenda/publish", async (r) => {
      const who = await auth.duty(r, "agenda"), reason = text(r.body.reason, "reason", 160, 3), seen = int(r.body.version, "version", 0, 1_000_000);
      let note: Note | null = null;
      const body = await db.tx(async (q) => {
        const cur = await lockAgenda(q, seen);
        const s = await shiftPlan(q, r.body, true), vendor = vendorFor(s.touches, r.body.vendor);
        await snapshot(q, cur + 1, who.actor, reason, r.now);
        for (const i of s.moved) {
          const n = s.after.get(i.id)!;
          await q.query("UPDATE agenda_items SET starts_at=$2, ends_at=$3, place=$4, old_starts_at=$5, old_place=$6, change_reason=$7, changed_at=$8 WHERE id=$1",
            [i.id, n.starts_at, n.ends_at, n.place, s.minutes ? i.starts_at : null, n.place !== i.place ? i.place : null, reason, new Date(r.now)]);
        }
        const start = timeOf(+s.after.get(s.base.id)!.starts_at), where = s.after.get(s.base.id)!.place;
        const more = s.moved.length > 1 ? ` The ${s.moved.length - 1} items after it move too.` : "";
        note = await notify(q, [...s.moved, ...s.after.values()], { title: `${s.base.title}: ${start}`, body: `Now at ${start}, ${where}. ${reason}.${more}`.replace("..", "."), link: `/agenda/${s.base.id}` }, who.actor, r.now);
        await audit(q, who.actor, "agenda_publish", s.base.id, r.now, { version: cur + 1, minutes: s.minutes, place: s.place, items: s.moved.length, vendor });
        return { version: cur + 1, affected: s.affected, touches: s.touches };
      });
      if (note) push.send(note);
      return { body };
    }),
    /* Brings back the agenda as it was just before the given version. Columns added after that snapshot keep their present values. */
    route("POST", "/oc/agenda/rollback", async (r) => {
      const who = await auth.duty(r, "agenda"), target = int(r.body.version, "version", 1, 1_000_000), seen = int(r.body.current, "current", 1, 1_000_000);
      let note: Note | null = null;
      const body = await db.tx(async (q) => {
        const cur = await lockAgenda(q, seen);
        const old = (await q.query("SELECT snapshot FROM agenda_versions WHERE version=$1", [target])).rows[0];
        if (!old) throw new HttpError(404, "Not found.", "not_found");
        const beforeItems = (await q.query("SELECT * FROM agenda_items")).rows;
        await snapshot(q, cur + 1, who.actor, `Undo change ${target}`, r.now);
        const snap: Row[] = Array.isArray(old.snapshot) ? old.snapshot : [];
        const columns = (await q.query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='agenda_items' ORDER BY ordinal_position")).rows.map((x) => x.c as string);
        const have = new Set(beforeItems.map((i) => i.id as string));
        await q.query("DELETE FROM agenda_items WHERE id <> ALL($1)", [snap.map((i) => i.id)]);
        for (const row of snap) {
          if (have.has(row.id)) await q.query(`UPDATE agenda_items a SET (${columns.join(",")}) = (SELECT ${columns.map((c) => `x.${c}`).join(",")} FROM jsonb_populate_record(a, $2::jsonb) x) WHERE a.id=$1`, [row.id, JSON.stringify(row)]);
          else {
            const own = columns.filter((c) => c in row).join(",");
            await q.query(`INSERT INTO agenda_items (${own}) SELECT ${own} FROM jsonb_populate_record(NULL::agenda_items, $1::jsonb)`, [JSON.stringify(row)]);
          }
        }
        const afterItems = (await q.query("SELECT * FROM agenda_items")).rows;
        const byId = (rows: Row[]) => new Map(rows.map((x) => [x.id as string, x]));
        const bMap = byId(beforeItems), aMap = byId(afterItems);
        const changed: Row[] = [];
        for (const id of new Set([...bMap.keys(), ...aMap.keys()])) {
          const a = aMap.get(id), b = bMap.get(id);
          if (!a || !b || +a.starts_at !== +b.starts_at || +a.ends_at !== +b.ends_at || a.place !== b.place || JSON.stringify(a.audience) !== JSON.stringify(b.audience)) changed.push(...[a, b].filter((x): x is Row => !!x));
        }
        note = await notify(q, changed, { title: "Agenda restored", body: "An earlier change was undone. Please check your agenda.", link: "/agenda" }, who.actor, r.now);
        await audit(q, who.actor, "agenda_rollback", String(target), r.now, { version: cur + 1 });
        return { version: cur + 1 };
      });
      if (note) push.send(note);
      return { body };
    }),

    /* Adds a session or edits its content. With notify it also tells the people concerned. */
    route("PUT", "/oc/agenda/items/:id", async (r) => {
      const who = await auth.duty(r, "agenda"), seen = int(r.body.version, "version", 0, 1_000_000), tell = r.body.notify === true;
      const reason = tell ? text(r.body.reason, "reason", 160, 3) : null;
      const item = await readItem(db, r.body, r.params[0]);
      let note: Note | null = null;
      const body = await db.tx(async (q) => {
        const cur = await lockAgenda(q, seen);
        const all = (await q.query("SELECT * FROM agenda_items")).rows, before = all.find((i) => i.id === item.id) ?? null;
        const reached = touches([{ before, after: item }], all), vendor = tell ? vendorFor(reached, r.body.vendor) : null;
        await snapshot(q, cur + 1, who.actor, reason ?? `Edit: ${item.title}`, r.now);
        await upsert(q, item);
        if (tell) {
          if (before) await q.query("UPDATE agenda_items SET old_starts_at=$2, old_place=$3, change_reason=$4, changed_at=$5 WHERE id=$1",
            [item.id, +before.starts_at !== +item.starts_at ? before.starts_at : null, before.place !== item.place ? before.place : null, reason, new Date(r.now)]);
          note = await notify(q, before ? [before, item] : [item], { title: `${item.title}: ${timeOf(+item.starts_at)}`, body: `${timeOf(+item.starts_at)}, ${item.place}. ${reason}.`.replace("..", "."), link: `/agenda/${item.id}` }, who.actor, r.now);
        }
        await audit(q, who.actor, "agenda_edit", item.id, r.now, { version: cur + 1, notify: tell, vendor });
        return { version: cur + 1, touches: reached };
      });
      if (note) push.send(note);
      return { body };
    }),
    route("DELETE", "/oc/agenda/items/:id", async (r) => {
      const who = await auth.duty(r, "agenda"), seen = int(r.body.version, "version", 0, 1_000_000), reason = text(r.body.reason, "reason", 160, 3), id = r.params[0];
      return { body: await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:agenda'))");
        const cur = (await q.query("SELECT coalesce(max(version),0) AS v FROM agenda_versions")).rows[0].v as number;
        if (!(await q.query("SELECT 1 FROM agenda_items WHERE id=$1", [id])).rowCount) return { version: cur };
        await lockAgenda(q, seen);
        await snapshot(q, cur + 1, who.actor, reason, r.now);
        await q.query("DELETE FROM agenda_items WHERE id=$1", [id]);
        await audit(q, who.actor, "agenda_delete", id, r.now, { version: cur + 1, reason });
        return { version: cur + 1 };
      }) };
    }),
    /* The whole agenda at once: items that are not in the list are removed. Nothing is announced unless notify is true. */
    route("POST", "/oc/agenda/import", async (r) => {
      const who = await auth.duty(r, "agenda"), seen = int(r.body.version, "version", 0, 1_000_000), tell = r.body.notify === true;
      if (!Array.isArray(r.body.items) || !r.body.items.length || r.body.items.length > 300) throw bad("Send 1 to 300 sessions.");
      const reason = tell ? text(r.body.reason, "reason", 160, 3) : "Agenda import";
      const items: ItemRow[] = [], errors: ImportError[] = [], ids = new Set<string>();
      for (const [n, raw] of (r.body.items as Record<string, unknown>[]).entries()) {
        try {
          if (!raw || typeof raw !== "object") throw bad("Row must be an object.");
          const item = await readItem(db, raw, text(raw.id, "id", 60));
          if (ids.has(item.id)) throw bad("The same id is used twice.");
          ids.add(item.id);
          items.push(item);
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          errors.push({ row: n + 1, reason: e.message });
        }
      }
      if (errors.length) return { status: 400, body: { error: "import_invalid", message: "Import has row errors.", errors } };
      let note: Note | null = null;
      const out = await db.tx(async (q) => {
        const cur = await lockAgenda(q, seen);
        const all = (await q.query("SELECT * FROM agenda_items ORDER BY starts_at, id")).rows, old = new Map(all.map((i) => [i.id as string, i]));
        const added = items.filter((i) => !old.has(i.id)), removed = all.filter((i) => !ids.has(i.id));
        const changed = items.filter((i) => old.has(i.id) && changedFields(old.get(i.id)!, i).length);
        const diff: AgendaDiff = { added: added.map((i) => i.id), removed: removed.map((i) => i.id as string), changed: changed.map((i) => ({ id: i.id, title: i.title, fields: changedFields(old.get(i.id)!, i) })) };
        const changes = [...added.map((i) => ({ before: null, after: i as Row })), ...removed.map((i) => ({ before: i, after: null })), ...changed.map((i) => ({ before: old.get(i.id)!, after: i as Row }))];
        const reached = touches(changes, items);
        const people = await attendees(q), warnings: string[] = [], fresh = new Set([...added, ...changed].map((i) => i.id));
        /* Only overlaps this change can have caused; the others are on the Now screen already. */
        for (const [n, a] of items.entries()) for (const b of items.slice(n + 1)) {
          if ((!fresh.has(a.id) && !fresh.has(b.id)) || +a.starts_at >= +b.ends_at || +a.ends_at <= +b.starts_at) continue;
          const both = people.filter((p) => attends(a, p) && attends(b, p)).length;
          if (both && warnings.length < 50) warnings.push(`${a.title} overlaps ${b.title} for ${both} ${both === 1 ? "person" : "people"}.`);
        }
        if (r.body.preview === true) return { diff, warnings, touches: reached };
        if (!changes.length) return { version: cur };
        const vendor = tell ? vendorFor(reached, r.body.vendor) : null;
        await snapshot(q, cur + 1, who.actor, reason, r.now);
        await q.query("DELETE FROM agenda_items WHERE id <> ALL($1)", [[...ids]]);
        for (const i of [...added, ...changed]) await upsert(q, i);
        if (tell) note = await notify(q, changes.flatMap((c) => [c.before, c.after]).filter((x): x is Row => !!x), { title: "Agenda updated", body: `${reason}. Please check your agenda.`.replace("..", "."), link: "/agenda" }, who.actor, r.now);
        await audit(q, who.actor, "agenda_import", "", r.now, { version: cur + 1, added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length, vendor });
        return { version: cur + 1 };
      });
      if (note) push.send(note);
      return { body: out };
    })
  ];
}
