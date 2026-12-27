/* Everything a delegate reads and writes. All queries are bound to the signed-in participant. */
import type { Db, Row } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import { pushHost, TOPICS, type Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { attends, breakfastFor, exceptionsOf, onDay, reaches, running, wordsOf, type Attendee } from "./audience.ts";
import { careAlert, helpState } from "./care.ts";
import { flagsFor } from "./flags.ts";
import { cardOf } from "./cards.ts";
import { chatBriefs } from "./chat.ts";
import { albums, photoNews } from "./photos.ts";
import { experimentsFor } from "./experiments.ts";
import { buddiesOf, toTravel } from "./travel.ts";
import { venueMaps } from "./maps.ts";
import { cleanJpeg } from "../platform/jpeg.ts";
import { liveNow } from "./live.ts";
import { dayOf, presence } from "../../../shared/conference.ts";
import { URGENT, type LiveBrief } from "../../../shared/oc.ts";
import { codeValue, HELLO_PREFIX, PASS_PREFIX } from "../../../shared/verdict.ts";
import type { Bootstrap, BreakfastDay, Group, Item, Thread } from "../../../shared/types.ts";

/* BR-21: an answer made before the cutoff may arrive up to 10 minutes late. */
const CUTOFF_GRACE = 10 * 60_000;
const CATEGORIES = ["my details", "room", "bus", "health", "lost item", "app", "other", "food", "session", "payment", "evening", "report", "safety"];
const HELP_PHOTO = 300_000;
const isDay = (v: string) => /^2027-01-(2[7-9]|3[01])$/.test(v);
const ms = (v: Date | null) => (v ? +v : null);

export const toItem = (r: Row, mine: boolean): Item => ({
  id: r.id, startsAt: +r.starts_at, endsAt: +r.ends_at, title: r.title, about: r.about, place: r.place, kind: r.kind, mine,
  wear: r.wear, bring: r.bring, gate: r.late_after_min !== null,
  change: r.changed_at ? { startsAt: ms(r.old_starts_at), place: r.old_place, reason: r.change_reason, at: +r.changed_at } : null
});

export function meRoutes(db: Db, auth: Auth, push: Push, minVersion = ""): Route[] {
  const load = async (id: string) => {
    const [person, exceptions] = await Promise.all([db.query("SELECT p.*, ARRAY(SELECT group_id FROM group_members WHERE participant_id=p.id) AS in_groups FROM participants p WHERE id=$1", [id]), exceptionsOf(db, [id])]);
    const p = person.rows[0];
    return { ...p, ex: exceptions.get(id) ?? { stay: {}, breakfast: {} }, words: wordsOf({ id: p.id, kind: p.kind, half: p.half, committee: p.committee, groups: p.in_groups }) } as Row;
  };

  async function bootstrap(id: string, now: number): Promise<Bootstrap & { lives: LiveBrief[] }> {
    const loading = load(id), rows = async (text: string, params: unknown[]) => (await db.query(text, params)).rows;
    const same = (name: string, tables: string[], text: string) => db.shared(name, tables, async () => (await db.query(text)).rows);
    /* What depends on the person waits for the person; everything else is asked at the same time. */
    const [p, groups, orders, checkins, notes, met, sent, requests, messages, own, items, version, days, changes, contacts, live, links, trip, buddies, maps] = await Promise.all([
      loading,
      rows(`SELECT g.*, me.leader AS mine, coalesce((SELECT json_agg(json_build_object('name', o.name, 'committee', o.committee, 'leader', m.leader) ORDER BY m.leader DESC, o.name)
          FROM group_members m JOIN participants o ON o.id = m.participant_id AND o.state <> 'WITHDRAWN'
          WHERE m.group_id = g.id AND (g.kind <> 'room' OR o.id = p.id OR (o.kind <> 'night' AND p.kind <> 'night' AND (p.half IS NULL OR o.half IS NULL OR o.half = p.half)))), '[]'::json) AS members,
          rs.check_status, rs.check_at, rs.ready, rs.key_state, rs.next_update_at, rs.floor, bs.report_count, bs.report_at, bs.state AS bus_state, bs.departs_at, bs.place, bs.plate, bs.note
        FROM groups g JOIN participants p ON p.id = $1 LEFT JOIN room_state rs ON rs.group_id=g.id LEFT JOIN bus_state bs ON bs.group_id=g.id JOIN group_members me ON me.group_id = g.id AND me.participant_id = $1 WHERE g.kind <> 'dm' ORDER BY g.id`, [id]),
      rows("SELECT day, choice FROM breakfast_orders WHERE participant_id=$1", [id]),
      rows("SELECT c.checkpoint, c.at, a.id, a.title, a.place FROM checkins c LEFT JOIN agenda_items a ON c.checkpoint = 'session:' || a.id WHERE c.participant_id=$1 AND (a.id IS NOT NULL OR c.checkpoint LIKE 'breakfast:%')", [id]),
      rows("SELECT * FROM notes WHERE participant_id=$1", [id]),
      rows("SELECT o.id, o.name, o.committee, t.at FROM meetings t JOIN participants o ON o.id = CASE WHEN t.a=$1 THEN t.b ELSE t.a END WHERE $1 IN (t.a, t.b)", [id]),
      rows("SELECT day FROM feedback WHERE participant_id=$1", [id]),
      rows("SELECT * FROM help_requests WHERE participant_id=$1 ORDER BY at DESC", [id]),
      loading.then((p) => rows(`SELECT m.*, s.at AS seen_at FROM messages m LEFT JOIN message_seen s ON s.message_id=m.id AND s.participant_id=$3
        WHERE m.at <= $1 AND m.audience && $2::text[] AND NOT m.exclude && $2::text[] ORDER BY m.at DESC, m.id DESC LIMIT 40`, [new Date(now), p.words, id])),
      loading.then(async (p) => {
        const flags = await flagsFor(db, { kind: p.kind, duties: p.duties, groups: p.in_groups });
        const [pictures, chats] = await Promise.all([flags.photos ? photoNews(db, id) : undefined, flags.chat ? chatBriefs(db, id) : undefined]);
        return { flags, pictures, chats };
      }),
      same("agenda", ["agenda_items"], "SELECT * FROM agenda_items ORDER BY starts_at, id"),
      same("agenda version", ["agenda_versions"], "SELECT coalesce(max(version),0) AS v FROM agenda_versions"),
      same("breakfast", ["breakfast_days"], "SELECT * FROM breakfast_days ORDER BY day"),
      same("changes", ["feedback_replies"], "SELECT said, did, at FROM feedback_replies ORDER BY at DESC LIMIT 5"),
      same("contacts", ["contacts"], "SELECT name, role, phone FROM contacts ORDER BY position"),
      liveNow(db), albums(db),
      rows("SELECT * FROM travel WHERE participant_id=$1", [id]), buddiesOf(db, id), venueMaps(db)
    ]), { flags, pictures, chats } = own;
    const eligible = breakfastFor(p as any), choice = new Map(orders.map((o) => [o.day, o.choice])), taken = new Set(checkins.map((c) => c.checkpoint));
    const threads: Thread[] = [
      ...checkins.filter((c) => c.id).map((c) => ({ kind: "session" as const, label: c.title, detail: c.place, at: +c.at, id: c.checkpoint })),
      ...met.map((m) => ({ kind: "person" as const, label: m.name, detail: m.committee, at: +m.at, id: m.id })),
      ...notes.map((n) => ({ kind: n.kind, label: n.body, detail: null, at: +n.at, id: n.id }))
    ].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const experiments = await experimentsFor(db, { id: p.id, kind: p.kind, room: groups.find((g) => g.kind === "room")?.id ?? null }, now);
    const moments = live.filter((l) => running(l, now) && reaches(l.audience, p.words) && flags.live && (l.kind !== "lanterns" || flags.lanterns));
    const moment = moments[0];
    return {
      flags, experiments, minVersion: minVersion || null,
      person: { id: p.id, name: p.name, committee: p.committee, country: p.country, kind: p.kind, half: p.half, diet: p.diet, duties: p.duties },
      passCode: PASS_PREFIX + p.pass_token, helloCode: HELLO_PREFIX + p.hello_token, version: version[0].v,
      items: items.map((i) => toItem(i, attends(i, p as any))),
      groups: groups.map((g): Group => ({ id: g.id, kind: g.kind, name: g.name, meta: g.meta, isLeader: g.mine, members: g.members,
        ...(g.kind === "room" ? { room: { ready: !!g.ready, key: g.key_state ?? "desk", nextUpdateAt: ms(g.next_update_at), floor: g.floor } } : {}),
        ...(g.kind.startsWith("bus") ? { bus: { state: g.bus_state ?? "planned", departsAt: ms(g.departs_at), place: g.place, plate: g.plate, note: g.note } } : {}),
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
      requests: requests.map((h) => ({ id: h.id, category: h.category, text: h.body, state: helpState(h), answer: h.answer, at: +h.at })),
      changes: changes.map((c) => ({ said: c.said, did: c.did, at: +c.at })), contacts: contacts as any,
      live: moment ? { id: moment.id, kind: moment.kind, title: moment.title } : null, pushKey: push.publicKey,
      lives: moments.slice().reverse().map((m) => ({ id: m.id, kind: m.kind, title: m.title, ballot: m.ballot, closesAt: ms(m.closes_at) })),
      ...(pictures ? { photos: pictures } : {}), albums: links, travel: toTravel(trip[0]), buddies, maps, ...(chats ? { chats } : {})
    };
  }

  const asking = limiter(20, 10 * 60_000);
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

    /* A rating for one session, kept per person so a second answer replaces the first. */
    route("PUT", "/feedback/session/:item", async (r) => {
      const id = await auth.participant(r), item = r.params[0];
      const row = (await db.query("SELECT * FROM agenda_items WHERE id=$1", [item])).rows[0];
      if (!row) throw new HttpError(404, "This session does not exist.", "not_found");
      if (+row.starts_at > r.now) throw new HttpError(409, "This session has not started yet.", "not_open");
      if (!attends(row, (await load(id)) as unknown as Attendee)) throw new HttpError(403, "This session is for another group.", "not_eligible");
      const comment = r.body.comment ? text(r.body.comment, "comment", 600) : null;
      await db.query(`INSERT INTO session_ratings (item_id, participant_id, stars, comment, anonymous, at) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (item_id, participant_id) DO UPDATE SET stars=$3, comment=$4, anonymous=$5, at=$6`,
        [item, id, int(r.body.stars, "stars", 1, 5), comment, r.body.anonymous === true, new Date(r.now)]);
      return { body: { ok: true } };
    }),
    /* Closing feedback opens on the last day of each person and can be sent once. */
    route("PUT", "/feedback/closing", async (r) => {
      const id = await auth.participant(r);
      if (dayOf(r.now) < dayOf(presence((await load(id)) as unknown as Attendee)[1])) throw new HttpError(409, "The closing feedback opens on your last day.", "not_open");
      const done = await db.query(`INSERT INTO final_feedback (participant_id, overall, recommend, best, change, anonymous, at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [id, int(r.body.overall, "overall", 1, 5), int(r.body.recommend, "recommend", 0, 10), r.body.best ? text(r.body.best, "best", 1000) : null, r.body.change ? text(r.body.change, "change", 1000) : null, r.body.anonymous === true, new Date(r.now)]);
      return { body: { ok: true, already: !done.rowCount } };
    }),
    route("GET", "/feedback/mine", async (r) => {
      const id = await auth.participant(r);
      const rated = (await db.query("SELECT item_id, stars, comment, anonymous FROM session_ratings WHERE participant_id=$1", [id])).rows;
      const closing = (await db.query("SELECT 1 FROM final_feedback WHERE participant_id=$1", [id])).rowCount === 1;
      return { body: { rated: rated.map((x) => ({ item: x.item_id, stars: x.stars, comment: x.comment, anonymous: x.anonymous })), closing } };
    }),

    route("PUT", "/feedback/:day", async (r) => {
      const id = await auth.participant(r), day = r.params[0];
      if (!isDay(day) || day > dayOf(r.now)) throw new HttpError(409, "This feedback form is not open.", "not_open");
      if (!onDay((await load(id)) as unknown as Attendee, day)) throw new HttpError(403, "You were not at the conference on this day.", "not_eligible");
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
      const other = token && (await db.query("SELECT id, name, committee, c.role, c.seeks, c.helps FROM participants LEFT JOIN cards c ON c.participant_id=id WHERE hello_token=$1 AND state<>'WITHDRAWN'", [token])).rows[0];
      if (!other) throw new HttpError(404, "This is not a hello code.", "not_hello");
      if (other.id === id) throw new HttpError(409, "That is your own code.", "self");
      const done = await db.query("INSERT INTO meetings (a, b, at) VALUES (least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid), $3) ON CONFLICT DO NOTHING", [id, other.id, new Date(r.now)]);
      return { body: { name: other.name, committee: other.committee, already: !done.rowCount, card: cardOf(other) } };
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
    /* Which push topics a person wants. Anything not listed is on. */
    route("GET", "/notify", async (r) => {
      const id = await auth.participant(r);
      return { body: { off: (await db.query("SELECT notify_off FROM participants WHERE id=$1", [id])).rows[0].notify_off } };
    }),
    route("PUT", "/notify", async (r) => {
      const id = await auth.participant(r), off = Array.isArray(r.body.off) ? r.body.off : null;
      if (!off || off.some((t: unknown) => typeof t !== "string" || !(TOPICS as readonly string[]).includes(t))) throw bad("Unknown topic.");
      await db.query("UPDATE participants SET notify_off=$2 WHERE id=$1", [id, [...new Set(off)]]);
      return { body: { off: [...new Set(off)] } };
    }),
    route("DELETE", "/push", async (r) => {
      const endpoint = text(r.body.endpoint, "endpoint", 1000), id = await auth.participant(r);
      const gone = await db.query("DELETE FROM push_subscriptions WHERE endpoint=$1 AND participant_id=$2", [endpoint, id]);
      if (gone.rowCount) await db.query("UPDATE experiment_exposures SET push_off=true WHERE participant_id=$1 AND day=$2", [id, dayOf(r.now)]);
      return { body: { ok: true } };
    }),
    { ...route("PUT", "/requests/:id", async (r) => {
      const id = await auth.participant(r), category = text(r.body.category, "category", 30);
      if (!CATEGORIES.includes(category)) throw bad("Unknown category.");
      asking(id);
      const request = uuid(r.params[0], "id"), said = text(r.body.text, "text", 1000, 3), photo = category === "lost item" && r.body.photo ? cleanJpeg(r.body.photo, "photo", HELP_PHOTO, 1200) : null;
      const added = await db.tx(async (q) => {
        const x = await q.query("INSERT INTO help_requests (id, participant_id, category, body, at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING", [request, id, category, said, new Date(r.now)]);
        if (x.rowCount && photo) await q.query("INSERT INTO help_photos VALUES ($1,$2,$3)", [request, photo, new Date(r.now)]);
        return x;
      });
      if (added.rowCount && URGENT.includes(category)) await careAlert(db, push, category);
      return { body: { ok: true } };
    }), maxBody: HELP_PHOTO * 1.5 }
  ];
}
