/* One person: look up, add by hand, correct, withdraw, mark presence, grant exceptions. */
import type { Db, Q, Row } from "../platform/db.ts";
import { newToken, type Auth } from "../platform/auth.ts";
import { bad, HttpError, route, text, uuid, type Route } from "../platform/http.ts";
import { brief, breakfastFor, exceptionsOf, presenceOf } from "./audience.ts";
import { buddiesOf, toTravel } from "./travel.ts";
import { anyDuty, audit } from "./oc.ts";
import { DAYS, dayOf, timeOf } from "../../../shared/conference.ts";
import type { PersonDetail, Presence } from "../../../shared/oc.ts";

const KINDS = ["delegate", "idg", "night", "faci", "oc"];
const DAY_LIST = DAYS.map((d) => d.date as string);

const person = async (q: Q, id: string, lock = false): Promise<Row> => {
  const p = (await q.query(`SELECT * FROM participants WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [id])).rows[0];
  if (!p || p.erased) throw new HttpError(404, "Not found.", "not_found");
  return p;
};
const kindOf = (v: unknown) => { if (!KINDS.includes(v as string)) throw bad("Unknown kind."); return v as string; };
const halfOf = (v: unknown) => { if (v === undefined || v === null || v === "") return null; if (v !== "half1" && v !== "half2") throw bad("Unknown half."); return v; };
const emailOf = (v: unknown) => { const s = text(v, "email", 254, 3).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad("This is not an e-mail address."); return s; };
/* Night guests may share an address with another person; everybody else signs in with their own. */
async function freeEmail(q: Q, email: string, kind: string, self: string) {
  if (kind !== "night" && (await q.query("SELECT 1 FROM participants WHERE lower(email)=$1 AND id<>$2 AND state<>'WITHDRAWN' AND kind<>'night'", [email, self])).rowCount) throw new HttpError(409, "Somebody else already uses this e-mail.", "email_taken");
}

/* Sets the arrival state of somebody who is at the venue again. */
const baseState = async (q: Q, id: string) => ((await q.query("SELECT 1 FROM sessions WHERE participant_id=$1 LIMIT 1", [id])).rowCount ? "ACTIVE" : "READY");

export async function setPresence(q: Q, p: Row, state: Presence, reason: string | null, actor: string, now: number): Promise<boolean> {
  if (p.state === "WITHDRAWN") throw new HttpError(409, "This person was withdrawn. Restore them first.", "withdrawn");
  const was = presenceOf(p);
  if (was === state && (state !== "away" || p.away_reason === reason)) return false;
  if (!reason && (state === "away" || (state !== "left" && (was === "left" || was === "away")))) throw bad("Give a reason.");
  if (state === "left") await q.query("UPDATE participants SET state='LEFT', left_at=$2, away_reason=NULL WHERE id=$1", [p.id, new Date(now)]);
  else if (state === "here") {
    await q.query("UPDATE participants SET state='ARRIVED', left_at=NULL, away_reason=NULL WHERE id=$1", [p.id]);
    await q.query("INSERT INTO checkins (checkpoint, participant_id, at, late, device) VALUES ('arrival',$1,$2,false,'desk') ON CONFLICT DO NOTHING", [p.id, new Date(now)]);
  } else if (state === "expected") {
    await q.query("DELETE FROM checkins WHERE checkpoint='arrival' AND participant_id=$1", [p.id]);
    await q.query("UPDATE participants SET state=$2, left_at=NULL, away_reason=NULL WHERE id=$1", [p.id, await baseState(q, p.id)]);
  } else {
    const next = p.state === "LEFT" || p.state === "DEPARTED" ? await baseState(q, p.id) : p.state;
    await q.query("UPDATE participants SET state=$2, left_at=NULL, away_reason=$3 WHERE id=$1", [p.id, next, reason]);
  }
  await audit(q, actor, "presence", p.id, now, { from: was, to: state, reason });
  return true;
}

export function peopleRoutes(db: Db, auth: Auth): Route[] {
  async function detail(id: string, now: number): Promise<PersonDetail> {
    const p = await person(db, id);
    const [groups, checkins, orders, days, exceptions, help, log, session, ex, trip, buddies] = await Promise.all([
      db.query("SELECT g.id, g.kind, g.name, g.meta, m.leader FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.participant_id=$1 ORDER BY g.kind, g.id", [id]),
      db.query(`SELECT c.checkpoint, c.at, c.late, a.title, a.starts_at, g.name AS bus FROM checkins c LEFT JOIN agenda_items a ON c.checkpoint='session:' || a.id
        LEFT JOIN groups g ON c.checkpoint='bus:' || g.id WHERE c.participant_id=$1 ORDER BY c.at`, [id]),
      db.query("SELECT day, choice FROM breakfast_orders WHERE participant_id=$1", [id]),
      db.query("SELECT day FROM breakfast_days ORDER BY day"),
      db.query("SELECT id, kind, day, allow, reason, by FROM stay_exceptions WHERE participant_id=$1 AND removed_at IS NULL ORDER BY day, kind", [id]),
      db.query("SELECT count(*) AS n FROM help_requests WHERE participant_id=$1 AND answer IS NULL", [id]),
      db.query("SELECT actor, action, at FROM audit WHERE target=$1 ORDER BY id DESC LIMIT 30", [id]),
      db.query("SELECT 1 FROM sessions WHERE participant_id=$1 AND expires_at > $2 LIMIT 1", [id, new Date(now)]),
      exceptionsOf(db, [id]), db.query("SELECT * FROM travel WHERE participant_id=$1", [id]), buddiesOf(db, id)
    ]);
    const choice = new Map(orders.rows.map((o) => [o.day, o.choice])), eligible = breakfastFor({ kind: p.kind, half: p.half, ex: ex.get(id) });
    const at = new Map(checkins.rows.map((c) => [c.checkpoint, +c.at]));
    const label = (c: Row) => c.checkpoint === "arrival" ? "Arrival at the venue" : c.title ? `${c.title}, ${timeOf(+c.starts_at)}`
      : c.bus ? `Boarding ${c.bus}` : c.checkpoint.startsWith("breakfast:") ? `Breakfast, ${dayOf(Date.parse(`${c.checkpoint.slice(10)}T12:00:00+07:00`))}` : c.checkpoint;
    return {
      ...brief(p), email: p.email, country: p.country, state: p.state, manual: p.source_code === null, signedIn: !!session.rowCount,
      arrivedAt: at.get("arrival") ?? null, leftAt: p.left_at ? +p.left_at : null,
      groups: groups.rows.map((g) => ({ id: g.id, kind: g.kind, name: g.name, leader: g.leader, meta: g.meta })),
      checkins: checkins.rows.map((c) => ({ checkpoint: c.checkpoint, label: label(c), at: +c.at, late: c.late })),
      breakfast: days.rows.filter((d) => eligible.includes(d.day)).map((d) => ({ day: d.day, choice: choice.get(d.day) ?? null, collected: at.has(`breakfast:${d.day}`) })),
      exceptions: exceptions.rows as PersonDetail["exceptions"], openHelp: help.rows[0].n, travel: toTravel(trip.rows[0]), buddies, log: log.rows.map((l) => ({ actor: l.actor, action: l.action, at: +l.at }))
    };
  }
  /* A locked change to one person by somebody with the duty "people". */
  const change = (id: string, run: (q: Q, p: Row) => Promise<void>) => db.tx(async (q) => {
    /* The same lock as the website sync, so it does not overwrite what is being corrected. */
    await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
    await run(q, await person(q, id, true));
  });
  /* People with duties can only be renamed, re-typed or removed by an admin, or the duty "people" could take their account over. */
  const guard = (duties: string[], target: Row) => {
    if (target.duties.length && !duties.includes("admin")) throw new HttpError(403, "Only an admin can do this to somebody with duties.", "forbidden");
  };

  return [
    /* Before /oc/people/:id, which would otherwise take "find" for an id. */
    route("GET", "/oc/people/find", async (r) => {
      await anyDuty(auth, r, ["people", "scan", "merch"]);
      const pass = text(r.query.get("pass"), "pass", 100);
      const p = (await db.query("SELECT * FROM participants WHERE pass_token=$1 AND state<>'WITHDRAWN' AND NOT erased", [pass])).rows[0];
      if (!p) throw new HttpError(404, "This pass is not valid.", "not_found");
      return { body: { person: brief(p) } };
    }),
    route("GET", "/oc/people/:id", async (r) => {
      await auth.duty(r, "people");
      return { body: await detail(uuid(r.params[0], "id"), r.now) };
    }),
    route("POST", "/oc/people", async (r) => {
      const who = await auth.duty(r, "people"), b = r.body, id = uuid(b.id, "id"), reason = text(b.reason, "reason", 200, 3);
      const email = emailOf(b.email), kind = kindOf(b.kind);
      const v = [id, text(b.name, "name", 120), email, text(b.committee, "committee", 80), b.country ? text(b.country, "country", 60) : null, kind, halfOf(b.half), b.diet ? text(b.diet, "diet", 200) : null];
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
        if ((await q.query("SELECT 1 FROM participants WHERE id=$1", [id])).rowCount) return;
        await freeEmail(q, email, kind, id);
        await q.query("INSERT INTO participants (id,name,email,committee,country,kind,half,diet,pass_token,hello_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [...v, newToken(), newToken()]);
        await audit(q, who.actor, "person_add", id, r.now, { reason });
      });
      return { body: { id } };
    }),
    route("PATCH", "/oc/people/:id", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), b = r.body, reason = text(b.reason, "reason", 200, 3);
      const set: Record<string, unknown> = {};
      if (b.name !== undefined) set.name = text(b.name, "name", 120);
      if (b.email !== undefined) set.email = emailOf(b.email);
      if (b.committee !== undefined) set.committee = text(b.committee, "committee", 80);
      if (b.country !== undefined) set.country = b.country ? text(b.country, "country", 60) : null;
      if (b.diet !== undefined) set.diet = b.diet ? text(b.diet, "diet", 200) : null;
      if (b.half !== undefined) set.half = halfOf(b.half);
      if (b.kind !== undefined) set.kind = kindOf(b.kind);
      await change(id, async (q, p) => {
        const fields = Object.keys(set).filter((k) => set[k] !== p[k]);
        if (!fields.length) return;
        if (fields.some((f) => f === "name" || f === "email")) {
          if (p.source_code !== null) throw new HttpError(409, "Name and e-mail of this person come from the website. Change them there.", "from_website");
          guard(who.duties, p);
        }
        if (fields.includes("kind")) guard(who.duties, p);
        if (fields.includes("email") || fields.includes("kind")) await freeEmail(q, (set.email as string) ?? p.email.toLowerCase(), (set.kind as string) ?? p.kind, id);
        const edited = [...new Set([...p.edited, ...fields])];
        await q.query(`UPDATE participants SET ${fields.map((f, i) => `${f}=$${i + 3}`).join(", ")}, edited=$2 WHERE id=$1`, [id, edited, ...fields.map((f) => set[f])]);
        /* The log names the fields, not their values: diet can be health data. */
        await audit(q, who.actor, "person_edit", id, r.now, { fields, reason });
      });
      return { body: { ok: true } };
    }),
    /* Withdrawn people keep their group rows, which every count ignores, so that a restore gives the places back. */
    route("POST", "/oc/people/:id/withdraw", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), reason = text(r.body.reason, "reason", 200, 3);
      await change(id, async (q, p) => {
        if (p.state === "WITHDRAWN" && p.manual_withdrawal) return;
        guard(who.duties, p);
        await q.query("UPDATE participants SET state='WITHDRAWN', manual_withdrawal=true WHERE id=$1", [id]);
        await q.query("DELETE FROM sessions WHERE participant_id=$1", [id]);
        await q.query("DELETE FROM push_subscriptions WHERE participant_id=$1", [id]);
        await audit(q, who.actor, "person_withdraw", id, r.now, { reason });
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/people/:id/restore", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), reason = text(r.body.reason, "reason", 200, 3);
      await change(id, async (q, p) => {
        if (p.state !== "WITHDRAWN") return;
        await freeEmail(q, p.email.toLowerCase(), p.kind, id);
        const arrived = (await q.query("SELECT 1 FROM checkins WHERE checkpoint='arrival' AND participant_id=$1", [id])).rowCount;
        await q.query("UPDATE participants SET state=$2, manual_withdrawal=false, left_at=NULL, away_reason=NULL WHERE id=$1", [id, arrived ? "ARRIVED" : "READY"]);
        await audit(q, who.actor, "person_restore", id, r.now, { reason });
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/people/:id/replace-qr", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), reason = text(r.body.reason, "reason", 200, 3);
      await change(id, async (q) => {
        await q.query("UPDATE participants SET pass_token=$2 WHERE id=$1", [id, newToken()]);
        await audit(q, who.actor, "replace_qr", id, r.now, { reason });
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/people/:id/presence", async (r) => {
      const who = await anyDuty(auth, r, ["people", "scan"]), id = uuid(r.params[0], "id"), state = r.body.state as Presence;
      if (!["expected", "here", "away", "left"].includes(state)) throw bad("Unknown presence.");
      const reason = r.body.reason ? text(r.body.reason, "reason", 200, 3) : null;
      await change(id, async (q, p) => { await setPresence(q, p, state, reason, who.actor, r.now); });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/people/:id/exceptions", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), b = r.body, eid = uuid(b.id, "id");
      const kind = b.kind, day = b.day as string;
      if (kind !== "stay" && kind !== "breakfast") throw bad("Unknown kind of exception.");
      if (!DAY_LIST.includes(day)) throw bad("This is not a conference day.");
      if (typeof b.allow !== "boolean") throw bad('"allow" must be true or false.');
      const reason = text(b.reason, "reason", 200, 3);
      await change(id, async (q) => {
        if ((await q.query("SELECT 1 FROM stay_exceptions WHERE id=$1", [eid])).rowCount) return;
        /* One live exception for a person, kind and day: the newer one replaces the older. */
        await q.query("UPDATE stay_exceptions SET removed_at=$4 WHERE participant_id=$1 AND kind=$2 AND day=$3 AND removed_at IS NULL", [id, kind, day, new Date(r.now)]);
        await q.query("INSERT INTO stay_exceptions (id,participant_id,kind,day,allow,reason,by,at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [eid, id, kind, day, b.allow, reason, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "exception_add", id, r.now, { kind, day, allow: b.allow, reason });
      });
      return { body: { id: eid } };
    }),
    route("DELETE", "/oc/people/:id/exceptions/:exceptionId", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), eid = uuid(r.params[1], "exceptionId");
      await change(id, async (q) => {
        if ((await q.query("UPDATE stay_exceptions SET removed_at=$3 WHERE id=$1 AND participant_id=$2 AND removed_at IS NULL", [eid, id, new Date(r.now)])).rowCount) await audit(q, who.actor, "exception_remove", id, r.now, { exception: eid });
      });
      return { body: { ok: true } };
    })
  ];
}
