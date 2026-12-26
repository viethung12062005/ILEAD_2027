/* Locket: a small picture for accepted friends. The friend request is the consent; nobody gets a picture they did not agree to. */
import type { Db } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, route, text, uuid, type Route } from "../platform/http.ts";
import { cleanJpeg } from "../platform/jpeg.ts";
import { quietUntil } from "../../../shared/conference.ts";
import { friendPair, LOCKET_CAPTION, LOCKET_IMAGE_BYTES, LOCKET_MAX_TO, LOCKET_PER_HOUR, LOCKET_THUMB_BYTES, LOCKET_TOTAL, type FriendState, type LocketBoard, type LocketItem } from "../../../shared/locket.ts";

const HOUR = 3600_000, YEAR = 31_536_000;
const missing = () => new HttpError(404, "This picture is no longer here.", "not_found");
const blockedPair = "EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=$1 AND b.blocked=$2) OR (b.blocker=$2 AND b.blocked=$1))";

export function locketRoutes(db: Db, auth: Auth, push: Push): Route[] {
  const sending = limiter(30, 10 * 60_000), asking = limiter(40, 10 * 60_000), reading = limiter(240, 60_000);
  const picture = (column: "image" | "thumb") => route("GET", `/locket/:id/${column}`, async (r) => {
    const me = await auth.participant(r);
    const f = (await db.query(`SELECT k.${column} AS data FROM lockets k WHERE k.id=$1 AND (k.sender=$2 OR EXISTS (SELECT 1 FROM locket_to t WHERE t.locket_id=k.id AND t.person=$2))`, [uuid(r.params[0], "id"), me])).rows[0];
    if (!f) throw missing();
    return { image: { data: f.data, seconds: YEAR } };
  });
  const item = (x: any): LocketItem => ({ id: x.id, at: +x.at, caption: x.caption, mine: x.mine, seen: x.seen });

  return [
    route("GET", "/locket", async (r) => {
      const me = await auth.participant(r);
      reading(me);
      const rows = (await db.query(`SELECT o.id, o.name, o.committee, f.state, f.asked_by, l.id AS lid, l.at, l.caption, l.seen
        FROM locket_friends f JOIN participants o ON o.id = CASE WHEN f.a=$1 THEN f.b ELSE f.a END AND o.state <> 'WITHDRAWN'
        LEFT JOIN LATERAL (SELECT k.id, k.at, k.caption, t.seen_at IS NOT NULL AS seen FROM lockets k JOIN locket_to t ON t.locket_id=k.id AND t.person=$1
          WHERE k.sender=o.id ORDER BY k.at DESC LIMIT 1) l ON true
        WHERE $1 IN (f.a, f.b) ORDER BY l.at DESC NULLS LAST, o.name`, [me])).rows;
      const friends = rows.map((x) => ({ id: x.id, name: x.name, committee: x.committee,
        state: (x.state === "friends" ? "friends" : x.asked_by === me ? "sent" : "asked") as FriendState,
        latest: x.lid ? { id: x.lid, at: +x.at, caption: x.caption, mine: false, seen: x.seen } : null }));
      return { body: { friends, unseen: friends.filter((f) => f.latest && !f.latest.seen).length } satisfies LocketBoard };
    }),
    /* Asks, or accepts when the other person already asked. */
    route("POST", "/locket/friends/:person", async (r) => {
      const me = await auth.participant(r), other = uuid(r.params[0], "person");
      if (other === me) throw bad("You cannot add yourself.");
      asking(me);
      const [a, b] = friendPair(me, other);
      const there = (await db.query("SELECT 1 FROM participants WHERE id=$1 AND state <> 'WITHDRAWN' AND kind <> 'oc'", [other])).rowCount;
      if (!there) throw new HttpError(404, "This person is not in the conference.", "not_found");
      if ((await db.query(`SELECT ${blockedPair} AS x`, [me, other])).rows[0].x) throw new HttpError(403, "You cannot add this person.", "blocked");
      const state = (await db.query(`INSERT INTO locket_friends (a, b, state, asked_by) VALUES ($1,$2,'asked',$3)
        ON CONFLICT (a, b) DO UPDATE SET state = CASE WHEN locket_friends.asked_by <> $3 THEN 'friends' ELSE locket_friends.state END RETURNING state`, [a, b, me])).rows[0].state;
      return { body: { state: state === "friends" ? "friends" : "sent" } };
    }),
    route("DELETE", "/locket/friends/:person", async (r) => {
      const me = await auth.participant(r), [a, b] = friendPair(me, uuid(r.params[0], "person"));
      await db.query("DELETE FROM locket_friends WHERE a=$1 AND b=$2", [a, b]);
      return { body: { ok: true } };
    }),
    route("GET", "/locket/with/:person", async (r) => {
      const me = await auth.participant(r), other = uuid(r.params[0], "person"), [a, b] = friendPair(me, other);
      reading(me);
      if (!(await db.query("SELECT 1 FROM locket_friends WHERE a=$1 AND b=$2 AND state='friends'", [a, b])).rowCount) throw new HttpError(403, "You are not friends yet.", "forbidden");
      const rows = (await db.query(`SELECT k.id, k.at, k.caption, k.sender=$1 AS mine, (k.sender=$1 OR t.seen_at IS NOT NULL) AS seen FROM lockets k
        LEFT JOIN locket_to t ON t.locket_id=k.id AND t.person=$1
        WHERE (k.sender=$1 AND EXISTS (SELECT 1 FROM locket_to x WHERE x.locket_id=k.id AND x.person=$2)) OR (k.sender=$2 AND t.person IS NOT NULL)
        ORDER BY k.at DESC LIMIT ${LOCKET_TOTAL}`, [me, other])).rows;
      return { body: rows.map(item) };
    }),
    { ...route("PUT", "/locket/:id", async (r) => {
      const me = await auth.participant(r), id = uuid(r.params[0], "id"), b = r.body;
      sending(me);
      const image = cleanJpeg(b.image, "image", LOCKET_IMAGE_BYTES, 480), thumb = cleanJpeg(b.thumb, "thumb", LOCKET_THUMB_BYTES, 160);
      const caption = b.caption ? text(b.caption, "caption", LOCKET_CAPTION, 0).replace(/\s+/g, " ") : "";
      if (!Array.isArray(b.to) || !b.to.length || b.to.length > LOCKET_MAX_TO) throw bad(`Choose between 1 and ${LOCKET_MAX_TO} friends.`);
      const to = [...new Set(b.to.map((x, i) => uuid(x, `to[${i}]`)))].filter((x) => x !== me);
      if (!to.length) throw bad("Choose a friend.");
      const sent: string[] = [];
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`locket:${me}`]);
        const there = (await q.query("SELECT sender FROM lockets WHERE id=$1", [id])).rows[0];
        if (there) { if (there.sender !== me) throw bad("Use another id."); return; }
        /* Everybody must be an accepted friend now, and nobody blocked. */
        const ok = Number((await q.query(`SELECT count(*) AS n FROM locket_friends f WHERE f.state='friends' AND (CASE WHEN f.a=$1 THEN f.b ELSE f.a END) = ANY($2::uuid[]) AND $1 IN (f.a, f.b)
          AND NOT EXISTS (SELECT 1 FROM blocks k WHERE (k.blocker=$1 AND k.blocked=(CASE WHEN f.a=$1 THEN f.b ELSE f.a END)) OR (k.blocked=$1 AND k.blocker=(CASE WHEN f.a=$1 THEN f.b ELSE f.a END)))`, [me, to])).rows[0].n);
        if (ok !== to.length) throw new HttpError(403, "You can send a Locket only to accepted friends.", "not_friends");
        const n = (await q.query("SELECT count(*) FILTER (WHERE at > $2) AS hour, count(*) AS total FROM lockets WHERE sender=$1", [me, new Date(r.now - HOUR)])).rows[0];
        if (Number(n.hour) >= LOCKET_PER_HOUR) throw new HttpError(409, `You sent ${LOCKET_PER_HOUR} Lockets in one hour. Try again later.`, "limit");
        if (Number(n.total) >= LOCKET_TOTAL) throw new HttpError(409, `You sent ${LOCKET_TOTAL} Lockets. That is the limit for the conference.`, "limit");
        await q.query("INSERT INTO lockets (id, sender, caption, image, thumb, at) VALUES ($1,$2,$3,$4,$5,$6)", [id, me, caption, image, thumb, new Date(r.now)]);
        await q.query("INSERT INTO locket_to (locket_id, person) SELECT $1, unnest($2::uuid[])", [id, to]);
        sent.push(...to);
      });
      /* One notice per sender and receiver in three hours, none at night. */
      if (sent.length && quietUntil(r.now) === null) {
        const told = (await db.query(`UPDATE locket_to t SET told_at=$3 WHERE t.locket_id=$1 AND t.person = ANY($2::uuid[]) AND NOT EXISTS
          (SELECT 1 FROM locket_to o JOIN lockets k ON k.id=o.locket_id WHERE o.person=t.person AND k.sender=$4 AND o.told_at > $5) RETURNING t.person`, [id, sent, new Date(r.now), me, new Date(r.now - 3 * HOUR)])).rows;
        const name = (await db.query("SELECT name FROM participants WHERE id=$1", [me])).rows[0]?.name ?? "A friend";
        if (told.length) push.send({ title: name, body: "sent you a Locket", audience: told.map((x: any) => `person:${x.person}`), link: "/locket" });
      }
      return { body: { ok: true } };
    }), maxBody: 120_000 },
    route("POST", "/locket/:id/seen", async (r) => {
      const me = await auth.participant(r);
      await db.query("UPDATE locket_to SET seen_at=$3 WHERE locket_id=$1 AND person=$2 AND seen_at IS NULL", [uuid(r.params[0], "id"), me, new Date(r.now)]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/locket/:id", async (r) => {
      const me = await auth.participant(r);
      await db.query("DELETE FROM lockets WHERE id=$1 AND sender=$2", [uuid(r.params[0], "id"), me]);
      return { body: { ok: true } };
    }),
    picture("thumb"), picture("image")
  ];
}
