/* Maps of the venue. The OC adds a picture and marks the places; phones keep both for the time without signal. */
import type { Db } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { cleanJpeg } from "../platform/jpeg.ts";
import { anyDuty, audit } from "./oc.ts";
import { MAPS_MAX, PINS_MAX, type Pin, type VenueMap } from "../../../shared/maps.ts";
import type { Duty } from "../../../shared/types.ts";

const IMAGE = 450_000, SIDE = 1600, YEAR = 31_536_000, DUTIES: Duty[] = ["logistics", "admin"];
export const venueMaps = (db: Db): Promise<VenueMap[]> => db.shared("maps", ["venue_maps"], async () => (await db.query("SELECT id, title, note, version, pins FROM venue_maps ORDER BY created_at, id")).rows as VenueMap[]);

function pinsOf(v: unknown): Pin[] {
  if (!Array.isArray(v) || v.length > PINS_MAX) throw bad(`A map has not more than ${PINS_MAX} places.`);
  const pins = v.map((p) => ({ label: text(p?.label, "label", 60), x: int(p?.x, "x", 0, 1000), y: int(p?.y, "y", 0, 1000) }));
  if (new Set(pins.map((p) => p.label.toLowerCase())).size !== pins.length) throw bad("Two places on this map have the same name.");
  return pins;
}

export function mapRoutes(db: Db, auth: Auth): Route[] {
  return [
    route("GET", "/maps/:id/:version", async (r) => {
      await auth.who(r);
      const f = (await db.query("SELECT image FROM venue_maps WHERE id=$1", [uuid(r.params[0], "id")])).rows[0];
      if (!f) throw new HttpError(404, "This map is no longer here.", "not_found");
      return { image: { data: f.image, seconds: YEAR } };
    }),
    route("GET", "/oc/maps", async (r) => { await anyDuty(auth, r, DUTIES); return { body: { maps: await venueMaps(db) } }; }),
    /* Without an image the picture stays as it is. */
    { ...route("PUT", "/oc/maps/:id", async (r) => {
      const who = await anyDuty(auth, r, DUTIES), id = uuid(r.params[0], "id"), title = text(r.body.title, "title", 60), note = r.body.note ? text(r.body.note, "note", 300) : null, pins = pinsOf(r.body.pins ?? []);
      const image = r.body.image ? cleanJpeg(r.body.image, "image", IMAGE, SIDE) : null;
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('venue_maps:' || current_schema()))");
        const old = (await q.query("SELECT version FROM venue_maps WHERE id=$1", [id])).rows[0];
        if (!old && !image) throw bad("Choose a picture of the map.");
        if (!old && (await q.query("SELECT count(*) AS n FROM venue_maps")).rows[0].n >= MAPS_MAX) throw new HttpError(409, `There can be ${MAPS_MAX} maps. Remove one first.`, "full");
        if (old) await q.query("UPDATE venue_maps SET title=$2, note=$3, pins=$4, image=coalesce($5, image), version=$6 WHERE id=$1", [id, title, note, JSON.stringify(pins), image, image ? Math.max(r.now, old.version + 1) : old.version]);
        else await q.query("INSERT INTO venue_maps (id, title, note, image, version, pins, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, title, note, image, r.now, JSON.stringify(pins), new Date(r.now)]);
        await audit(q, who.actor, "map", id, r.now, { title, places: pins.length, picture: !!image });
      });
      return { body: { ok: true } };
    }), maxBody: IMAGE * 1.5 },
    route("DELETE", "/oc/maps/:id", async (r) => {
      const who = await anyDuty(auth, r, DUTIES), id = uuid(r.params[0], "id");
      await db.tx(async (q) => { if ((await q.query("DELETE FROM venue_maps WHERE id=$1", [id])).rowCount) await audit(q, who.actor, "map_remove", id, r.now); });
      return { body: { ok: true } };
    })
  ];
}
