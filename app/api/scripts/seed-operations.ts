/* Invented operations data for the OC screens of a DEVELOPMENT database: staff, shifts, buses, rooms, help, incidents, meals. */
import type { Q } from "../src/platform/db.ts";
import { AGENDA } from "./demo-agenda.ts";
import { at, DAYS } from "../../shared/conference.ts";
import type { Duty } from "../../shared/types.ts";

type Staff = { name: string; email: string; committee: string; kind: string; half: null; diet: string | null; duties?: Duty[] };
const oc = (name: string, email: string, duties: Duty[], diet: string | null = null): Staff => ({ name, email, committee: "Hanoi", kind: "oc", half: null, diet, duties });
export const STAFF: Staff[] = [
  oc("Demo Desk", "oc-desk@example.com", ["scan"]), oc("Demo People", "oc-people@example.com", ["people", "scan"]),
  oc("Demo Logistics", "oc-logistics@example.com", ["logistics"], "Vegetarian"), oc("Demo Care", "oc-care@example.com", ["care"]),
  oc("Demo Agenda", "oc-agenda@example.com", ["agenda"]), oc("Demo Messages", "oc-messages@example.com", ["messages"]),
  oc("Demo Stage", "oc-stage@example.com", ["stage"]), oc("Demo Merch", "oc-merch@example.com", ["merch"]),
  oc("Demo Finance", "oc-finance@example.com", ["finance"]), oc("Demo Runner", "oc-runner@example.com", []),
  ...["Ha", "Khanh", "Son", "Uyen"].map((n, i): Staff => ({ name: `Faci ${n}`, email: `faci${i + 1}@example.com`, committee: "Danang", kind: "faci", half: null, diet: null }))
];

export async function seedOperations(q: Q, ids: string[], emails: string[]): Promise<void> {
  const id = (email: string) => ids[emails.indexOf(email)];
  const when = (day: number, time: string) => new Date(at(DAYS[day - 1].date, time));
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const person = (i: number) => id(`person${i}@example.com`);

  /* Everybody but a few late ones has arrived. */
  for (const [i, pid] of ids.entries()) {
    if (i > 5 && i % 13 === 0) continue;
    await q.query("INSERT INTO checkins VALUES ('arrival',$1,$2,false,'seed')", [pid, when(1, "09:40")]);
    await q.query("UPDATE participants SET state='ARRIVED' WHERE id=$1", [pid]);
  }
  await q.query("UPDATE participants SET away_reason='At the clinic with a faci, back after lunch' WHERE id=$1", [person(20)]);
  await q.query("UPDATE participants SET state='LEFT', left_at=$2 WHERE id=$1", [person(41), when(2, "08:10")]);
  const exception = (n: number, pid: string, kind: string, day: number, allow: boolean, reason: string) =>
    q.query("INSERT INTO stay_exceptions VALUES ($1,$2,$3,$4,$5,$6,'Demo People',$7)", [uuid(n), pid, kind, DAYS[day - 1].date, allow, reason, when(1, "12:00")]);
  await exception(1, id("half1@example.com"), "stay", 4, true, "Staying one more day, approved by the OC");
  await exception(2, person(30), "breakfast", 3, false, "Leaves before breakfast");

  for (const [n, faci] of [1, 2, 3, 4].entries()) {
    await q.query("INSERT INTO group_members VALUES ($1,$2,true) ON CONFLICT DO NOTHING", [["track-vp", "track-tl", "track-member", "track-om"][n], id(`faci${faci}@example.com`)]);
    await q.query("INSERT INTO group_members VALUES ($1,$2,false) ON CONFLICT DO NOTHING", ["commission-ogv", id(`faci${faci}@example.com`)]);
  }
  await q.query("UPDATE groups SET capacity=48 WHERE kind LIKE 'bus%'");
  await q.query("UPDATE groups SET capacity=4 WHERE kind='room'");

  const BUSES: [string, string, number, string, string][] = [
    ["bus-out-1", "arrived", 1, "06:15", "Pickup point A"], ["bus-out-2", "arrived", 1, "06:15", "Pickup point A"], ["bus-out-3", "arrived", 1, "06:30", "Pickup point B"],
    ["bus-visit-1", "boarding", 2, "13:30", "Main gate"], ["bus-back-1", "planned", 5, "17:45", "Main gate"], ["bus-back-2", "planned", 5, "17:45", "Main gate"], ["bus-back-3", "planned", 5, "18:00", "Main gate"]
  ];
  for (const [bus, state, day, time, place] of BUSES) await q.query("INSERT INTO bus_state (group_id,state,departs_at,place,plate) VALUES ($1,$2,$3,$4,$5)", [bus, state, when(day, time), place, state === "planned" ? null : `DEMO-${bus.slice(-1)}`]);
  /* The buses that arrived were boarded by scanning everybody who is at the venue. */
  await q.query(`WITH boarded AS (
      SELECT 'bus:' || m.group_id AS checkpoint, m.participant_id, b.departs_at - interval '10 minutes' AS at FROM group_members m
      JOIN bus_state b ON b.group_id=m.group_id AND b.state='arrived' JOIN participants p ON p.id=m.participant_id WHERE p.state IN ('ARRIVED','LEFT')
    ), scanned AS (
      INSERT INTO scans (id, checkpoint, participant_id, at, verdict, conflict, device, operator, received_at)
      SELECT gen_random_uuid(), checkpoint, participant_id, at, 'ok', false, 'seed', 'Demo Logistics', at FROM boarded
    )
    INSERT INTO checkins (checkpoint, participant_id, at, late, device) SELECT checkpoint, participant_id, at, false, 'seed' FROM boarded ON CONFLICT DO NOTHING`);
  await q.query("INSERT INTO group_members SELECT 'bus-visit-1', unnest($1::uuid[]), false", [Array.from({ length: 24 }, (_, i) => person(i))]);
  await q.query("UPDATE group_members SET leader=true WHERE group_id='bus-visit-1' AND participant_id=$1", [person(2)]);
  for (let i = 0; i < 17; i++) await q.query("INSERT INTO checkins VALUES ('bus:bus-visit-1',$1,$2,false,'seed') ON CONFLICT DO NOTHING", [person(i), when(2, "13:05")]);
  await q.query("UPDATE bus_state SET report_count=17, report_note='Waiting for the last ones', report_by=(SELECT name FROM participants WHERE id=$1), report_at=$2 WHERE group_id='bus-visit-1'", [person(2), when(2, "13:10")]);

  for (let i = 0; i < 30; i++) {
    const room = `room-${401 + i}`;
    await q.query("INSERT INTO room_state (group_id, ready, floor, key_state, key_at, check_status, check_note, check_at) VALUES ($1,$2,'4',$3,$4,$5,$6,$7)",
      [room, i % 10 !== 9, i < 22 ? "out" : "desk", i < 22 ? when(1, "10:30") : null, i < 18 ? "fine" : i === 18 ? "problem" : "none", i === 18 ? "The shower has no hot water" : null, i < 19 ? when(1, "11:30") : null]);
    if (i < 22) await q.query("UPDATE room_state SET key_person=(SELECT participant_id FROM group_members WHERE group_id=$1 ORDER BY leader DESC, participant_id LIMIT 1) WHERE group_id=$1", [room]);
  }

  /* Shifts on all five days; the last station of day 2 has nobody yet. */
  const STATIONS: [string, string, string, string, string, string][] = [
    ["Gate", "Main gate", "Welcome and scan", "07:30", "10:00", "oc-desk@example.com"], ["Help desk", "Lobby", "Answer questions", "08:00", "12:00", "oc-care@example.com"],
    ["Plenary doors", "Plenary hall", "Scanner", "08:00", "11:00", "oc-people@example.com"], ["Dining hall", "Dining hall", "Meal count", "11:30", "13:30", "oc-logistics@example.com"],
    ["Stage", "Plenary hall", "Stage manager", "14:00", "18:00", "oc-stage@example.com"], ["Merch desk", "Lobby", "Sales and pick-up", "15:00", "19:00", "oc-merch@example.com"]
  ];
  let n = 100;
  for (let day = 1; day <= 5; day++) for (const [s, [station, place, role, from, to, who]] of STATIONS.entries()) {
    await q.query("INSERT INTO shifts (id,station,place,role,starts_at,ends_at,brief,person_id,backup_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [uuid(n++), station, place, role, when(day, from), when(day, to), "Arrive five minutes early and check the radio.", day === 2 && s === 5 ? null : id(who), id(s % 2 ? "oc-runner@example.com" : "oc@example.com")]);
  }

  const reached: string[] = (await q.query("SELECT id FROM participants WHERE kind<>'night' AND state NOT IN ('WITHDRAWN','LEFT','DEPARTED') ORDER BY email")).rows.map((r) => r.id);
  const msg = (title: string, body: string, audience: string[], time: Date | string, state: string, ack: boolean, sendAt: Date | null) =>
    q.query("INSERT INTO messages (title,body,audience,at,author,state,ack,send_at,recipients) VALUES ($1,$2,$3,$4,'Demo Messages',$5,$6,$7,$8) RETURNING id", [title, body, audience, time, state, ack, sendAt, state === "sent" ? reached.length : 0]);
  const safety = (await msg("Stay inside the gate after 22:30", "Tell your room leader if you need to leave.", ["all"], when(1, "18:00"), "sent", true, null)).rows[0].id;
  for (const pid of reached.slice(0, Math.floor(reached.length * 0.6))) await q.query("INSERT INTO message_seen VALUES ($1,$2,$3)", [safety, pid, when(1, "19:00")]);
  await msg("Warm layer for tonight", "The evening programme is outdoors.", ["all"], "infinity", "scheduled", false, when(2, "17:00"));
  await msg("Bus 3 moved by 15 minutes", "Meet at pickup point B at 06:15.", ["bus-back-3"], "infinity", "cancelled", false, when(4, "20:00"));

  const help = (k: number, pid: string, category: string, body: string, time: Date, extra: Record<string, unknown> = {}) => {
    const cols = { id: uuid(200 + k), participant_id: pid, category, body, at: time, ...extra };
    return q.query(`INSERT INTO help_requests (${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map((_, i) => `$${i + 1}`).join(",")})`, Object.values(cols));
  };
  await help(1, person(5), "health", "I have a headache and need somewhere to rest.", when(2, "08:50"));
  await help(2, person(12), "room", "Our key does not open the door.", when(2, "08:20"));
  await help(3, person(18), "other", "I lost my name tag.", when(2, "08:00"), { taken_by: "Demo Care", taken_at: when(2, "08:05") });
  await help(4, person(23), "travel", "Can I leave on Saturday evening?", when(1, "15:00"), { answer: "Yes. Tell the desk before you go.", answered_by: "Demo Care", answered_at: when(1, "15:20") });

  await q.query("INSERT INTO incidents VALUES ($1,'health','low','Twisted ankle on the stairs','Guest house A',$2,'open',$3,'Demo Care')", [uuid(300), person(33), when(1, "16:40")]);
  await q.query("INSERT INTO incidents VALUES ($1,'venue','high','Water leak near the sound desk','Plenary hall',NULL,'closed',$2,'Demo Logistics')", [uuid(301), when(1, "13:00")]);
  for (const [incident, text, time] of [[uuid(300), "Ice applied. Walking with help.", when(1, "16:50")], [uuid(301), "Venue staff fixed the pipe.", when(1, "13:40")]] as const) {
    await q.query("INSERT INTO incident_notes (incident_id,text,by,at) VALUES ($1,$2,'Demo Care',$3)", [incident, text, time]);
  }

  for (const [i, meal] of AGENDA.filter((a) => a.kind === "meal").entries()) {
    if (i % 4 !== 3) await q.query("INSERT INTO meal_counts (item_id,count,note,by,at) VALUES ($1,$2,$3,'Demo Logistics',$4)", [meal.id, 100 + (i % 3) * 5, i ? null : "Confirmed with the kitchen", new Date(meal.start - 3 * 3600_000)]);
  }
  await q.query("INSERT INTO devices VALUES ('demo-phone-1','Demo Desk','arrival',0,$1), ('demo-phone-2','Demo People','session:d2-0830',4,$2)", [when(2, "09:00"), when(2, "08:40")]);
  await q.query("INSERT INTO unlisted VALUES ($1,'arrival','Guest Example','Hue',$2,$3,'Demo Desk',NULL)", [uuid(400), "Says a friend registered them", when(1, "09:55")]);
  for (let day = 1; day <= 2; day++) for (let i = 0; i < 40; i++) {
    await q.query("INSERT INTO feedback VALUES ($1,$2,$3,$4,$5,$6,$7)", [DAYS[day - 1].date, person(i), 3 + (i % 3), 3 + ((i + 1) % 3), 4 + (i % 2), i % 9 === 0 ? "A little more time between sessions." : null, when(day, "22:00")]);
  }
  await q.query("INSERT INTO audit (actor,action,target,detail,at) VALUES ('Demo People','presence',$1,'{\"to\":\"left\"}',$2), ('Demo Logistics','bus','bus-visit-1','{\"state\":\"boarding\"}',$3)", [person(41), when(2, "08:10"), when(2, "13:00")]);
}
