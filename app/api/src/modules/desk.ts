/* The venue desk: arrivals, undoing a check-in, rooms and keys, people who are not on any list, scanner devices. */
import type { Db, Q, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { attendees, presenceOf } from "./audience.ts";
import { cleanJpeg } from "../platform/jpeg.ts";
import { anyDuty, audit, scanner } from "./oc.ts";
import { travelMap } from "./travel.ts";
import { setPresence } from "./people.ts";
import { APP_CLOSES, dateLabel, presence, timeOf } from "../../../shared/conference.ts";
import { asksArrival } from "../../../shared/travel.ts";
import type { DeskBoard, Room, Unlisted } from "../../../shared/oc.ts";

const ROOM_PHOTO = 700_000;
const isRoom = async (q: Q, id: string) => {
  const g = (await q.query("SELECT * FROM groups WHERE id=$1 AND kind='room' FOR UPDATE", [id])).rows[0];
  if (!g) throw new HttpError(404, "This room does not exist.", "not_found");
  await q.query("INSERT INTO room_state (group_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
  return (await q.query("SELECT * FROM room_state WHERE group_id=$1", [id])).rows[0];
};
const ms = (v: Date | null) => (v ? +v : null);

export async function rooms(q: Q): Promise<Room[]> {
  const [list, people] = [
    (await q.query(`SELECT g.id, g.name, g.meta, g.capacity, s.*, k.name AS key_name, f.at AS photo_at FROM groups g LEFT JOIN room_state s ON s.group_id=g.id LEFT JOIN room_photos f ON f.group_id=g.id
      LEFT JOIN participants k ON k.id=s.key_person WHERE g.kind='room' ORDER BY g.name, g.id`)).rows,
    /* People who left stay on the list with presence "left", so the desk sees who has checked out. */
    (await q.query(`SELECT m.group_id, m.leader, p.id, p.name, p.committee, p.kind, p.half, p.state, p.away_reason FROM group_members m JOIN participants p ON p.id=m.participant_id
      JOIN groups g ON g.id=m.group_id WHERE g.kind='room' AND p.state<>'WITHDRAWN' ORDER BY m.leader DESC, p.name`)).rows
  ];
  return list.map((g): Room => ({
    id: g.id, name: g.name, floor: g.floor ?? g.meta?.Floor ?? null, capacity: g.capacity, ready: !!g.ready, nextUpdateAt: ms(g.next_update_at), luggage: g.luggage,
    key: { state: g.key_state ?? "desk", person: g.key_name, at: ms(g.key_at) },
    check: { status: g.check_status ?? "none", note: g.check_note, at: ms(g.check_at), photoAt: ms(g.photo_at) },
    people: people.filter((p) => p.group_id === g.id).map((p) => ({ id: p.id, name: p.name, committee: p.committee, leader: p.leader || p.kind === "faci", presence: presenceOf(p), comesAt: presence(p as any)[0], leavesAt: presence(p as any)[1] }))
  }));
}

export function deskRoutes(db: Db, auth: Auth, push: Push): Route[] {
  return [
    route("GET", "/oc/desk", async (r) => {
      await anyDuty(auth, r, ["people", "scan"]);
      const arrived = new Map((await db.query("SELECT participant_id, at FROM checkins WHERE checkpoint='arrival'")).rows.map((c) => [c.participant_id, +c.at]));
      const trips = await travelMap(db);
      const groups = new Map<string, DeskBoard["arrivals"][number]>();
      for (const p of (await attendees(db)).filter((x) => x.kind !== "oc")) {
        const key = `${p.committee}|${p.half ?? ""}`;
        const g = groups.get(key) ?? { committee: p.committee, half: p.half, expected: 0, arrived: 0, people: [] };
        g.expected++;
        if (arrived.has(p.id)) g.arrived++;
        const trip = trips.get(p.id);
        g.people.push({ id: p.id, name: p.name, arrivedAt: arrived.get(p.id) ?? null, asked: asksArrival(p), ...(trip?.arrivesAt ? { comesAt: trip.arrivesAt, how: trip.arrivesHow, flight: trip.flightIn } : {}) });
        groups.set(key, g);
      }
      const devices = (await db.query("SELECT * FROM devices WHERE seen_at > $1 ORDER BY seen_at DESC LIMIT 100", [new Date(r.now - 24 * 3600_000)])).rows;
      return { body: {
        arrivals: [...groups.values()].sort((a, b) => a.committee.localeCompare(b.committee) || String(a.half).localeCompare(String(b.half))),
        devices: devices.map((d) => ({ device: d.device, operator: d.operator, checkpoint: d.checkpoint, unsent: d.unsent, seenAt: +d.seen_at }))
      } };
    }),
    /* The check-in goes, the scan record stays with the reason: its id is remembered, so a late delivery cannot bring it back. */
    route("POST", "/oc/checkins/undo", async (r) => {
      const who = await auth.duty(r, "scan"), checkpoint = text(r.body.checkpoint, "checkpoint", 100), id = uuid(r.body.personId, "personId"), reason = text(r.body.reason, "reason", 200, 3);
      const undone = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${checkpoint}|${id}`]);
        const gone = await q.query("DELETE FROM checkins WHERE checkpoint=$1 AND participant_id=$2", [checkpoint, id]);
        if (!gone.rowCount) return false;
        await q.query("UPDATE scans SET undone_at=$3, undone_by=$4, undo_reason=$5 WHERE checkpoint=$1 AND participant_id=$2 AND undone_at IS NULL", [checkpoint, id, new Date(r.now), who.actor, reason]);
        if (checkpoint === "arrival") await q.query(`UPDATE participants p SET state = CASE WHEN EXISTS (SELECT 1 FROM sessions s WHERE s.participant_id=p.id) THEN 'ACTIVE' ELSE 'READY' END
          WHERE p.id=$1 AND p.state='ARRIVED'`, [id]);
        await audit(q, who.actor, "check_in_undo", id, r.now, { checkpoint, reason });
        return true;
      });
      return { body: { ok: true, undone } };
    }),

    route("GET", "/oc/rooms", async (r) => {
      await anyDuty(auth, r, ["people", "scan", "logistics"]);
      return { body: { rooms: await rooms(db) } };
    }),
    route("POST", "/oc/rooms/:id", async (r) => {
      const who = await anyDuty(auth, r, ["people", "logistics"]), b = r.body, id = r.params[0];
      const set: [string, unknown][] = [];
      if (b.ready !== undefined) { if (typeof b.ready !== "boolean") throw bad('"ready" must be true or false.'); set.push(["ready", b.ready]); }
      if (b.nextUpdateAt !== undefined) set.push(["next_update_at", b.nextUpdateAt === null ? null : new Date(int(b.nextUpdateAt, "nextUpdateAt", 0, APP_CLOSES))]);
      if (b.luggage !== undefined) set.push(["luggage", b.luggage ? text(b.luggage, "luggage", 160) : null]);
      if (b.floor !== undefined) set.push(["floor", b.floor ? text(b.floor, "floor", 30) : null]);
      if (!set.length) throw bad("Nothing to change.");
      const opened = await db.tx(async (q) => {
        const before = await isRoom(q, id);
        await q.query(`UPDATE room_state SET ${set.map(([c], i) => `${c}=$${i + 2}`).join(", ")} WHERE group_id=$1`, [id, ...set.map(([, v]) => v)]);
        await audit(q, who.actor, "room", id, r.now, Object.fromEntries(set));
        if (b.ready !== true || before.ready) return null;
        /* Those who wait for this room now: not the ones who left it this morning or come tomorrow. */
        const wait = (await q.query("SELECT p.id, p.kind, p.half, g.name FROM group_members m JOIN participants p ON p.id=m.participant_id JOIN groups g ON g.id=m.group_id WHERE m.group_id=$1 AND p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED')", [id])).rows
          .filter((p) => { const [from, to] = presence(p as any); return r.now >= from && r.now < to; });
        return wait.length ? { name: wait[0].name as string, audience: wait.map((p) => `person:${p.id}`) } : null;
      });
      if (opened) push.send({ title: `${opened.name} is ready`, body: "Come to the OC desk for the key.", audience: opened.audience, link: `/group/${encodeURIComponent(id)}` });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/rooms/:id/key", async (r) => {
      const who = await anyDuty(auth, r, ["people", "scan"]), id = r.params[0], state = r.body.state;
      if (state !== "out" && state !== "back") throw bad('State must be "out" or "back".');
      const person = r.body.personId ? uuid(r.body.personId, "personId") : null;
      await db.tx(async (q) => {
        const s = await isRoom(q, id);
        if (person && !(await q.query("SELECT 1 FROM group_members WHERE group_id=$1 AND participant_id=$2", [id, person])).rowCount) throw bad("This person does not sleep in this room.");
        if (s.key_state === state && s.key_person === (person ?? s.key_person)) return;
        await q.query("UPDATE room_state SET key_state=$2, key_person=$3, key_at=$4 WHERE group_id=$1", [id, state, person, new Date(r.now)]);
        await audit(q, who.actor, `key_${state}`, id, r.now, { personId: person });
      });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/rooms/:id/checkout", async (r) => {
      const who = await anyDuty(auth, r, ["people", "scan"]), id = r.params[0], list = r.body.personIds;
      if (!Array.isArray(list) || !list.length || list.length > 50) throw bad("Choose who is leaving.");
      const ids = list.map((x) => uuid(x, "personIds")), keyBack = r.body.keyBack === true, luggage = r.body.luggageTaken === true;
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
        await isRoom(q, id);
        const members = (await q.query("SELECT p.* FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND p.id = ANY($2::uuid[]) FOR UPDATE OF p", [id, ids])).rows;
        if (members.length !== new Set(ids).size) throw bad("One of these people does not sleep in this room.");
        /* On Day 3 two people share one bed after each other. The one who comes in the afternoon must not be sent home. */
        const early = members.find((p) => r.now < presence(p as any)[0]);
        if (early) throw new HttpError(409, `${early.name} arrives on ${dateLabel(presence(early as any)[0])}, ${timeOf(presence(early as any)[0])}. Take this person off the check-out.`, "not_started");
        let changed = 0;
        for (const p of members) if (p.state !== "WITHDRAWN" && (await setPresence(q, p, "left", null, who.actor, r.now))) changed++;
        if (keyBack) await q.query("UPDATE room_state SET key_state='back', key_person=NULL, key_at=$2 WHERE group_id=$1 AND key_state<>'back'", [id, new Date(r.now)]);
        /* Somebody still sleeps here, so the room is cleaned and opened again. */
        if (keyBack) await q.query("UPDATE room_state SET ready=false, next_update_at=NULL WHERE group_id=$1 AND EXISTS (SELECT 1 FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED'))", [id]);
        if (luggage) await q.query("UPDATE room_state SET luggage='Taken' WHERE group_id=$1", [id]);
        if (changed) await audit(q, who.actor, "room_checkout", id, r.now, { people: changed, keyBack, luggageTaken: luggage });
      });
      return { body: { ok: true } };
    }),
    /* The room leader says the room is fine, or what is wrong; a problem goes to the help desk as well. */
    { ...route("POST", "/me/room-check", async (r) => {
      const me = await auth.participant(r), status = r.body.status;
      if (status !== "fine" && status !== "problem") throw bad('Status must be "fine" or "problem".');
      const note = r.body.note ? text(r.body.note, "note", 500) : null;
      if (status === "problem" && !note) throw bad("Say what is wrong.");
      const photo = status === "problem" && r.body.photo ? cleanJpeg(r.body.photo, "photo", ROOM_PHOTO, 1200) : null;
      await db.tx(async (q) => {
        const own = (await q.query(`SELECT g.id, g.name FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id
          WHERE m.participant_id=$1 AND g.kind='room' AND (m.leader OR p.kind='faci') LIMIT 1`, [me])).rows[0];
        if (!own) throw new HttpError(403, "Only the room leader can do this.", "not_leader");
        const s = await isRoom(q, own.id);
        let help: string | null = s.help_id, fresh = true;
        if (status === "problem") {
          const body = `Room ${own.name}: ${note}`;
          const open = help && (await q.query("UPDATE help_requests SET body=$2 WHERE id=$1 AND answer IS NULL", [help, body])).rowCount;
          if (!open) help = (await q.query("INSERT INTO help_requests (id, participant_id, category, body, at) VALUES (gen_random_uuid(),$1,'room',$2,$3) RETURNING id", [me, body, new Date(r.now)])).rows[0].id;
          fresh = !open;
        }
        /* An old photo never stays next to a new problem. */
        if (photo) await q.query("INSERT INTO room_photos VALUES ($1,$2,$3) ON CONFLICT (group_id) DO UPDATE SET image=$2, at=$3", [own.id, photo, new Date(r.now)]);
        else if (fresh) await q.query("DELETE FROM room_photos WHERE group_id=$1", [own.id]);
        await q.query("UPDATE room_state SET check_status=$2, check_note=$3, check_at=$4, help_id=$5 WHERE group_id=$1", [own.id, status, note, new Date(r.now), help]);
      });
      return { body: { ok: true } };
    }), maxBody: ROOM_PHOTO * 1.5 },
    route("GET", "/oc/rooms/:id/photo", async (r) => {
      await anyDuty(auth, r, ["people", "scan", "logistics"]);
      const f = (await db.query("SELECT image FROM room_photos WHERE group_id=$1", [r.params[0]])).rows[0];
      if (!f) throw new HttpError(404, "There is no photo.", "not_found");
      return { image: { data: f.image, seconds: 0 } };
    }),

    /* Somebody at the gate who is on no list. At an evening event only the people or admin duty may note them as admitted. */
    route("POST", "/oc/unlisted", async (r) => {
      const { who, only } = await scanner(db, auth, r), b = r.body, id = uuid(b.id, "id"), checkpoint = text(b.checkpoint, "checkpoint", 100);
      if (only && !only.includes(checkpoint)) throw new HttpError(403, "You may scan only for your own bus.", "forbidden");
      const note = b.note ? text(b.note, "note", 200) : null, name = text(b.name, "name", 120), committee = text(b.committee, "committee", 80);
      const when = new Date(Math.min(int(b.at, "at", 0, Number.MAX_SAFE_INTEGER), r.now));
      if (checkpoint.startsWith("session:") && (await db.query("SELECT 1 FROM agenda_items WHERE id=$1 AND kind='evening'", [checkpoint.slice(8)])).rowCount
        && !(note && (who.duties.includes("people") || who.duties.includes("admin")))) {
        throw new HttpError(403, "This person is not on the list for this evening. Somebody with the duty people or admin must decide and give a reason.", "not_listed");
      }
      await db.tx(async (q) => {
        if ((await q.query("INSERT INTO unlisted (id,checkpoint,name,committee,note,at,operator) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING",
          [id, checkpoint, name, committee, note, when, who.actor])).rowCount) await audit(q, who.actor, "unlisted", id, r.now, { checkpoint });
      });
      return { body: { id } };
    }),
    route("GET", "/oc/unlisted", async (r) => {
      await anyDuty(auth, r, ["scan", "people"]);
      const rows = (await db.query("SELECT * FROM unlisted ORDER BY (outcome IS NOT NULL), at DESC LIMIT 300")).rows;
      return { body: { people: rows.map((u: Row): Unlisted => ({ id: u.id, checkpoint: u.checkpoint, name: u.name, committee: u.committee, note: u.note, at: +u.at, operator: u.operator, outcome: u.outcome })) } };
    }),
    route("POST", "/oc/unlisted/:id", async (r) => {
      const who = await auth.duty(r, "people"), id = uuid(r.params[0], "id"), outcome = text(r.body.outcome, "outcome", 200);
      if (!(await db.query("UPDATE unlisted SET outcome=$2 WHERE id=$1", [id, outcome])).rowCount) throw new HttpError(404, "Not found.", "not_found");
      await audit(db, who.actor, "unlisted_outcome", id, r.now);
      return { body: { ok: true } };
    }),
    route("POST", "/oc/devices", async (r) => {
      const { who, only } = await scanner(db, auth, r);
      const device = text(r.body.device, "device", 60), checkpoint = text(r.body.checkpoint, "checkpoint", 100), unsent = int(r.body.unsent, "unsent", 0, 100_000);
      if (only && !only.includes(checkpoint)) throw new HttpError(403, "You may scan only for your own bus.", "forbidden");
      await db.query(`INSERT INTO devices VALUES ($1,$2,$3,$4,$5) ON CONFLICT (device) DO UPDATE SET operator=$2, checkpoint=$3, unsent=$4, seen_at=$5`, [device, who.actor, checkpoint, unsent, new Date(r.now)]);
      return { body: { ok: true } };
    })
  ];
}
