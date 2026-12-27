/* The pictures of the venue maps stay on the phone. They are in a cache of their own, because a new version of the app clears its files. */
import { useEffect, useState } from "react";
import type { VenueMap } from "../../../shared/maps.ts";
import { getState, subscribe } from "./store.ts";

const STORE = "ilead-maps";
export const mapUrl = (m: VenueMap) => `/api/app/maps/${m.id}/${m.version}`;
async function picture(m: VenueMap): Promise<Response> {
  const c = "caches" in window ? await caches.open(STORE).catch(() => null) : null, had = await c?.match(mapUrl(m), { ignoreVary: true });
  if (had) return had;
  const r = await fetch(mapUrl(m));
  if (!r.ok || !r.headers.get("content-type")?.startsWith("image/")) throw new Error("map");
  await c?.put(mapUrl(m), r.clone()).catch(() => undefined);
  return r;
}
/* An address for <img>, from the phone when it is there. "" while loading, null when there is no signal and no copy. */
export function useMap(m: VenueMap | undefined): string | null {
  const [src, setSrc] = useState<string | null>(""), key = m ? mapUrl(m) : "";
  useEffect(() => {
    let own = "", here = true;
    const load = () => { if (m && !own) picture(m).then((r) => r.blob()).then((b) => { if (here) setSrc(own = URL.createObjectURL(b)); }, () => { if (here) setSrc(null); }); };
    setSrc(""); load(); addEventListener("online", load);
    return () => { here = false; removeEventListener("online", load); if (own) URL.revokeObjectURL(own); };
  }, [key]);
  return src;
}
/* Loads new maps one after the other, some seconds after they appear, so a full hall does not ask at the same moment. */
export function startMaps(): void {
  let known = "", busy: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    const maps = getState().boot?.maps, key = maps?.map(mapUrl).join() ?? "";
    if (!maps || key === known || !("caches" in window)) return;
    known = key; clearTimeout(busy);
    busy = setTimeout(async () => {
      try {
        const c = await caches.open(STORE), wanted = new Set(maps.map(mapUrl));
        for (const r of await c.keys()) if (!wanted.has(new URL(r.url).pathname)) await c.delete(r);
        for (const m of maps) await picture(m);
      } catch { known = ""; }
    }, 3000 + Math.random() * 30_000);
  };
  subscribe(look); look();
  addEventListener("online", look);
}
