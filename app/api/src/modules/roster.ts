/* Buses, moving people between groups, and the OC roster of shifts. */
import type { Db, Q, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { attendees, attends, GONE, presenceOf } from "./audience.ts";
import { travelMap } from "./travel.ts";
import { audit, BUS_KINDS, leads, ocMember } from "./oc.ts";
import { APP_CLOSES, dayOf, quietUntil, timeOf } from "../../../shared/conference.ts";
import type { Bus, BusState, MyShift, Shift } from "../../../shared/oc.ts";

const STATES: BusState[] = ["planned", "boarding", "departed", "arrived", "cancelled"];
const ms = (v: Date | null) => (v ? +v : null);

export async function buses(q: Q): Promise<Bus[]> {
  const list = (await q.query(`SELECT g.id, g.kind, g.name, g.capacity, s.* FROM groups g LEFT JOIN bus_state s ON s.group_id=g.id WHERE g.kind = ANY($1) ORDER BY g.kind, g.name, g.id`, [BUS_KINDS])).rows;
  const members = (await q.query(`SELECT m.group_id, m.leader, p.id, p.name, p.committee, p.kind, p.state, p.away_reason,
    EXISTS (SELECT 1 FROM checkins c WHERE c.checkpoint='bus:' || m.group_id AND c.participant_id=p.id) AS boarded
    FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id WHERE g.kind = ANY($1) AND p.state <> ALL($2) ORDER BY p.name, p.id`, [BUS_KINDS, GONE])).rows, trips = await travelMap(q);
  return list.map((g): Bus => {
    const own = members.filter((m) => m.group_id === g.id);
    return {
      id: g.id, kind: g.kind, name: g.name, capacity: g.capacity, departsAt: ms(g.departs_at), place: g.place, plate: g.plate, state: g.state ?? "planned", note: g.note,
      leaders: own.filter((m) => m.leader || m.kind === "faci").map((m) => ({ id: m.id, name: m.name })),
      expected: own.length, boarded: own.filter((m) => m.boarded).length,
      report: g.report_at ? { count: g.report_count, note: g.report_note, by: g.report_by, at: +g.report_at } : null,
      missing: own.filter((m) => !m.boarded && presenceOf(m) !== "away").map((m) => ({ id: m.id, name: m.name, committee: m.committee })),
      people: own.map((m) => ({ id: m.id, name: m.name, committee: m.committee, ...(g.kind === "bus_return" ? { flightAt: trips.get(m.id)?.leavesAt ?? null } : {}) }))
    };
  });
}

const group = async (q: Q, id: string) => {
  const g = (await q.query("SELECT * FROM groups WHERE id=$1", [id])).rows[0];
  if (!g) throw new HttpError(404, "This group does not exist.", "not_found");
  return g;
};

export type ShiftRow = { station: string; place: string; role: string; startsAt: number; endsAt: number; brief: string; personId: string | null; backupId: string | null };
const when = (v: unknown, field: string) => int(typeof v === "string" ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(" ", "T")}+07:00`) : v, field, 0, APP_CLOSES);
export function readShift(b: Record<string, unknown>): ShiftRow {
  const s = {
    station: text(b.station, "station", 80), place: text(b.place, "place", 120), role: text(b.role, "role", 80), startsAt: when(b.startsAt, "startsAt"), endsAt: when(b.endsAt, "endsAt"),
    brief: b.brief ? text(b.brief, "brief", 1000) : "", personId: b.personId ? uuid(b.personId, "personId") : null, backupId: b.backupId ? uuid(b.backupId, "backupId") : null
  };
  if (s.endsAt <= s.startsAt) throw bad("A shift must end after it starts.");
  return s;
}
export const staff = async (q: Q, id: string | null) => {
  if (id && !(await q.query("SELECT 1 FROM participants WHERE id=$1 AND kind IN ('oc','faci') AND state <> ALL($2)", [id, GONE])).rowCount) throw bad("A shift can only go to an OC member or a facilitator.");
};
/* One person cannot be at two stations at once. Call under the lock "app:shifts". */
export async function free(q: Q, id: string, s: ShiftRow) {
  if (!s.personId) return;
  const other = (await q.query("SELECT station, starts_at FROM shifts WHERE person_id=$1 AND id<>$2 AND starts_at < $4 AND ends_at > $3 LIMIT 1", [s.personId, id, new Date(s.startsAt), new Date(s.endsAt)])).rows[0];
  if (other) throw new HttpError(409, `This person already has a shift at ${other.station} from ${timeOf(+other.starts_at)} on ${dayOf(+other.starts_at)}.`, "overlap");
}
/* A new start time or person gets a new reminder. */
export const save = (q: Q, id: string, s: ShiftRow) => q.query(`INSERT INTO shifts (id,station,place,role,starts_at,ends_at,brief,person_id,backup_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  ON CONFLICT (id) DO UPDATE SET station=$2, place=$3, role=$4, starts_at=$5, ends_at=$6, brief=$7, person_id=$8, backup_id=$9,
  reminded_at = CASE WHEN shifts.starts_at=$5 AND shifts.person_id IS NOT DISTINCT FROM $8 THEN shifts.reminded_at END`,
  [id, s.station, s.place, s.role, new Date(s.startsAt), new Date(s.endsAt), s.brief, s.personId, s.backupId]);

const SHIFTS = `SELECT s.*, p.name AS person, b.name AS backup FROM shifts s LEFT JOIN participants p ON p.id=s.person_id LEFT JOIN participants b ON b.id=s.backup_id`;
const toShift = (s: Row): Shift => ({ id: s.id, station: s.station, place: s.place, role: s.role, startsAt: +s.starts_at, endsAt: +s.ends_at, brief: s.brief, personId: s.person_id, person: s.person, backupId: s.backup_id, backup: s.backup });

export function rosterRoutes(db: Db, auth: Auth, push: Push): Route[] {
  return [
    route("GET", "/oc/buses", async (r) => {
      const who = await auth.who(r);
      if (!who.duties.includes("scan")) await auth.duty(r, "logistics");
      return { body: { buses: await buses(db) } };
    }),
    route("POST", "/oc/buses/:id", async (r) => {
      const who = await auth.duty(r, "logistics"), b = r.body, id = r.params[0];
      const set: [string, unknown][] = [];
      if (b.state !== undefined) { if (!STATES.includes(b.state as BusState)) throw bad("Unknown state."); set.push(["state", b.state]); }
      if (b.departsAt !== undefined) set.push(["departs_at", b.departsAt === null ? null : new Date(int(b.departsAt, "departsAt", 0, APP_CLOSES))]);
      for (const [key, max] of [["place", 120], ["plate", 20], ["note", 300]] as const) if (b[key] !== undefined) set.push([key, b[key] ? text(b[key], key, max) : null]);
      if (!set.length) throw bad("Nothing to change.");
      const before = await db.tx(async (q) => {
        const g = await group(q, id);
        if (!BUS_KINDS.includes(g.kind)) throw bad("This is not a bus.");
        await q.query("INSERT INTO bus_state (group_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
        const row = (await q.query("SELECT * FROM bus_state WHERE group_id=$1 FOR UPDATE", [id])).rows[0];
        if (b.state === "cancelled" && !(b.note ? String(b.note).trim() : row.note)) throw bad("Say why the bus is cancelled.");
        await q.query(`UPDATE bus_state SET ${set.map(([c], i) => `${c}=$${i + 2}`).join(", ")} WHERE group_id=$1`, [id, ...set.map(([, v]) => v)]);
        await audit(q, who.actor, "bus", id, r.now, Object.fromEntries(set));
        return row;
      });
      const bus = (await buses(db)).find((x) => x.id === id)!;
      /* The card in the app always shows the newest time. Close to the trip a phone also rings, except when it can wait for the morning. */
      const moved = ms(before.departs_at) !== bus.departsAt || (before.place ?? null) !== bus.place, soon = (at: number | null) => at !== null && at > r.now && at - r.now < 24 * 3600_000, morning = quietUntil(r.now);
      if (moved && bus.departsAt && (bus.state === "planned" || bus.state === "boarding") && (soon(bus.departsAt) || soon(ms(before.departs_at))) && (morning === null || bus.departsAt < morning + 3 * 3600_000))
        push.send({ title: `${bus.name}: new time or place`, body: `Leaves at ${timeOf(bus.departsAt)}${bus.place ? `, from ${bus.place}` : ""}.`, audience: [id], link: `/group/${encodeURIComponent(id)}` });
      /* A cancellation is only drafted here; a person reads it and sends it from the messages screen. */
      return { body: { ok: true, ...(b.state === "departed" ? { missing: bus.missing } : {}),
        ...(b.state === "cancelled" ? { draft: { title: `${bus.name} is cancelled`, body: `${bus.note}. Ask your bus leader which bus to take.`, audience: [id], ack: true } } : {}) } };
    }),
    route("POST", "/oc/groups/:id/move", async (r) => {
      const who = await auth.duty(r, "logistics"), from = r.params[0], to = text(r.body.to, "to", 80), list = r.body.personIds;
      if (!Array.isArray(list) || !list.length || list.length > 100) throw bad("Choose who to move.");
      const ids = [...new Set(list.map((x) => uuid(x, "personIds")))], preview = r.body.preview === true, reason = preview ? "" : text(r.body.reason, "reason", 200, 3);
      if (from === to) throw bad("They are already in this group.");
      const out = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:groups'))");
        const [a, b] = [await group(q, from), await group(q, to)];
        if (a.kind !== b.kind) throw bad("Move people only between groups of the same kind.");
        const rows = (await q.query(`SELECT participant_id AS id, group_id FROM group_members WHERE group_id = ANY($1) AND participant_id = ANY($2::uuid[])`, [[from, to], ids])).rows;
        const moving = ids.filter((id) => rows.some((x) => x.id === id && x.group_id === from));
        /* Somebody already in the target was moved by an earlier send of the same request. */
        if (ids.some((id) => !moving.includes(id) && !rows.some((x) => x.id === id && x.group_id === to))) throw bad("One of these people is not in this group.");
        const taken = (await q.query(`SELECT m.participant_id AS id FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND p.state <> ALL($2)`, [to, GONE])).rows;
        const extra = moving.filter((id) => !taken.some((t) => t.id === id)).length;
        if (b.capacity !== null && extra && taken.length + extra > b.capacity) return { moved: 0, full: true };
        if (!preview && moving.length) {
          await q.query("DELETE FROM group_members WHERE group_id=$1 AND participant_id = ANY($2::uuid[])", [from, moving]);
          await q.query("INSERT INTO group_members (group_id, participant_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [to, moving]);
          for (const id of moving) await audit(q, who.actor, "group_move", id, r.now, { from, to, reason });
        }
        return { moved: moving.length, full: false };
      });
      return { body: out };
    }),
    route("POST", "/oc/groups/:id/leader", async (r) => {
      const who = await auth.duty(r, "logistics"), id = r.params[0], person = uuid(r.body.personId, "personId"), leader = r.body.leader;
      if (typeof leader !== "boolean") throw bad('"leader" must be true or false.');
      await db.tx(async (q) => {
        const m = (await q.query("SELECT leader FROM group_members WHERE group_id=$1 AND participant_id=$2 FOR UPDATE", [id, person])).rows[0];
        if (!m) throw new HttpError(404, "This person is not in this group.", "not_found");
        if (m.leader === leader) return;
        await q.query("UPDATE group_members SET leader=$3 WHERE group_id=$1 AND participant_id=$2", [id, person, leader]);
        await audit(q, who.actor, "group_leader", person, r.now, { group: id, leader });
      });
      return { body: { ok: true } };
    }),
    route("POST", "/me/bus/:id/report", async (r) => {
      const me = await auth.participant(r), id = r.params[0];
      if (!(await leads(db, me, BUS_KINDS)).includes(id)) throw new HttpError(403, "Only the leader of this bus can do this.", "not_leader");
      const count = int(r.body.count, "count", 0, 500), note = r.body.note ? text(r.body.note, "note", 300) : null;
      const name = (await db.query("SELECT name FROM participants WHERE id=$1", [me])).rows[0].name;
      await db.query(`INSERT INTO bus_state (group_id, report_count, report_note, report_by, report_at) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (group_id) DO UPDATE SET report_count=$2, report_note=$3, report_by=$4, report_at=$5`, [id, count, note, name, new Date(r.now)]);
      return { body: { ok: true } };
    }),

    route("GET", "/me/shift", async (r) => {
      const who = await auth.who(r), me = who.participantId ?? null;
      const faci = me && (await db.query("SELECT 1 FROM participants WHERE id=$1 AND kind='faci'", [me])).rowCount;
      if (!faci) await ocMember(db, auth, r);
      const shifts = me ? (await db.query(`${SHIFTS} WHERE s.person_id=$1 OR s.backup_id=$1 ORDER BY s.starts_at, s.id`, [me])).rows.map(toShift) : [];
      let sessions: MyShift["sessions"] = [];
      if (me) {
        const own = (await db.query("SELECT g.id FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.participant_id=$1 AND g.kind IN ('track','tribe','commission')", [me])).rows.map((g) => g.id);
        const items = (await db.query("SELECT * FROM agenda_items WHERE audience && $1::text[] ORDER BY starts_at, id", [own])).rows;
        const people = items.length ? await attendees(db) : [];
        const counts = new Map((await db.query("SELECT item_id, count FROM track_counts WHERE group_id = ANY($1)", [own])).rows.map((c) => [c.item_id, c.count as number]));
        sessions = items.map((i) => ({ itemId: i.id, title: i.title, place: i.place, startsAt: +i.starts_at, endsAt: +i.ends_at, expected: people.filter((p) => attends(i, p)).length, count: counts.get(i.id) ?? null }));
      }
      return { body: { shifts, sessions } satisfies MyShift };
    }),
    route("GET", "/oc/shifts", async (r) => {
      await ocMember(db, auth, r);
      return { body: { shifts: (await db.query(`${SHIFTS} ORDER BY s.starts_at, s.station, s.id`)).rows.map(toShift) } };
    }),
    route("POST", "/oc/shifts/import", async (r) => {
      const who = await auth.duty(r, "admin"), rows = r.body.rows, preview = r.body.preview === true;
      if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw bad("Send between 1 and 500 rows.");
      const errors: { row: number; message: string }[] = [];
      let ok = 0;
      const stop = new Error("rollback");
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:shifts'))");
        const people = new Map((await q.query("SELECT id, lower(email) AS email FROM participants WHERE kind IN ('oc','faci') AND state <> ALL($1)", [GONE])).rows.map((p) => [p.email, p.id]));
        const find = (v: unknown) => {
          if (!v) return null;
          const id = people.get(String(v).trim().toLowerCase());
          if (!id) throw bad(`No OC member or facilitator has the e-mail ${String(v).slice(0, 120)}.`);
          return id as string;
        };
        for (const [i, row] of rows.entries()) {
          try {
            const s = readShift({ ...row, personId: find(row?.email), backupId: find(row?.backupEmail) });
            /* The same station, role, start and person is the same shift, so a second import updates it. */
            const same = (await q.query("SELECT id FROM shifts WHERE station=$1 AND role=$2 AND starts_at=$3 AND person_id IS NOT DISTINCT FROM $4", [s.station, s.role, new Date(s.startsAt), s.personId])).rows[0];
            const id = same?.id ?? (await q.query("SELECT gen_random_uuid() AS id")).rows[0].id;
            await free(q, id, s);
            await save(q, id, s);
            ok++;
          } catch (e) {
            if (!(e instanceof HttpError)) throw e;
            errors.push({ row: i + 1, message: e.message });
          }
        }
        if (preview || errors.length) throw stop;
        await audit(q, who.actor, "shift_import", "shifts", r.now, { rows: ok });
      }).catch((e) => { if (e !== stop) throw e; });
      if (errors.length && !preview) return { status: 400, body: { error: "import_invalid", message: "Fix these rows and import again.", errors, ok: 0 } };
      return { body: { ok, errors } };
    }),
    route("PUT", "/oc/shifts/:id", async (r) => {
      const who = await auth.duty(r, "admin"), id = uuid(r.params[0], "id"), s = readShift(r.body);
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:shifts'))");
        await staff(q, s.personId);
        await staff(q, s.backupId);
        await free(q, id, s);
        await save(q, id, s);
        await audit(q, who.actor, "shift", id, r.now, { station: s.station });
      });
      return { body: { ok: true } };
    }),
    route("DELETE", "/oc/shifts/:id", async (r) => {
      const who = await auth.duty(r, "admin"), id = uuid(r.params[0], "id");
      if ((await db.query("DELETE FROM shifts WHERE id=$1", [id])).rowCount) await audit(db, who.actor, "shift_delete", id, r.now);
      return { body: { ok: true } };
    })
  ];
}
