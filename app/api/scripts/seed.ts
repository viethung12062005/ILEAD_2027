/* Fills a DEVELOPMENT database with invented people. It deletes all app data first, so it refuses to run anywhere else.
   Staging is the one exception: there it fills the app only while nobody is in it, and never deletes a person. */
import { fileURLToPath } from "node:url";
import pg from "pg";
import { readConfig } from "../src/platform/config.ts";
import { createDb, migrate } from "../src/platform/db.ts";
import { AGENDA, TRACKS } from "./demo-agenda.ts";
import { seedMerch } from "./seed-merch.ts";
import { seedChat } from "./seed-chat.ts";
import { seedCards } from "./seed-cards.ts";
import { seedPhotos } from "./seed-photos.ts";
import { seedOperations, STAFF } from "./seed-operations.ts";
import { at, breakfastDays, DAYS } from "../../shared/conference.ts";
import { ALL_DUTIES } from "../../shared/types.ts";

const cfg = readConfig(), url = new URL(cfg.databaseUrl);
const staging = process.env.APP_DEMO_SEED === "staging" && url.hostname === "db-staging" && url.pathname === "/ilead_staging";
if (!staging && (!cfg.dev || !["127.0.0.1", "localhost"].includes(url.hostname) || !url.pathname.endsWith("_dev"))) throw new Error("Seeding needs NODE_ENV=development and a local database whose name ends in _dev.");
if (!staging) {
  const name = url.pathname.slice(1);
  url.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [name])).rowCount) await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`);
  await admin.end();
}

const db = createDb(cfg.databaseUrl);
await migrate(db, fileURLToPath(new URL("../migrations", import.meta.url)));
if (staging && (await db.query("SELECT 1 FROM participants LIMIT 1")).rowCount) {
  console.log("Staging already has people. Nothing changed.");
  await db.close();
  process.exit(0);
}
await db.tx(async (q) => {
  await q.query("TRUNCATE participants, groups, agenda_items, agenda_versions, breakfast_days, messages, feedback_replies, contacts, audit, oc_tasks, live_moments, push_subscriptions, oc_accounts, pending_sync_decisions, shifts, incidents, meal_counts, devices, unlisted, job_runs, feedback RESTART IDENTITY CASCADE");
  for (const [id, n] of TRACKS) await q.query("INSERT INTO groups (id, kind, name) VALUES ($1,'track',$2)", [id, `${n} track`]);
  const group = (id: string, kind: string, n: string, meta: object) => q.query("INSERT INTO groups (id, kind, name, meta) VALUES ($1,$2,$3,$4)", [id, kind, n, JSON.stringify(meta)]);
  const TRIBES = ["Saffron", "Indigo", "Jade", "Coral"];
  for (const t of TRIBES) await group(`tribe-${t.toLowerCase()}`, "tribe", t, { "Meeting point": "Plenary hall, look for your color" });
  for (let i = 1; i <= 3; i++) {
    await group(`bus-out-${i}`, "bus_out", `Bus ${i}, going`, { Leaves: "Wed 27 Jan, 06:15", From: "Pickup place to be confirmed", Plate: "Announced on 26 Jan" });
    await group(`bus-back-${i}`, "bus_return", `Bus ${i}, return`, { Leaves: "Sun 31 Jan, 17:45", From: "Main gate", Plate: "Announced on 30 Jan" });
  }
  await group("bus-visit-1", "bus_visit", "School visit bus 1", { Leaves: "Thu 28 Jan, 13:30", From: "Main gate" });
  await group("commission-ogv", "commission", "oGV commission", { Room: "Room 201" });
  for (let i = 0; i < 30; i++) await group(`room-${401 + i}`, "room", `Room ${401 + i}`, { Building: "Guest house A", Floor: "4", Key: "With your room leader", State: i % 5 === 4 ? "Being cleaned. Next update at 14:00" : "Ready" });

  const FIRST = ["Linh", "Minh", "Khoa", "Trang", "Hieu", "Thao", "Duy", "Ngan", "Phuc", "Vy", "Quan", "Mai", "Long", "Chi", "Bao"], LAST = ["Nguyen", "Tran", "Le", "Pham", "Vo", "Dang"];
  const LCS = ["Hanoi", "Danang", "FHCMC", "NEU", "Can Tho", "FHN"];
  type P = { name: string; email: string; committee: string; kind: string; half: string | null; diet: string | null; duties?: string[]; country?: string };
  const people: P[] = [
    { name: "Demo Linh", email: "full@example.com", committee: "Danang", kind: "delegate", half: null, diet: "Vegetarian" },
    { name: "Demo Minh", email: "half1@example.com", committee: "Can Tho", kind: "delegate", half: "half1", diet: null },
    { name: "Demo Trang", email: "half2@example.com", committee: "FHCMC", kind: "delegate", half: "half2", diet: null },
    { name: "Demo Aiko", email: "idg@example.com", committee: "Japan", kind: "idg", half: null, diet: "No pork", country: "Japan" },
    { name: "Demo Bao", email: "night@example.com", committee: "Hanoi", kind: "night", half: null, diet: null },
    { name: "Demo Oanh", email: "oc@example.com", committee: "Hanoi", kind: "oc", half: null, diet: null, duties: [...ALL_DUTIES] }
  ];
  for (let i = 0; i < 100; i++) people.push({ name: `${FIRST[i % 15]} ${LAST[(i * 5 + (i / 15 | 0)) % 6]}`, email: `person${i}@example.com`, committee: LCS[i % 6], kind: "delegate", half: i % 9 === 7 ? "half1" : i % 9 === 8 ? "half2" : null, diet: i % 11 === 3 ? "Vegetarian" : null });
  people.push(...STAFF);
  const ids: string[] = [];
  for (const [i, p] of people.entries()) {
    /* Fixed demo tokens keep a printed demo code valid after a new seed. */
    const token = (k: string) => `demo-${k}-${String(i).padStart(3, "0")}-not-for-production`;
    const id = (await q.query("INSERT INTO participants (name,email,committee,country,kind,half,diet,duties,pass_token,hello_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
      [p.name, p.email, p.committee, p.country ?? null, p.kind, p.half, p.diet, p.duties ?? [], token("pass"), token("hello")])).rows[0].id;
    ids.push(id);
    if (p.kind === "night") continue;
    const join = (g: string, leader = false) => q.query("INSERT INTO group_members VALUES ($1,$2,$3)", [g, id, leader]);
    await join(`tribe-${TRIBES[i % 4].toLowerCase()}`, i >= 6 && i < 10);
    await join(p.kind === "idg" ? "track-idg" : ["track-vp", "track-tl", "track-member", "track-member", "track-p", "track-om"][i % 6]);
    await join(`room-${401 + (i >> 2)}`, i % 4 === 0);
    if (p.half !== "half2") await join(`bus-out-${1 + (i % 3)}`, i === 6 || i === 7);
    if (p.half !== "half1") await join(`bus-back-${1 + (i % 3)}`, i === 6 || i === 7);
  }
  for (const a of AGENDA) await q.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,about,place,kind,audience,wear,bring,late_after_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [a.id, new Date(a.start), new Date(a.end), a.title, a.about ?? null, a.place, a.kind, a.audience, a.wear ?? null, a.bring ?? null, a.late]);
  for (let d = 1; d < 5; d++) {
    const day = DAYS[d].date, before = DAYS[d - 1].date;
    await q.query("INSERT INTO breakfast_days VALUES ($1,$2,$3,$4)", [day, new Date(at(before, "08:00")), new Date(at(before, "12:00")), ["Beef pho", "Banh mi with egg", "Vegetarian noodles"]]);
    for (const [i, p] of people.entries()) if (i > 5 && i % 7 && breakfastDays(p as any).includes(day)) await q.query("INSERT INTO breakfast_orders VALUES ($1,$2,$3,$4)", [day, ids[i], p.diet ? "Vegetarian noodles" : i % 3 ? "Beef pho" : "Banh mi with egg", new Date(at(before, "09:00"))]);
  }
  const met = [6, 9, 13], a = ids[0];
  for (const [k, m] of met.entries()) await q.query("INSERT INTO meetings VALUES (least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid), $3)", [a, ids[m], new Date(at(DAYS[0].date, `1${3 + k}:20`))]);
  for (const i of AGENDA.filter((x) => x.late !== null && x.start < at(DAYS[1].date, "09:00") && (x.audience.includes("all") || x.audience.includes("track-vp"))))
    for (const [n, id] of ids.entries()) if (n !== 4 && (n === 0 || n % 6)) await q.query("INSERT INTO checkins VALUES ($1,$2,$3,$4,'seed')", [`session:${i.id}`, id, new Date(i.start - 60_000), false]);
  await q.query("INSERT INTO notes VALUES (gen_random_uuid(),$1,'reflection','I travelled further than I thought to feel at home.',$2)", [a, new Date(at(DAYS[0].date, "15:10"))]);
  const msg = (title: string, body: string, audience: string[], when: number, link: string | null = null) => q.query("INSERT INTO messages (title,body,audience,link,at,author) VALUES ($1,$2,$3,$4,$5,'Demo OC')", [title, body, audience, link, new Date(when)]);
  await msg("Welcome to the road", "Check your details, then read what to pack. January at Tam Chúc is cold in the evening.", ["all", "night"], at("2026-12-20", "09:00"), "/guide/packing");
  await msg("Order breakfast for Friday", "The form closes at 12:00 today.", ["all"], at(DAYS[1].date, "08:00"), `/breakfast/${DAYS[2].date}`);
  const task = (title: string, team: string, owner: string, place: string, day: number, time: string, done = false) => q.query("INSERT INTO oc_tasks VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7)", [title, team, owner, place, new Date(at(DAYS[day - 1].date, time)), done ? "Demo OC" : null, done ? new Date(at(DAYS[day - 1].date, time)) : null]);
  await task("Heaters on, blankets at the back", "Logistics", "Demo Oanh", "Plenary hall", 2, "07:45", true);
  await task("Scanners at both doors", "Delegate care", "Demo Oanh", "Plenary hall", 2, "08:15");
  await task("Send breakfast totals to the kitchen", "Logistics", "Demo Oanh", "Dining hall", 2, "12:10");
  await task("Buses ready for the schools", "Logistics", "", "Main gate", 2, "13:15");
  await task("Open the pyjama vote", "Agenda", "", "Stage", 1, "21:40", true);
  await q.query("INSERT INTO live_moments (kind,title,options,audience,author) VALUES ('poll','Which committee has the best pyjamas?','{Hanoi,Danang,FHCMC,NEU}','{all}','Demo OC'),('questions','Ask the stage: Voices from the Road','{}','{all}','Demo OC'),('lanterns','Raise your lantern','{}','{all,night}','Demo OC')");
  await q.query("INSERT INTO feedback_replies (said, did, at) VALUES ('The hall was cold in the evening.','Heaters are on from 16:00, and blankets are at the back.',$1)", [new Date(at(DAYS[1].date, "07:30"))]);
  await seedOperations(q, ids, people.map((p) => p.email));
  await seedMerch(q, at(DAYS[1].date, "09:00"));
  await seedPhotos(q, ids);
  await seedChat(q, ids);
  await seedCards(q, new Date(at("2027-01-27", "09:00")));
  await q.query("INSERT INTO contacts VALUES (1,'OC desk','Anything, 06:00 to 24:00','0000000001'),(2,'First aid','Health and medicine','0000000002'),(3,'International desk','English support','0000000003')");
});
console.log("Seeded. Sign in with full@, half1@, half2@, idg@, night@ or oc@example.com; the code is printed by the API.");
await db.close();
