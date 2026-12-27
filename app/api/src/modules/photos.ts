/* Moments: everybody posts, everybody sees. Also the album link of each day. */
import type { Db, Row } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Req, type Route } from "../platform/http.ts";
import { cleanJpeg } from "../platform/jpeg.ts";
import { anyDuty, audit } from "./oc.ts";
import { DAYS, dayOf, PHOTOS_DELETED, quietUntil } from "../../../shared/conference.ts";
import { CAPTION_MAX, PHOTOS_PER_DAY, REACTIONS, type DayAlbum, type Photo, type PhotoNews, type PhotoPage, type Reaction } from "../../../shared/photos.ts";
import type { Duty } from "../../../shared/types.ts";

const HOUR = 3600_000, IMAGE = 700_000, THUMB = 60_000;
export const PHOTO_DUTIES: Duty[] = ["care", "messages", "admin"];
const missing = () => new HttpError(404, "This photo is no longer here.", "not_found");

export async function photoNews(db: Db, me: string): Promise<PhotoNews> {
  const [fresh, p] = await Promise.all([
    db.query("SELECT count(*) AS n FROM (SELECT 1 FROM photos WHERE at > coalesce((SELECT seen_at FROM photo_seen WHERE participant_id=$1), 'epoch') AND participant_id <> $1 LIMIT 100) x", [me]),
    db.shared("latest photo", ["photos"], async () => (await db.query("SELECT f.id, f.caption, f.at, p.name, p.committee FROM photos f JOIN participants p ON p.id=f.participant_id ORDER BY f.at DESC, f.id DESC LIMIT 1")).rows[0])
  ]);
  return { fresh: Number(fresh.rows[0].n), latest: p ? { id: p.id, caption: p.caption, name: p.name, committee: p.committee, at: +p.at } : null };
}
export const albums = (db: Db): Promise<DayAlbum[]> => db.shared("albums", ["day_albums"], async () => (await db.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, url FROM day_albums ORDER BY day")).rows as DayAlbum[]);
export async function deleteOldPhotos(db: Db, now: number): Promise<void> {
  if (now < PHOTOS_DELETED) return;
  for (const t of ["photos", "photo_gone", "room_photos", "help_photos", "lockets", "locket_friends"]) await db.query(`DELETE FROM ${t}`);
}

/* One notice for each photo, not more than one in three hours, and none at night. */
async function tellOwner(db: Db, push: Push, id: string, now: number) {
  if (quietUntil(now) !== null) return;
  const told = (await db.query(`UPDATE photos f SET told_at=$2 WHERE f.id=$1 AND f.told_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM photos o WHERE o.participant_id=f.participant_id AND o.told_at > $3) RETURNING f.participant_id`, [id, new Date(now), new Date(now - 3 * HOUR)])).rows[0];
  if (told) push.send({ title: "Your photo made somebody smile", body: "See who is looking at your moment.", audience: [`person:${told.participant_id}`], link: "/photos/mine" });
}

export function photoRoutes(db: Db, auth: Auth, push: Push): Route[] {
  const posting = limiter(40, 10 * 60_000), reacting = limiter(200, 10 * 60_000);
  const picture = (column: "image" | "thumb") => route("GET", `/photos/:id/${column}`, async (r) => {
    await auth.participant(r);
    const f = (await db.query(`SELECT ${column} AS data FROM photos WHERE id=$1`, [uuid(r.params[0], "id")])).rows[0];
    if (!f) throw missing();
    return { image: { data: f.data, seconds: 86_400 } };
  });
  const mayRemove = async (r: Req) => { const who = await auth.who(r); return { actor: who.actor, oc: PHOTO_DUTIES.some((d) => who.duties.includes(d)) }; };

  return [
    route("GET", "/photos", async (r) => {
      const me = await auth.participant(r), mine = r.query.get("mine") === "1", size = mine ? 60 : 12, cursor = r.query.get("before");
      const from = cursor ? /^(\d{12,14})_([0-9a-f-]{36})$/.exec(cursor) : null;
      if (cursor && !from) throw bad("Unknown page.");
      const rows = (await db.query(`SELECT f.id, f.at, f.taken_at, to_char(f.day, 'YYYY-MM-DD') AS day, f.caption, f.participant_id, p.name, p.committee,
          (SELECT kind FROM photo_reactions x WHERE x.photo_id=f.id AND x.participant_id=$1) AS my_reaction,
          coalesce((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*)::int AS n FROM photo_reactions x WHERE x.photo_id=f.id GROUP BY kind) c), '{}') AS counts
        FROM photos f JOIN participants p ON p.id=f.participant_id
        WHERE (NOT $2::boolean OR f.participant_id=$1) AND ($3::timestamptz IS NULL OR (f.at, f.id) < ($3::timestamptz, $4::uuid))
        ORDER BY f.at DESC, f.id DESC LIMIT $5`, [me, mine, from ? new Date(Number(from[1])) : null, from ? uuid(from[2], "before") : null, size + 1])).rows;
      const page = rows.slice(0, size), last = page.at(-1);
      return { body: {
        photos: page.map((f: Row): Photo => ({ id: f.id, at: +f.at, takenAt: +f.taken_at, day: f.day, caption: f.caption, mine: f.participant_id === me,
          person: { name: f.name, committee: f.committee }, counts: f.counts, myReaction: f.my_reaction })),
        more: rows.length > size ? `${+last!.at}_${last!.id}` : null
      } satisfies PhotoPage };
    }),
    { ...route("PUT", "/photos/:id", async (r) => {
      const me = await auth.participant(r), id = uuid(r.params[0], "id"), b = r.body;
      posting(me);
      const image = cleanJpeg(b.image, "image", IMAGE, 1200), thumb = cleanJpeg(b.thumb, "thumb", THUMB, 400);
      const caption = b.caption ? text(b.caption, "caption", CAPTION_MAX, 0).replace(/\s+/g, " ") : "";
      /* A photo may wait on the phone without signal, so it keeps its own time; a phone with a wrong clock gets ours. */
      const said = b.takenAt === undefined ? r.now : int(b.takenAt, "takenAt", 0, Number.MAX_SAFE_INTEGER);
      const takenAt = said > r.now || said < r.now - 5 * 24 * HOUR ? r.now : said;
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`photos:${me}`]);
        const there = (await q.query("SELECT participant_id FROM photos WHERE id=$1", [id])).rows[0];
        if (there) { if (there.participant_id !== me) throw bad("Use another id."); return; }
        if ((await q.query("SELECT 1 FROM photo_gone WHERE id=$1", [id])).rowCount) return;
        const n = Number((await q.query("SELECT count(*) AS n FROM photos WHERE participant_id=$1 AND at > $2", [me, new Date(r.now - 24 * HOUR)])).rows[0].n);
        if (n >= PHOTOS_PER_DAY) throw new HttpError(409, `You have shared ${PHOTOS_PER_DAY} photos in one day. Try again tomorrow.`, "limit");
        await q.query("INSERT INTO photos (id, participant_id, caption, image, thumb, day, taken_at, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [id, me, caption, image, thumb, dayOf(takenAt), new Date(takenAt), new Date(r.now)]);
      });
      return { body: { ok: true } };
    }), maxBody: 1_100_000 },
    route("DELETE", "/photos/:id", async (r) => {
      const me = await auth.participant(r), id = uuid(r.params[0], "id"), who = await mayRemove(r);
      await db.tx(async (q) => {
        const f = (await q.query("SELECT participant_id FROM photos WHERE id=$1 FOR UPDATE", [id])).rows[0];
        if (!f) return;
        if (f.participant_id !== me && !who.oc) throw new HttpError(403, "You can delete only your own photos.", "forbidden");
        await q.query("DELETE FROM photos WHERE id=$1", [id]);
        await q.query("INSERT INTO photo_gone VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, new Date(r.now)]);
        if (f.participant_id !== me) await audit(q, who.actor, "photo_delete", id, r.now, { owner: f.participant_id });
      });
      return { body: { ok: true } };
    }),
    route("PUT", "/photos/:id/reaction", async (r) => {
      const me = await auth.participant(r), id = uuid(r.params[0], "id"), kind = r.body.kind;
      if (kind !== null && !REACTIONS.includes(kind as Reaction)) throw bad("Unknown reaction.");
      reacting(me);
      if (kind === null) { await db.query("DELETE FROM photo_reactions WHERE photo_id=$1 AND participant_id=$2", [id, me]); return { body: { ok: true } }; }
      const done = await db.query(`INSERT INTO photo_reactions SELECT id, $2, $3, $4 FROM photos WHERE id=$1
        ON CONFLICT (photo_id, participant_id) DO UPDATE SET kind=EXCLUDED.kind RETURNING (SELECT participant_id FROM photos WHERE id=$1) AS owner`, [id, me, kind, new Date(r.now)]);
      if (!done.rowCount) throw missing();
      if (done.rows[0].owner !== me) await tellOwner(db, push, id, r.now);
      return { body: { ok: true } };
    }),
    route("POST", "/photos/seen", async (r) => {
      await db.query("INSERT INTO photo_seen VALUES ($1,$2) ON CONFLICT (participant_id) DO UPDATE SET seen_at=greatest(photo_seen.seen_at, $2)", [await auth.participant(r), new Date(r.now)]);
      return { body: { ok: true } };
    }),
    picture("image"), picture("thumb"),

    route("GET", "/oc/albums", async (r) => { await anyDuty(auth, r, PHOTO_DUTIES); return { body: { albums: await albums(db) } }; }),
    route("PUT", "/oc/albums/:day", async (r) => {
      const who = await anyDuty(auth, r, PHOTO_DUTIES), day = r.params[0], given = r.body.url;
      if (!DAYS.some((d) => d.date === day)) throw bad("Choose a day of the conference.");
      let url: string | null = null;
      if (given) {
        const at = URL.parse(text(given, "url", 500));
        if (at?.protocol !== "https:" || at.username || at.password) throw bad("Paste the whole link, starting with https://");
        url = at.href;
      }
      await db.tx(async (q) => {
        if (url) await q.query("INSERT INTO day_albums VALUES ($1,$2,$3,$4) ON CONFLICT (day) DO UPDATE SET url=$2, updated_by=$3, updated_at=$4", [day, url, who.actor, new Date(r.now)]);
        else await q.query("DELETE FROM day_albums WHERE day=$1", [day]);
        await audit(q, who.actor, "album", day, r.now, { url });
      });
      return { body: { ok: true } };
    })
  ];
}
