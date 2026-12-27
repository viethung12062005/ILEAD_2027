/* Orders, stock and locking shared by the merch routes. Every list is built from a fixed number of queries. */
import type { Db, Q, Row } from "../platform/db.ts";
import { HttpError, type Res } from "../platform/http.ts";
import type { Sku } from "./merch-catalog.ts";
import type { MerchItem, MerchOrder } from "../../../shared/oc.ts";

export interface Order extends MerchOrder { email: string; amount: number | null; createdAt: number; people: string[]; gone: boolean; unmapped: string[] }

/* Advisory locks, always taken in the same order (by hash) so that two writers cannot wait for each other.
   Sales and closing take "cash" first, in a call of its own; nothing takes "cash" after another lock. */
export async function lock(q: Q, keys: string[]): Promise<void> {
  const rows = (await q.query("SELECT DISTINCT hashtext(k) AS h FROM unnest($1::text[]) AS k ORDER BY h", [keys.map((k) => `app:merch:${k}`)])).rows;
  for (const r of rows) await q.query("SELECT pg_advisory_xact_lock($1)", [r.h]);
}

/* A repeated client id returns the first result. The caller holds the lock "req:<id>". Refusals are not remembered. */
export async function once(q: Q, id: string, op: string, now: number, run: () => Promise<Res>): Promise<Res> {
  const old = (await q.query("SELECT op, response FROM merch_requests WHERE id=$1", [id])).rows[0];
  if (old) {
    if (old.op !== op) throw new HttpError(409, "This id was already used for something else.", "id_reused");
    return { body: old.response };
  }
  const out = await run();
  if (!out.status) await q.query("INSERT INTO merch_requests VALUES ($1,$2,$3,$4)", [id, op, JSON.stringify(out.body), new Date(now)]);
  return out;
}

/* Website orders, or none while the website has not published the view (or not granted it) yet. Never call inside a transaction. */
export async function websiteOrders(db: Db): Promise<Row[]> {
  try { return (await db.query(`SELECT * FROM ${db.source}.app_merch_order_source`)).rows; }
  catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "42P01" || code === "42501") return [];
    throw e;
  }
}

export const webLines = (items: string): any[] => { try { const v = JSON.parse(items); return Array.isArray(v) ? v : []; } catch { return []; } };

export async function loadOrders(q: Q, web: Row[], skus: Map<string, Sku>): Promise<Order[]> {
  const imports = (await q.query("SELECT * FROM merch_imports")).rows;
  const bundles = (await q.query("SELECT deal_id, sku, qty FROM merch_bundles ORDER BY deal_id, sku")).rows;
  const people = (await q.query("SELECT id, lower(email) AS email, committee, kind, state FROM participants ORDER BY (kind='night'), created_at, id")).rows;
  const handovers = (await q.query("SELECT id, order_code, receiver, actor, at, undone_at FROM merch_handovers ORDER BY seq")).rows;
  const given = (await q.query("SELECT handover_id, sku, qty FROM merch_handover_lines ORDER BY sku")).rows;

  const group = <T extends Row>(rows: T[], key: string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) { const list = m.get(r[key]); if (list) list.push(r); else m.set(r[key], [r]); }
    return m;
  };
  const byDeal = group(bundles, "deal_id"), byEmail = group(people, "email"), byOrder = group(handovers, "order_code"), byHandover = group(given, "handover_id");

  const build = (o: Row, source: "website" | "import", raw: any[]): Order => {
    const lines = new Map<string, Order["lines"][number]>(), unmapped: string[] = [];
    const add = (sku: string, qty: number, name: string, size: string | null) => {
      const have = lines.get(sku);
      if (have) have.qty += qty;
      else lines.set(sku, { sku, name: skus.get(sku)?.name ?? name, size: skus.get(sku)?.size ?? size, qty, given: 0 });
    };
    for (const l of raw) {
      const qty = Number(l.qty) || 0;
      if (l.deal) {
        const parts = byDeal.get(l.id);
        if (parts) for (const p of parts) add(p.sku, p.qty * qty, p.sku, null);
        else { unmapped.push(String(l.id)); add(String(l.id), qty, `${l.name ?? l.id} (contents not set yet)`, null); }
      } else {
        const sku = l.sku ?? (l.size ? `${l.id}-${l.size}` : String(l.id));
        add(sku, qty, l.name ?? sku, l.size ?? null);
      }
    }
    const history = (byOrder.get(o.code) ?? []).map((h) => ({
      id: h.id, receiver: h.receiver, by: h.actor, at: +h.at, undone: !!h.undone_at, lines: (byHandover.get(h.id) ?? []).map((l) => ({ sku: l.sku, qty: l.qty }))
    }));
    for (const h of history) if (!h.undone) for (const l of h.lines) { const line = lines.get(l.sku); if (line) line.given += l.qty; }
    /* One e-mail can belong to several participants (night guest and delegate): the order shows on all of them. */
    const all: Row[] = (o.email && byEmail.get(o.email)) || [], here = all.filter((p) => p.state !== "WITHDRAWN" && p.state !== "LEFT");
    return {
      code: o.code, source, name: o.name, email: o.email, committee: o.committee || (here[0] ?? all[0])?.committee || "",
      personId: here[0]?.id ?? null, people: here.map((p) => p.id), gone: all.length > 0 && !here.length, paid: o.paid,
      amount: o.amount ?? null, createdAt: +o.created_at, lines: [...lines.values()], handovers: history, unmapped
    };
  };
  return [
    ...web.map((o) => build(o, "website", webLines(o.items))),
    ...imports.map((o) => build(o, "import", o.lines))
  ].sort((a, b) => a.createdAt - b.createdAt || a.code.localeCompare(b.code));
}

/* Every bundle that an order holds or that has contents set. */
export async function bundleList(q: Q, web: Row[]) {
  const out = new Map<string, { dealId: string; name: string; orders: number; lines: { sku: string; qty: number }[] }>();
  const of = (id: string) => { let b = out.get(id); if (!b) out.set(id, b = { dealId: id, name: id, orders: 0, lines: [] }); return b; };
  const raw = [...web.map((o) => webLines(o.items)), ...(await q.query("SELECT lines FROM merch_imports")).rows.map((r) => r.lines)];
  for (const lines of raw) for (const l of lines) if (l.deal) { const b = of(String(l.id)); b.orders++; if (l.name) b.name = String(l.name); }
  for (const r of (await q.query("SELECT deal_id, sku, qty FROM merch_bundles ORDER BY deal_id, sku")).rows) of(r.deal_id).lines.push({ sku: r.sku, qty: r.qty });
  return [...out.values()];
}

/* What a screen may see: no e-mail, no money. */
export const toOrder = ({ code, source, name, committee, personId, paid, lines, handovers }: Order): MerchOrder =>
  ({ code, source, name, committee, personId, paid, lines, handovers });

export const left = (l: { qty: number; given: number }) => Math.max(0, l.qty - l.given);

export interface Stock { stock: number; owed: number; available: number }
/* Stock is the sum of the movements; owed is what paid orders have not received. Only the rest, without what the desk keeps for others, can be sold.
   `except`: this person's own things count as free. */
export async function stockOf(q: Q, orders: Order[], now?: number, except?: string | null): Promise<(sku: string) => Stock> {
  const stock = new Map<string, number>((await q.query("SELECT sku, sum(qty)::int AS n FROM merch_movements GROUP BY sku")).rows.map((r) => [r.sku, r.n]));
  const owed = new Map<string, number>();
  for (const o of orders) if (o.paid) for (const l of o.lines) if (!o.unmapped.includes(l.sku)) owed.set(l.sku, (owed.get(l.sku) ?? 0) + left(l));
  const kept = new Map<string, number>((await q.query(`SELECT l->>'sku' AS sku, sum((l->>'qty')::int)::int AS n FROM merch_holds, jsonb_array_elements(lines) l
    WHERE until > coalesce($1::timestamptz, now()) AND person_id IS DISTINCT FROM $2::uuid GROUP BY 1`, [now === undefined ? null : new Date(now), except ?? null])).rows.map((r) => [r.sku, r.n]));
  return (sku) => {
    const s = stock.get(sku) ?? 0, w = owed.get(sku) ?? 0;
    return { stock: s, owed: w, available: s - w - (kept.get(sku) ?? 0) };
  };
}

export async function boardItems(q: Q, orders: Order[], skus: Map<string, Sku>, now?: number): Promise<MerchItem[]> {
  const of = await stockOf(q, orders, now);
  /* A product that left the catalogue but still has stock or orders stays visible. */
  const extra = new Set<string>((await q.query("SELECT DISTINCT sku FROM merch_movements")).rows.map((r) => r.sku));
  for (const o of orders) for (const l of o.lines) if (!o.unmapped.includes(l.sku)) extra.add(l.sku);
  const gone = [...extra].filter((s) => !skus.has(s)).sort().map((sku): Sku => ({ sku, productId: sku, name: sku, size: null, price: 0, image: null }));
  return [...skus.values(), ...gone].map((s) => ({ ...s, ...of(s.sku) }));
}

export const move = (q: Q, sku: string, kind: string, qty: number, reason: string | null, actor: string, now: number) =>
  q.query("INSERT INTO merch_movements (sku,kind,qty,reason,actor,at) VALUES ($1,$2,$3,$4,$5,$6)", [sku, kind, qty, reason, actor, new Date(now)]);

export const short = (of: (sku: string) => Stock, items: { sku: string; qty: number }[], message: string): Res =>
  ({ status: 409, body: { error: "not_available", message, items: items.map((i) => ({ sku: i.sku, requested: i.qty, ...of(i.sku) })) } });
