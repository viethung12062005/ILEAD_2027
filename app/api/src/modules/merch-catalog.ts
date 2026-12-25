/* The merch catalogue belongs to the website. Read at run time, kept 5 minutes, and the last good copy stays in the database
   so that an unreachable website never stops the desk. */
import type { Db, Q } from "../platform/db.ts";

export interface Product { id: string; name: string; price: number; type: "sizes" | "simple"; image: string | null }
export interface Catalogue { sizes: string[]; products: Product[] }
export interface Sku { sku: string; productId: string; name: string; size: string | null; price: number; image: string | null }

export const CATALOG_PATH = "/api/merch/catalog";
const TTL = 5 * 60_000, RETRY = 30_000;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/* Invented products and round prices, for development only. */
export const DEMO_CATALOG: Catalogue = {
  sizes: ["S", "M", "L"],
  products: [
    { id: "demo-tee", name: "Demo T-shirt", price: 100_000, type: "sizes", image: null },
    { id: "demo-cap", name: "Demo cap", price: 50_000, type: "simple", image: null },
    { id: "demo-pin", name: "Demo pin", price: 20_000, type: "simple", image: null }
  ]
};

export function parseCatalog(v: any): Catalogue {
  if (!v || !Array.isArray(v.products)) throw new Error("Not a catalogue.");
  const sizes: string[] = (Array.isArray(v.sizes) ? v.sizes : []).filter((s: unknown) => typeof s === "string" && ID.test(s));
  const products: Product[] = v.products
    .filter((p: any) => p && typeof p.id === "string" && ID.test(p.id) && typeof p.name === "string" && Number.isSafeInteger(p.price) && p.price > 0)
    .map((p: any) => ({ id: p.id, name: p.name.slice(0, 120), price: p.price, type: p.type === "sizes" ? "sizes" : "simple", image: typeof p.image === "string" ? p.image : null }));
  return { sizes, products };
}

export function skusOf(c: Catalogue): Map<string, Sku> {
  const out = new Map<string, Sku>();
  for (const p of c.products) for (const size of p.type === "sizes" ? c.sizes : [null]) {
    const sku = size ? `${p.id}-${size}` : p.id;
    out.set(sku, { sku, productId: p.id, name: p.name, size, price: p.price, image: p.image });
  }
  return out;
}

export async function storedCatalog(q: Q): Promise<Catalogue | null> {
  const row = (await q.query("SELECT data FROM merch_catalog WHERE id=1")).rows[0];
  return row ? row.data as Catalogue : null;
}

export function createCatalog(db: Db, env: Record<string, string | undefined>) {
  let held: { until: number; from: number; data: Catalogue } | null = null, pending: Promise<Catalogue> | null = null;

  async function load(now: number): Promise<Catalogue> {
    if (env.WEBSITE_API_URL) {
      try {
        const res = await fetch(new URL(CATALOG_PATH, env.WEBSITE_API_URL), { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`Website answered ${res.status}.`);
        const data = parseCatalog(await res.json());
        await db.query("INSERT INTO merch_catalog VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET data=$1, fetched_at=$2", [JSON.stringify(data), new Date(now)]);
        held = { from: now, until: now + TTL, data };
        return data;
      } catch (e) { console.error("[merch_catalog]", (e as Error).message); }
    }
    const data = await storedCatalog(db) ?? (env.NODE_ENV === "development" ? DEMO_CATALOG : { sizes: [], products: [] });
    held = { from: now, until: now + RETRY, data };
    return data;
  }

  /* `now` is the request clock. */
  return async (now: number): Promise<Map<string, Sku>> => {
    if (held && now >= held.from && now < held.until) return skusOf(held.data);
    pending ??= load(now).finally(() => { pending = null; });
    return skusOf(await pending);
  };
}
