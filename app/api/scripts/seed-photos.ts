/* Demo photos for Moments, cut from the project's own artwork: no real people. */
import fs from "node:fs";
import type { Q } from "../src/platform/db.ts";
import { at, DAYS } from "../../shared/conference.ts";

const file = (name: string) => fs.readFileSync(new URL(`./demo-photos/${name}.jpg`, import.meta.url));
/* [picture, who (index in the seed), day, time, caption] */
const SHOTS: [string, number, number, string, string][] = [
  ["road", 0, 0, "06:32", "Bus 1, half asleep, already singing"], ["lake", 6, 0, "09:05", "First look at the lake"], ["boat", 0, 0, "16:40", "The boatman waved back"],
  ["temple", 9, 0, "18:20", ""], ["lanterns", 13, 0, "21:12", "Our tribe made these"], ["temple", 8, 1, "05:58", "Quiet before everyone wakes up"],
  ["lake", 0, 1, "06:20", "Worth the cold"], ["boat", 14, 1, "07:41", "Breakfast view"]
];

export async function seedPhotos(q: Q, ids: string[]) {
  await q.query("TRUNCATE photo_gone, day_albums, room_photos");
  for (const [n, [name, who, day, time, caption]] of SHOTS.entries()) {
    const when = new Date(at(DAYS[day].date, time));
    const id = (await q.query("INSERT INTO photos (id, participant_id, caption, image, thumb, day, taken_at, at) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$6) RETURNING id",
      [ids[who], caption, file(name), file(`${name}-s`), DAYS[day].date, when])).rows[0].id;
    for (const [k, p] of ids.entries()) if (p !== ids[who] && (k * 7 + n * 3) % 11 < 3) await q.query("INSERT INTO photo_reactions VALUES ($1,$2,$3,$4)", [id, p, ["heart", "smile", "star"][(k + n) % 3], when]);
  }
  await q.query("INSERT INTO day_albums VALUES ($1,'https://example.com/ilead-2027/day-1','Demo OC',$2)", [DAYS[0].date, new Date(at(DAYS[1].date, "07:00"))]);
}
