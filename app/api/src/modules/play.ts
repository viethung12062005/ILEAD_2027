/* GET /play: badges, missions and the committee board, all counted from existing tables. A badge follows its data, so a deleted note is not counted any more. */
import type { Db, Row } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import { route, type Route } from "../platform/http.ts";
import { attends, breakfastFor, exceptionsOf, GONE, presentAt, wordsOf } from "./audience.ts";
import { flagsFor } from "./flags.ts";
import { at, dayOf } from "../../../shared/conference.ts";
import { BOARD_MIN, MISSIONS, missionsOf, POINTS, type Badge, type BadgeId, type BoardLine, type MissionId, type PlayBoard } from "../../../shared/play.ts";
import type { FlagName } from "../../../shared/flags.ts";

const BOARD_KEEP = 60_000, DAY = 86_400_000;

/* Only people who have been scanned at least once count, so somebody who never came does not pull a committee down. */
const loadBoard = async (db: Db): Promise<BoardLine[]> => (await db.query(`
  WITH m AS (SELECT p.id, p.committee FROM participants p WHERE p.kind NOT IN ('oc','night') AND p.state <> ALL($1) AND EXISTS (SELECT 1 FROM checkins c WHERE c.participant_id=p.id)),
  t AS (SELECT c.participant_id AS id, count(*) AS n FROM checkins c JOIN agenda_items i ON c.checkpoint='session:' || i.id AND i.late_after_min IS NOT NULL WHERE NOT c.late GROUP BY 1),
  g AS (SELECT x.id, count(*) AS n FROM (SELECT a AS id, b AS o FROM meetings UNION ALL SELECT b, a FROM meetings) x JOIN participants p ON p.id=x.id JOIN participants o ON o.id=x.o AND o.committee <> p.committee GROUP BY 1),
  l AS (SELECT k.sender AS id, count(DISTINCT w.person) AS n FROM lockets k JOIN locket_to w ON w.locket_id=k.id JOIN participants p ON p.id=k.sender JOIN participants o ON o.id=w.person AND o.committee <> p.committee GROUP BY 1)
  SELECT m.committee, count(*)::int AS people,
    round(avg(coalesce(t.n,0)*${POINTS.onTime} + least(coalesce(g.n,0),${POINTS.metMax})*${POINTS.met} + least(coalesce(l.n,0),${POINTS.locketMax})*${POINTS.locket}), 1)::float8 AS points
  FROM m LEFT JOIN t USING (id) LEFT JOIN g USING (id) LEFT JOIN l USING (id) GROUP BY 1 HAVING count(*) >= ${BOARD_MIN} ORDER BY points DESC, m.committee`, [GONE])).rows as BoardLine[];

export function playRoutes(db: Db, auth: Auth): Route[] {
  const reading = limiter(60, 60_000);
  let kept: { at: number; board: Promise<BoardLine[]> } | null = null;
  /* Everybody reads the same board and every scan changes it, so it is counted at most once a minute. */
  const board = (now: number) => {
    if (kept && Math.abs(now - kept.at) < BOARD_KEEP) return kept.board;
    const mine = { at: now, board: loadBoard(db) };
    mine.board.catch(() => { if (kept === mine) kept = null; });
    kept = mine;
    return mine.board;
  };
  return [
    route("GET", "/play", async (r) => {
      const me = await auth.participant(r);
      reading(me);
      const day = dayOf(r.now), from = new Date(at(day, "00:00")), to = new Date(+from + DAY);
      const [who, items, seen, count, ex, list] = await Promise.all([
        db.query("SELECT id, kind, half, committee, duties, ARRAY(SELECT group_id FROM group_members WHERE participant_id=p.id) AS groups FROM participants p WHERE id=$1", [me]),
        db.query("SELECT id, starts_at, audience FROM agenda_items WHERE late_after_min IS NOT NULL"),
        db.query("SELECT checkpoint, late FROM checkins WHERE participant_id=$1", [me]),
        db.query(`WITH t AS (SELECT o.committee, x.at FROM meetings x JOIN participants o ON o.id = CASE WHEN x.a=$1 THEN x.b ELSE x.a END WHERE $1 IN (x.a, x.b)), c AS (SELECT committee FROM participants WHERE id=$1)
          SELECT (SELECT count(*) FROM t)::int AS met, (SELECT count(DISTINCT committee) FROM t WHERE committee <> (SELECT committee FROM c))::int AS committees,
          EXISTS (SELECT 1 FROM t WHERE at >= $2 AND at < $3 AND committee <> (SELECT committee FROM c)) AS met_today,
          EXISTS (SELECT 1 FROM lockets WHERE sender=$1) AS locket,
          EXISTS (SELECT 1 FROM lockets k JOIN locket_to w ON w.locket_id=k.id JOIN participants o ON o.id=w.person WHERE k.sender=$1 AND k.at >= $2 AND k.at < $3 AND o.committee <> (SELECT committee FROM c)) AS locket_today,
          (SELECT count(*) FROM notes WHERE participant_id=$1)::int AS notes, EXISTS (SELECT 1 FROM notes WHERE participant_id=$1 AND at >= $2 AND at < $3) AS note_today,
          (SELECT count(*) FROM feedback WHERE participant_id=$1)::int AS voice, EXISTS (SELECT 1 FROM feedback WHERE participant_id=$1 AND day=$4) AS voice_today,
          EXISTS (SELECT 1 FROM photos WHERE participant_id=$1 AND day=$4) AS photo_today`, [me, from, to, day]),
        exceptionsOf(db, [me]), board(r.now)
      ]);
      const row = who.rows[0], c = count.rows[0], p = { kind: row.kind, half: row.half, words: wordsOf(row as unknown as Parameters<typeof wordsOf>[0]), ex: ex.get(me) };
      const open: Record<FlagName, boolean> = await flagsFor(db, { kind: row.kind, duties: row.duties, groups: row.groups });
      const gates = items.rows.filter((i: Row) => attends(i, p)), onTime = new Set(seen.rows.filter((s) => !s.late).map((s) => s.checkpoint as string));
      const stays = row.kind !== "night", meals = breakfastFor(p), today = gates.filter((i) => dayOf(+i.starts_at) === day);
      const badge = (id: BadgeId, have: number, goal: number, shown = true): Badge[] => (shown && goal > 0 ? [{ id, have: Math.min(have, goal), goal }] : []);
      const done: Record<MissionId, boolean> = { meet: c.met_today, locket: c.locket_today, dot: today.some((i) => onTime.has(`session:${i.id}`)), photo: c.photo_today, weave: c.note_today, voice: c.voice_today };
      const can = (m: MissionId) => { const f = MISSIONS[m].flag; return (!f || open[f]) && (m !== "dot" || today.length > 0) && (m !== "voice" || stays); };
      return { body: {
        badges: [
          ...badge("dot", gates.filter((i) => onTime.has(`session:${i.id}`)).length, Math.min(5, gates.length)),
          ...badge("meals", seen.rows.filter((s) => meals.some((d) => s.checkpoint === `breakfast:${d}`)).length, meals.length),
          ...badge("ten", c.met, 10, open.hello), ...badge("map", c.committees, 5, open.hello), ...badge("locket", +c.locket, 1, open.photos),
          ...badge("weave", c.notes, 3, open.weave), ...badge("voice", c.voice, 3, open.feedback && stays)
        ] satisfies Badge[],
        missions: presentAt(p, r.now) ? missionsOf(day, can).map((id) => ({ id, done: done[id] })) : [],
        board: list, committee: row.committee
      } satisfies PlayBoard };
    })
  ];
}
