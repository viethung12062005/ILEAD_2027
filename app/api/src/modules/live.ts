/* Live moments in the hall: a poll, questions to the stage, or lanterns. One at a time, except the polls of one ballot. */
import type { Db, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Req, type Route } from "../platform/http.ts";
import { readAudience, reaches, running, wordsOf } from "./audience.ts";
import { audit } from "./oc.ts";
import { flagOpen } from "./flags.ts";
import { APP_CLOSES } from "../../../shared/conference.ts";
import type { Live, LiveAdmin, LiveQuestion } from "../../../shared/types.ts";

/* The newest first. */
export const liveNow = (db: Db): Promise<Row[]> => db.shared("live", ["live_moments"], async () => (await db.query("SELECT * FROM live_moments WHERE state='live' ORDER BY started_at DESC, id DESC")).rows);
const momentId = (v: string) => int(Number(v), "id", 1, 1e9);

export function liveRoutes(db: Db, auth: Auth, push: Push): Route[] {
  const words = async (id: string) => {
    const p = (await db.query("SELECT id, kind, half, committee, ARRAY(SELECT group_id FROM group_members WHERE participant_id=p.id) AS groups FROM participants p WHERE id=$1", [id])).rows[0];
    return wordsOf(p as any);
  };
  const results = async (m: Row) => {
    const n = new Map((await db.query("SELECT option, count(*) AS n FROM live_votes WHERE moment_id=$1 GROUP BY option", [m.id])).rows.map((v) => [v.option, v.n]));
    return (m.options as string[]).map((_, i) => Number(n.get(i) ?? 0));
  };
  const questions = async (moment: number, me: string | null, all: boolean): Promise<LiveQuestion[]> => (await db.query(
    `SELECT q.id, q.body, q.state, q.participant_id IS NOT DISTINCT FROM $2::uuid AS mine, count(l.participant_id) AS likes, coalesce(bool_or(l.participant_id = $2::uuid), false) AS liked
     FROM live_questions q LEFT JOIN live_likes l ON l.question_id = q.id WHERE q.moment_id=$1 AND ($3 OR q.state <> 'hidden')
     GROUP BY q.id ORDER BY (q.state='answered'), count(l.participant_id) DESC, q.at LIMIT 200`, [moment, me, all])).rows.map((q) => ({ ...q, likes: Number(q.likes) }) as any);
  const open = async (r: Req, id: string): Promise<Row> => {
    const me = await auth.participant(r), m = (await db.query("SELECT * FROM live_moments WHERE id=$1", [momentId(id)])).rows[0];
    if (!m || !reaches(m.audience, await words(me))) throw new HttpError(404, "Not found.", "not_found");
    if (m.kind === "lanterns" && !(await flagOpen(db, "lanterns", me))) throw new HttpError(404, "This is not open right now.", "closed");
    if (!running(m, r.now)) throw new HttpError(409, "This has ended.", "ended");
    return { ...m, me };
  };

  return [
    route("GET", "/live", async (r) => {
      const me = await auth.participant(r), [mine, lanterns, all] = await Promise.all([words(me), flagOpen(db, "lanterns", me), liveNow(db)]);
      const moments = all.toReversed().filter((x) => running(x, r.now) && reaches(x.audience, mine) && (lanterns || x.kind !== "lanterns"));
      if (!moments.length) return { body: { live: [] } };
      const votes = new Map((await db.query("SELECT moment_id, option FROM live_votes WHERE moment_id = ANY($1) AND participant_id=$2", [moments.map((m) => m.id), me])).rows.map((v) => [v.moment_id, v.option]));
      const live = await Promise.all(moments.map(async (m): Promise<Live & { ballot: string | null; closesAt: number | null }> => {
        const [counts, asked] = await Promise.all([m.show_results ? db.shared(`votes ${m.id}`, ["live_votes"], () => results(m)) : null, m.kind === "questions" ? questions(m.id, me, false) : []]);
        return { id: m.id, kind: m.kind, title: m.title, options: m.options, myVote: votes.get(m.id) ?? null, results: counts, questions: asked, startedAt: +m.started_at, now: r.now, ballot: m.ballot, closesAt: m.closes_at ? +m.closes_at : null };
      }));
      return { body: { live } };
    }),
    route("PUT", "/live/:id/vote", async (r) => {
      const m = await open(r, r.params[0]), option = int(r.body.option, "option", 0, Math.max(0, m.options.length - 1));
      if (m.kind !== "poll") throw bad("This is not a poll.");
      /* Results may stay on screen after the closing time, but no vote is taken. */
      if (m.closes_at && +m.closes_at <= r.now) throw new HttpError(409, "Voting has closed.", "ended");
      await db.query("INSERT INTO live_votes VALUES ($1,$2,$3) ON CONFLICT (moment_id, participant_id) DO UPDATE SET option=$3", [m.id, m.me, option]);
      return { body: { ok: true } };
    }),
    route("PUT", "/live/:id/questions/:q", async (r) => {
      const m = await open(r, r.params[0]);
      if (m.kind !== "questions") throw bad("Questions are not open.");
      if ((await db.query("SELECT count(*) AS n FROM live_questions WHERE moment_id=$1 AND participant_id=$2", [m.id, m.me])).rows[0].n >= 5) throw new HttpError(409, "You have asked 5 questions. Give others a turn.", "limit");
      await db.query("INSERT INTO live_questions (id, moment_id, participant_id, body, at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING", [uuid(r.params[1], "id"), m.id, m.me, text(r.body.text, "text", 240, 3), new Date(r.now)]);
      return { body: { ok: true } };
    }),
    route("PUT", "/live/like/:q", async (r) => {
      const q = uuid(r.params[0], "id"), row = (await db.query("SELECT moment_id FROM live_questions WHERE id=$1", [q])).rows[0];
      if (!row) throw new HttpError(404, "Not found.", "not_found");
      const m = await open(r, String(row.moment_id));
      await db.query(r.body.on === false ? "DELETE FROM live_likes WHERE question_id=$1 AND participant_id=$2" : "INSERT INTO live_likes VALUES ($1,$2) ON CONFLICT DO NOTHING", [q, m.me]);
      return { body: { ok: true } };
    }),

    route("GET", "/oc/live", async (r) => {
      await auth.duty(r, "stage");
      const moments = await Promise.all((await db.query("SELECT * FROM live_moments ORDER BY (state='live') DESC, id DESC LIMIT 40")).rows.map(async (m): Promise<LiveAdmin> => ({
        id: m.id, kind: m.kind, title: m.title, options: m.options, audience: m.audience, state: m.state, showResults: m.show_results,
        ...{ ballot: m.ballot, closesAt: m.closes_at ? +m.closes_at : null },
        results: m.kind === "poll" ? await results(m) : [], questions: m.kind === "questions" ? await questions(m.id, null, true) : []
      })));
      return { body: { moments } };
    }),
    route("POST", "/oc/live", async (r) => {
      const who = await auth.duty(r, "stage"), kind = r.body.kind;
      if (kind !== "poll" && kind !== "questions" && kind !== "lanterns") throw bad("Unknown kind.");
      const options = kind === "poll" && Array.isArray(r.body.options) ? r.body.options.map((o) => text(o, "option", 60)) : [];
      if (kind === "poll" && (options.length < 2 || options.length > 12)) throw bad("A poll needs 2 to 12 options.");
      const ballot = r.body.ballot ? text(r.body.ballot, "ballot", 40) : null;
      const closesAt = r.body.closesAt === undefined || r.body.closesAt === null ? null : new Date(int(r.body.closesAt, "closesAt", r.now + 1, APP_CLOSES));
      const m = (await db.query("INSERT INTO live_moments (kind,title,options,audience,author,ballot,closes_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [kind, text(r.body.title, "title", 120), options, await readAudience(db, r.body.audience), who.actor, ballot, closesAt])).rows[0];
      return { body: { id: m.id } };
    }),
    route("POST", "/oc/live/:id", async (r) => {
      const who = await auth.duty(r, "stage"), id = momentId(r.params[0]), { state, showResults } = r.body;
      if (state !== undefined && state !== "live" && state !== "closed") throw bad("Unknown state.");
      const m = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:live'))");
        /* Polls of one ballot run side by side; anything else makes way. */
        if (state === "live") await q.query(`UPDATE live_moments o SET state='closed' WHERE o.state='live' AND o.id<>$1 AND NOT EXISTS
          (SELECT 1 FROM live_moments n WHERE n.id=$1 AND n.kind='poll' AND o.kind='poll' AND n.ballot = o.ballot)`, [id]);
        return (await q.query("UPDATE live_moments SET state=coalesce($2,state), show_results=coalesce($3,show_results), started_at=CASE WHEN $2='live' THEN $4 ELSE started_at END WHERE id=$1 RETURNING *",
          [id, state ?? null, typeof showResults === "boolean" ? showResults : null, new Date(r.now)])).rows[0];
      });
      if (!m) throw new HttpError(404, "Not found.", "not_found");
      await audit(db, who.actor, `live_${state ?? "results"}`, m.title, r.now);
      if (state === "live") push.send({ title: m.title, body: "Happening now in the hall. Tap to join.", audience: m.audience, link: "/live" });
      return { body: { ok: true } };
    }),
    route("POST", "/oc/live/question/:q", async (r) => {
      await auth.duty(r, "stage");
      if (!["new", "shown", "answered", "hidden"].includes(r.body.state as string)) throw bad("Unknown state.");
      await db.tx(async (q) => {
        const id = uuid(r.params[0], "id");
        /* The stage shows one question at a time. */
        if (r.body.state === "shown") await q.query("UPDATE live_questions SET state='answered' WHERE state='shown' AND moment_id=(SELECT moment_id FROM live_questions WHERE id=$1)", [id]);
        await q.query("UPDATE live_questions SET state=$2 WHERE id=$1", [id, r.body.state]);
      });
      return { body: { ok: true } };
    })
  ];
}
