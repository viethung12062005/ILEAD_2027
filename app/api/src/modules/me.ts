/* Everything a delegate reads and writes. All queries are bound to the signed-in participant. */
import type { Db, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { pushHost, type Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { attends, breakfastFor, exceptionsOf, reaches, running, wordsOf } from "./audience.ts";
import { healthAlert } from "./care.ts";
import { flagsFor } from "./flags.ts";
import { chatBriefs } from "./chat.ts";
import { albums, photoNews } from "./photos.ts";
import { experimentsFor } from "./experiments.ts";
import { dayOf, presence } from "../../../shared/conference.ts";
import type { LiveBrief } from "../../../shared/oc.ts";
import { codeValue, HELLO_PREFIX, PASS_PREFIX } from "../../../shared/verdict.ts";
import type { Bootstrap, BreakfastDay, Group, Item, Thread } from "../../../shared/types.ts";

/* BR-21: an answer made before the cutoff may arrive up to 10 minutes late. */
const CUTOFF_GRACE = 10 * 60_000;
const CATEGORIES = ["my details", "room", "bus", "health", "lost item", "app", "other", "food", "session", "payment", "evening", "report", "safety"];
const isDay = (v: string) => /^2027-01-(2[7-9]|3[01])$/.test(v);
const ms = (v: Date | null) => (v ? +v : null);

export const toItem = (r: Row, mine: boolean): Item => ({
  id: r.id, startsAt: +r.starts_at, endsAt: +r.ends_at, title: r.title, about: r.about, place: r.place, kind: r.kind, mine,
  wear: r.wear, bring: r.bring, gate: r.late_after_min !== null,
  change: r.changed_at ? { startsAt: ms(r.old_starts_at), place: r.old_place, reason: r.change_reason, at: +r.changed_at } : null
});

export function meRoutes(db: Db, auth: Auth, push: Push, minVersion = ""): Route[] {
  const load = async (id: string) => {
    const p = (await db.query("SELECT * FROM participants WHERE id=$1", [id])).rows[0];
    const groups = (await db.query("SELECT group_id FROM group_members WHERE participant_id=$1", [id])).rows.map((g) => g.group_id as string);
    const ex = (await exceptionsOf(db, [id])).get(id) ?? { stay: {}, breakfast: {} };
    return { ...p, ex, words: wordsOf({ id: p.id, kind: p.kind, half: p.half, committee: p.committee, groups }) } as Row;
  };

  async function bootstrap(id: string, now: number): Promise<Bootstrap & { lives: LiveBrief[] }> {
    const p = await load(id);
    const [groups, items, version, days, orders, collected, messages, checkins, notes, met, sent, requests, changes, contacts, live] = (await Promise.all([
      db.query(`SELECT g.*, me.leader AS mine, coalesce((SELECT json_agg(json_build_object('name', o.name, 'committee', o.committee, 'leader', m.leader) ORDER BY m.leader DESC, o.name)
          FROM group_members m JOIN participants o ON o.id = m.participant_id AND o.state <> 'WITHDRAWN'
          WHERE m.group_id = g.id AND (g.kind <> 'room' OR o.id = $1 OR (o.kind <> 'night' AND $2 <> 'night' AND ($3::text IS NULL OR o.half IS NULL OR o.half = $3::text)))), '[]'::json) AS members,
          rs.check_status, rs.check_at, bs.report_count, bs.report_at
        FROM groups g LEFT JOIN room_state rs ON rs.group_id=g.id LEFT JOIN bus_state bs ON bs.group_id=g.id JOIN group_members me ON me.group_id = g.id AND me.participant_id = $1 ORDER BY g.id`, [id, p.kind, p.half]),
      db.query("SELECT * FROM agenda_items ORDER BY starts_at, id"),
      db.query("SELECT coalesce(max(version),0) AS v FROM agenda_versions"),
      db.query("SELECT * FROM breakfast_days ORDER BY day"),
      db.query("SELECT day, choice FROM breakfast_orders WHERE participant_id=$1", [id]),
      db.query("SELECT checkpoint FROM checkins WHERE participant_id=$1 AND checkpoint LIKE 'breakfast:%'", [id]),
      db.query(`SELECT m.*, s.at AS seen_at FROM messages m LEFT JOIN message_seen s ON s.message_id=m.id AND s.participant_id=$3
        WHERE m.at <= $1 AND m.audience && $2::text[] AND NOT m.exclude && $2::text[] ORDER BY m.at DESC, m.id DESC LIMIT 40`, [new Date(now), p.words, id]),
      db.query("SELECT c.checkpoint, c.at, a.title, a.place FROM checkins c JOIN agenda_items a ON c.checkpoint = 'session:' || a.id WHERE c.participant_id=$1", [id]),
      db.query("SELECT * FROM notes WHERE participant_id=$1", [id]),
      db.query("SELECT o.id, o.name, o.committee, t.at FROM meetings t JOIN participants o ON o.id = CASE WHEN t.a=$1 THEN t.b ELSE t.a END WHERE $1 IN (t.a, t.b)", [id]),
      db.query("SELECT day FROM feedback WHERE participant_id=$1", [id]),
      db.query("SELECT * FROM help_requests WHERE participant_id=$1 ORDER BY at DESC", [id]),
      db.query("SELECT said, did, at FROM feedback_replies ORDER BY at DESC LIMIT 5"),
      db.query("SELECT name, role, phone FROM contacts ORDER BY position"),
      db.query("SELECT * FROM live_moments WHERE state='live' ORDER BY started_at DESC, id DESC")
    ])).map((r) => r.rows);
    const eligible = breakfastFor(p as any), choice = new Map(orders.map((o) => [o.day, o.choice])), taken = new Set(collected.map((c) => c.checkpoint));
    const threads: Thread[] = [
      ...checkins.map((c) => ({ kind: "session" as const, label: c.title, detail: c.place, at: +c.at, id: c.checkpoint })),
      ...met.map((m) => ({ kind: "person" as const, label: m.name, detail: m.committee, at: +m.at, id: m.id })),
      ...notes.map((n) => ({ kind: n.kind, label: n.body, detail: null, at: +n.at, id: n.id }))
    ].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const flags = await flagsFor(db, { kind: p.kind, duties: p.duties, groups: groups.map((g) => g.id) });
    const experiments = await experimentsFor(db, { id: p.id, kind: p.kind, room: groups.find((g) => g.kind === "room")?.id ?? null }, now);
    const moments = live.filter((l) => running(l, now) && reaches(l.audience, p.words) && flags.live && (l.kind !== "lanterns" || flags.lanterns));
    const moment = moments[0], pictures = flags.photos ? await photoNews(db, id) : undefined;
    return {
      flags, experiments, minVersion: minVersion || null,
      person: { id: p.id, name: p.name, committee: p.committee, country: p.country, kind: p.kind, half: p.half, diet: p.diet, duties: p.duties },
      passCode: PASS_PREFIX + p.pass_token, helloCode: HELLO_PREFIX + p.hello_token, version: version[0].v,
      items: items.map((i) => toItem(i, attends(i, p as any))),
      groups: groups.map((g): Group => ({ id: g.id, kind: g.kind, name: g.name, meta: g.meta, isLeader: g.mine, members: g.members,
        /* What this leader already told the OC, so the question is not asked twice. */
        ...((g.mine || p.kind === "faci") && g.kind === "room" ? { check: g.check_at ? { status: g.check_status, at: +g.check_at } : null } : {}),
        ...(g.mine && g.kind.startsWith("bus") ? { report: g.report_at ? { count: g.report_count, at: +g.report_at } : null } : {}) })),
      breakfast: days.filter((d) => eligible.includes(d.day)).map((d): BreakfastDay => ({
        day: d.day, opensAt: +d.opens_at, closesAt: +d.closes_at, options: d.options, choice: choice.get(d.day) ?? null,
        state: taken.has(`breakfast:${d.day}`) ? "collected" : now < +d.opens_at ? "upcoming" : now < +d.closes_at ? "open" : "closed"
      })),
      messages: messages
        .map((m) => ({ id: m.id, title: m.title, body: m.body, at: +m.at, urgent: m.urgent, link: m.link, ack: m.ack, seen: !!m.seen_at, unread: !p.read_messages_at || m.at > p.read_messages_at })),
      threads, feedbackSent: sent.map((f) => f.day),
      requests: requests.map((h) => ({ id: h.id, category: h.category, text: h.body, state: h.answer ? "answered" : "open", answer: h.answer, at: +h.at })),
      changes: changes.map((c) => ({ said: c.said, did: c.did, at: +c.at })), contacts: contacts as any,
      live: moment ? { id: moment.id, kind: moment.kind, title: moment.title } : null, pushKey: push.publicKey,
      lives: moments.slice().reverse().map((m) => ({ id: m.id, kind: m.kind, title: m.title, ballot: m.ballot, closesAt: ms(m.closes_at) })),
      ...(pictures ? { photos: pictures } : {}), albums: await albums(db), ...(flags.chat ? { chats: await chatBriefs(db, id) } : {})
    };
  }

  return [
    route("GET", "/bootstrap", async (r) => ({ body: await bootstrap(await auth.participant(r), r.now) })),

    route("PUT", "/breakfast/:day", async (r) => {
      const id = await auth.participant(r), day = r.params[0], choice = text(r.body.choice, "choice", 60);
      const p = await load(id);
      if (!breakfastFor(p as any).includes(day)) throw new HttpError(403, "Breakfast on this day is not part of your package.", "not_eligible");
      const d = (await db.query("SELECT * FROM breakfast_days WHERE day=$1", [day])).rows[0];
      if (!d || r.now < +d.opens_at) throw new HttpError(409, "This breakfast form is not open yet.", "not_open");
      const answeredAt = typeof r.body.answeredAt === "number" ? r.body.answeredAt : r.now;
      if (r.now >= +d.closes_at && !(answeredAt < +d.closes_at && r.now < +d.closes_at + CUTOFF_GRACE)) throw new HttpError(409, "This breakfast form is closed. Please talk to the OC desk.", "closed");
      if (choice !== "skip" && !d.options.includes(choice)) throw bad("This meal is not on the menu.");
      await db.query(`INSERT INTO breakfast_orders (day, participant_id, choice, updated_at) VALUES ($1,$2,$3,$4)
        ON CONFLICT (day, participant_id) DO UPDATE SET choice=$3, updated_at=$4`, [day, id, choice, new Date(r.now)]);
      return { body: { ok: true } };
    }),

    route("PUT", "/feedback/:day", async (r) => {
      const id = await auth.participant(r), day = r.params[0];
      if (!isDay(day) || day > dayOf(r.now)) throw new HttpError(409, "This feedback form is not open.", "not_open");
      const p = await load(id), [from, to] = presence(p as any);
      if (!(p.ex.stay[day] ?? (day >= dayOf(from) && day <= dayOf(to)))) throw new HttpError(403, "You were not at the conference on this day.", "not_eligible");
      const change = r.body.change ? text(r.body.change, "change", 1000) : null;
      const done = await db.query("INSERT INTO feedback (day, participant_id, energy, clarity, value, change, at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
        [day, id, int(r.body.energy, "energy", 1, 5), int(r.body.clarity, "clarity", 1, 5), int(r.body.value, "value", 1, 5), change, new Date(r.now)]);
      return { body: { ok: true, already: !done.rowCount } };
    }),

    route("PUT", "/notes/:id", async (r) => {
      const id = await auth.participant(r), note = uuid(r.params[0], "id"), kind = r.body.kind;
      if (kind !== "reflection" && kind !== "commitment") throw bad("Unknown kind of note.");
      const n = (await db.query("SELECT count(*) AS n FROM notes WHERE participant_id=$1", [id])).rows[0].n;
      if (n >= 100) throw new HttpError(409, "You have reached 100 notes.", "limit");
      await db.query("INSERT INTO notes (id, participant_id, kind, body, at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING", [note, id, kind, text(r.body.text, "text", 500), new Date(r.now)]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/notes/:id", async (r) => {
      await db.query("DELETE FROM notes WHERE id=$1 AND participant_id=$2", [uuid(r.params[0], "id"), await auth.participant(r)]);
      return { body: { ok: true } };
    }),

    /* Only the hello code works here; a pass code is refused so nobody shares it by habit. */
    route("POST", "/hello", async (r) => {
      const id = await auth.participant(r), token = codeValue(text(r.body.code, "code", 80), HELLO_PREFIX);
      const other = token && (await db.query("SELECT id, name, committee FROM participants WHERE hello_token=$1 AND state<>'WITHDRAWN'", [token])).rows[0];
      if (!other) throw new HttpError(404, "This is not a hello code.", "not_hello");
      if (other.id === id) throw new HttpError(409, "That is your own code.", "self");
      const done = await db.query("INSERT INTO meetings (a, b, at) VALUES (least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid), $3) ON CONFLICT DO NOTHING", [id, other.id, new Date(r.now)]);
      return { body: { name: other.name, committee: other.committee, already: !done.rowCount } };
    }),

    route("PUT", "/messages/read", async (r) => {
      await db.query("UPDATE participants SET read_messages_at=$2 WHERE id=$1", [await auth.participant(r), new Date(r.now)]);
      return { body: { ok: true } };
    }),
    /* Only the addresses of real push services are accepted, so this server cannot be told to call anything else. */
    route("PUT", "/push", async (r) => {
      const id = await auth.participant(r), endpoint = text(r.body.endpoint, "endpoint", 1000);
      if (!pushHost(endpoint)) throw bad("Unknown push service.");
      await db.query(`INSERT INTO push_subscriptions (endpoint, participant_id, p256dh, auth) VALUES ($1,$2,$3,$4)
        ON CONFLICT (endpoint) DO UPDATE SET participant_id=$2, p256dh=$3, auth=$4`, [endpoint, id, text(r.body.p256dh, "p256dh", 200), text(r.body.auth, "auth", 100)]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/push", async (r) => {
      const endpoint = text(r.body.endpoint, "endpoint", 1000), id = await auth.participant(r);
      const gone = await db.query("DELETE FROM push_subscriptions WHERE endpoint=$1 AND participant_id=$2", [endpoint, id]);
      if (gone.rowCount) await db.query("UPDATE experiment_exposures SET push_off=true WHERE participant_id=$1 AND day=$2", [id, dayOf(r.now)]);
      return { body: { ok: true } };
    }),
    route("PUT", "/requests/:id", async (r) => {
      const id = await auth.participant(r), category = text(r.body.category, "category", 30);
      if (!CATEGORIES.includes(category)) throw bad("Unknown category.");
      const added = await db.query("INSERT INTO help_requests (id, participant_id, category, body, at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING",
        [uuid(r.params[0], "id"), id, category, text(r.body.text, "text", 1000, 3), new Date(r.now)]);
      if (added.rowCount && category === "health") await healthAlert(db, push);
      return { body: { ok: true } };
    })
  ];
}
