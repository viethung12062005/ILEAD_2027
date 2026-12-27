/* Merchandise at the venue (SCOPE 4.9): board, orders, import, handover, stock, the delegate's own view and the export.
   Sales and cash closing are in merch-sales.ts. */
import type { Db } from "../platform/db.ts";
import type { Auth, Who } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Req, type Res, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import { createCatalog, skusOf, storedCatalog, type Sku } from "./merch-catalog.ts";
import { boardItems, bundleList, webLines, left, loadOrders, lock, move, once, short, stockOf, toOrder, websiteOrders, type Order } from "./merch-data.ts";
import { merchSaleRoutes } from "./merch-sales.ts";
import { at, DAYS, dayOf, timeOf } from "../../../shared/conference.ts";
import { HOLD_MAX, type CashClose, type MerchBoard, type MerchHold, type MyMerch } from "../../../shared/oc.ts";

const CODE = /^[A-Z0-9-]{3,40}$/;
const SKU = /^[A-Za-z0-9_-]{1,80}$/;

export async function reader(auth: Auth, r: Req): Promise<Who> {
  const w = await auth.who(r);
  if (!w.duties.includes("merch") && !w.duties.includes("finance")) throw new HttpError(403, "You do not have access to this.", "forbidden");
  return w;
}

/* [{ sku, qty }] with each sku once. */
export function lineList(v: unknown): { sku: string; qty: number }[] {
  if (!Array.isArray(v) || !v.length || v.length > 30) throw bad("Send 1 to 30 lines.");
  const out = new Map<string, number>();
  for (const l of v) {
    const sku = text(l?.sku, "sku", 80);
    out.set(sku, (out.get(sku) ?? 0) + int(l?.qty, "qty", 1, 100));
  }
  return [...out].map(([sku, qty]) => ({ sku, qty }));
}

/* Until ten in the evening; what is asked for after six, until ten the next day. Nothing outlives the last day. */
function keepUntil(now: number): number {
  const evening = at(dayOf(now), "18:00"), last = at(DAYS[DAYS.length - 1].date, "22:00");
  if (now >= last) throw new HttpError(409, "The desk is closed.", "closed");
  return Math.min(last, at(dayOf(now >= evening ? now + 86_400_000 : now), "22:00"));
}
async function holds(db: Db, now: number, skus: Map<string, Sku>, person: string | null = null): Promise<MerchHold[]> {
  const rows = (await db.query(`SELECT h.person_id, h.lines, h.until, p.name, p.committee FROM merch_holds h JOIN participants p ON p.id=h.person_id
    WHERE h.until > $1 AND ($2::uuid IS NULL OR h.person_id=$2) ORDER BY h.at, h.person_id`, [new Date(now), person])).rows;
  return rows.map((h) => {
    const lines = (h.lines as { sku: string; qty: number }[]).flatMap((l) => { const s = skus.get(l.sku); return s ? [{ sku: l.sku, name: s.name, size: s.size, qty: l.qty, price: s.price }] : []; });
    return { person: h.person_id, name: h.name, committee: h.committee, until: +h.until, lines, total: lines.reduce((n, l) => n + l.qty * l.price, 0) };
  }).filter((h) => h.lines.length);
}

export async function cashState(db: Db): Promise<{ since: number; expected: number }> {
  return (await db.query(`SELECT coalesce((extract(epoch FROM (SELECT max(at) FROM merch_closes)) * 1000)::bigint, 0) AS since,
    coalesce((SELECT sum(amount) FROM merch_cash WHERE close_id IS NULL), 0)::bigint AS expected`)).rows[0] as { since: number; expected: number };
}

export const toClose = (c: Record<string, any>): CashClose => ({
  id: c.id, by: c.actor, at: +c.at, from: c.from_at ? +c.from_at : 0, expected: c.expected, counted: c.counted, difference: c.difference, reason: c.reason, confirmedBy: c.confirmed_by
});

async function report(db: Db, skus: Map<string, Sku>): Promise<MerchBoard["report"]> {
  const rows = new Map<string, MerchBoard["report"][number]>();
  const row = (at: Date, sku: string, name: string) => {
    const day = dayOf(+at), key = `${day}/${sku}`;
    let r = rows.get(key);
    if (!r) rows.set(key, r = { day, sku, name: skus.get(sku)?.name ?? name, soldOnsite: 0, revenue: 0, given: 0 });
    return r;
  };
  for (const l of (await db.query(`SELECT s.at, l.sku, l.name, l.qty - l.returned - l.exchanged AS n, l.price FROM merch_sale_lines l JOIN merch_sales s ON s.id=l.sale_id WHERE s.state<>'undone'`)).rows) {
    if (!l.n) continue;
    const r = row(l.at, l.sku, l.name);
    r.soldOnsite += l.n;
    r.revenue += l.n * l.price;
  }
  for (const l of (await db.query("SELECT h.at, l.sku, l.qty FROM merch_handover_lines l JOIN merch_handovers h ON h.id=l.handover_id WHERE h.undone_at IS NULL")).rows) row(l.at, l.sku, l.sku).given += l.qty;
  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.sku.localeCompare(b.sku));
}

/* Table for the export route: onsite sales, website and imported orders with what is not collected, handovers and cash closes. No names. */
export async function merchExport(db: Db): Promise<string[][]> {
  const skus = skusOf(await storedCatalog(db) ?? { sizes: [], products: [] });
  const orders = await loadOrders(db, await websiteOrders(db), skus);
  const out = [["record", "day", "time", "reference", "sku", "name", "quantity", "amount", "method", "state", "not_collected"]];
  const push = (record: string, at: number, ...rest: (string | number)[]) => out.push([record, dayOf(at), timeOf(at), ...rest.map(String)]);
  for (const l of (await db.query(`SELECT s.at, s.memo, s.method, s.state, l.sku, l.name, l.qty - l.returned - l.exchanged AS n, l.price
    FROM merch_sale_lines l JOIN merch_sales s ON s.id=l.sale_id ORDER BY s.at, s.id, l.line`)).rows) {
    if (l.n) push("sale", +l.at, l.memo, l.sku, l.name, l.n, l.n * l.price, l.method, l.state, "");
  }
  for (const o of orders) {
    /* The amount belongs to the whole order, so it is written once. */
    o.lines.forEach((l, i) => push("order", o.createdAt, o.code, l.sku, l.name, l.qty, i ? "" : o.amount ?? "", o.source, o.paid ? "paid" : "unpaid", o.paid ? left(l) : ""));
    for (const h of o.handovers) if (!h.undone) for (const l of h.lines) push("handover", h.at, o.code, l.sku, skus.get(l.sku)?.name ?? l.sku, l.qty, "", "", "given", "");
  }
  for (const c of (await db.query("SELECT * FROM merch_closes ORDER BY at, id")).rows) push("close", +c.at, c.id, "", "", "", c.counted, "cash", c.confirmed_by ? "confirmed" : "open", "");
  return out;
}

export function merchRoutes(db: Db, auth: Auth, env: Record<string, string | undefined> = { ...process.env }): Route[] {
  const catalog = createCatalog(db, env);
  /* Both are read before a transaction starts: one is a network call, the other may fail while the view does not exist. */
  const outside = async (now: number) => ({ skus: await catalog(now), web: await websiteOrders(db) });
  const code = (v: string) => v.toUpperCase();

  return [
    ...merchSaleRoutes(db, auth, env, outside),

    route("GET", "/oc/merch", async (r) => {
      await reader(auth, r);
      const { skus, web } = await outside(r.now);
      const orders = await loadOrders(db, web, skus);
      const desk = (await db.query("SELECT place, hours FROM merch_settings WHERE id=1")).rows[0] as MerchBoard["desk"] ?? null;
      const board: MerchBoard = {
        desk, bundles: await bundleList(db, web),
        items: await boardItems(db, orders, skus, r.now),
        holds: await holds(db, r.now, skus),
        cash: await cashState(db),
        waitingTransfers: (await db.query("SELECT count(*)::int AS n FROM merch_sales WHERE state='waiting'")).rows[0].n,
        closes: (await db.query("SELECT * FROM merch_closes ORDER BY at DESC, id")).rows.map(toClose),
        movements: (await db.query("SELECT seq, sku, kind, qty, reason, actor, at FROM merch_movements ORDER BY seq DESC LIMIT 200")).rows
          .map((m) => ({ id: String(m.seq), sku: m.sku, kind: m.kind, qty: m.qty, reason: m.reason, by: m.actor, at: +m.at })),
        report: await report(db, skus),
        notCollected: orders.filter((o) => o.paid && !o.gone && o.lines.some((l) => left(l) > 0)).length
      };
      return { body: board };
    }),

    route("GET", "/oc/merch/orders", async (r) => {
      await reader(auth, r);
      const q = (r.query.get("q") ?? "").trim().toLowerCase(), person = r.query.get("person"), state = r.query.get("state");
      const states: Record<string, (o: Order) => boolean> = {
        unpaid: (o) => !o.paid,
        open: (o) => o.paid && o.lines.some((l) => left(l) > 0),
        partial: (o) => o.lines.some((l) => l.given > 0) && o.lines.some((l) => left(l) > 0),
        done: (o) => o.lines.every((l) => left(l) === 0)
      };
      if (state && !Object.hasOwn(states, state)) throw bad(`"state" must be ${Object.keys(states).join(", ")}.`);
      const id = person ? uuid(person, "person") : null;
      const { skus, web } = await outside(r.now);
      const orders = (await loadOrders(db, web, skus))
        .filter((o) => (!q || [o.code, o.name, o.committee].some((v) => v.toLowerCase().includes(q))) && (!id || o.people.includes(id)) && (!state || states[state](o)))
        .map((o) => toOrder(id ? { ...o, personId: id } : o));
      return { body: { orders } };
    }),

    route("POST", "/oc/merch/orders/import", async (r) => {
      const who = await auth.duty(r, "merch");
      const { rows, preview } = r.body;
      if (!Array.isArray(rows) || !rows.length || rows.length > 3000) throw bad("Send 1 to 3000 rows.");
      const { skus, web } = await outside(r.now);
      const errors: { row: number; reason: string }[] = [];
      interface Imported { rows: number[]; name: string; email: string; committee: string; paid: boolean; lines: Map<string, number> }
      const found = new Map<string, Imported>();
      rows.forEach((x: any, i: number) => {
        try {
          if (!x || typeof x !== "object") throw bad("Row must be an object.");
          const c = code(text(x.code, "code", 40, 3));
          if (!CODE.test(c)) throw bad("The code may hold letters, digits and dashes.");
          const sku = text(x.sku, "sku", 80), qty = int(x.qty, "qty", 1, 100), name = text(x.name, "name", 120);
          const email = text(x.email ?? "", "email", 254, 0).toLowerCase(), committee = text(x.committee ?? "", "committee", 80, 0);
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("The e-mail is not valid.");
          if (typeof x.paid !== "boolean") throw bad('"paid" must be true or false.');
          if (!SKU.test(sku) || (skus.size && !skus.has(sku))) throw bad(`Unknown item "${sku.slice(0, 40)}".`);
          const o = found.get(c);
          if (!o) found.set(c, { rows: [i + 1], name, email, committee, paid: x.paid, lines: new Map([[sku, qty]]) });
          else if (o.name !== name || o.email !== email || o.committee !== committee || o.paid !== x.paid) throw bad("Rows with the same code must agree on name, e-mail, committee and paid.");
          else { o.rows.push(i + 1); o.lines.set(sku, (o.lines.get(sku) ?? 0) + qty); }
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          errors.push({ row: i + 1, reason: e.message });
        }
      });
      const webCodes = new Set(web.map((o) => o.code));
      return db.tx(async (q): Promise<Res> => {
        await lock(q, [...found].flatMap(([c, o]) => [`order:${c}`, ...[...o.lines.keys()].map((s) => `sku:${s}`)]));
        const orders = new Map((await loadOrders(q, [], skus)).map((o) => [o.code, o]));
        for (const [c, o] of found) {
          const old = orders.get(c), handed = old?.lines.filter((l) => l.given > 0) ?? [];
          let reason = "";
          if (webCodes.has(c)) reason = "This code belongs to a website order.";
          else if (handed.length && (!o.paid || handed.some((l) => (o.lines.get(l.sku) ?? 0) < l.given))) reason = "Items of this order were already handed over.";
          if (reason) for (const row of o.rows) errors.push({ row, reason });
        }
        errors.sort((a, b) => a.row - b.row);
        const failed = new Set(errors.map((e) => e.row)), ok = rows.length - failed.size;
        if (preview === true) return { body: { ok, errors } };
        if (errors.length) return { status: 400, body: { error: "import_invalid", message: "Import has row errors.", errors } };
        for (const [c, o] of found) {
          await q.query(`INSERT INTO merch_imports VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (code) DO UPDATE SET name=$2, email=$3, committee=$4, paid=$5, lines=$6, imported_by=$8`,
            [c, o.name, o.email, o.committee, o.paid, JSON.stringify([...o.lines].map(([sku, qty]) => ({ sku, qty }))), new Date(r.now), who.actor]);
        }
        await audit(q, who.actor, "merch_import", `${found.size} orders`, r.now, { rows: ok });
        return { body: { ok, errors } };
      });
    }),

    route("POST", "/oc/merch/orders/:code/handover", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.body.id, "id"), orderCode = code(r.params[0]), lines = lineList(r.body.lines), receiver = text(r.body.receiver, "receiver", 120);
      const { skus, web } = await outside(r.now);
      return db.tx(async (q) => {
        await lock(q, [`req:${id}`, `order:${orderCode}`, ...lines.map((l) => `sku:${l.sku}`)]);
        return once(q, id, `handover:${orderCode}`, r.now, async () => {
          const orders = await loadOrders(q, web, skus), order = orders.find((o) => o.code === orderCode);
          if (!order) throw new HttpError(404, "Order not found.", "not_found");
          if (!order.paid) throw new HttpError(409, "This order is not paid.", "not_paid");
          for (const l of lines) {
            const line = order.lines.find((x) => x.sku === l.sku);
            if (!line) throw bad("That item is not part of this order.");
            if (order.unmapped.includes(l.sku)) throw new HttpError(409, "This bundle is not mapped to items yet, so it cannot be handed over.", "not_mapped");
            if (l.qty > left(line)) {
              const first = order.handovers.find((h) => !h.undone && h.lines.some((x) => x.sku === l.sku));
              if (!first) throw bad("More than the order holds.");
              return { status: 409, body: { error: "already_given", message: `Already handed to ${first.receiver}.`, handover: first } };
            }
          }
          const of = await stockOf(q, orders);
          if (lines.some((l) => of(l.sku).stock < l.qty)) return short(of, lines, "Not enough stock for this handover.");
          const handover = await give(q, order.code, null, receiver, lines, who.actor, r.now);
          await audit(q, who.actor, "merch_handover", order.code, r.now, { handover, lines });
          const after = (await loadOrders(q, web, skus)).find((o) => o.code === orderCode)!;
          return { body: { ok: true, handover: after.handovers.find((h) => h.id === handover), order: toOrder(after) } };
        });
      });
    }),

    route("POST", "/oc/merch/handover-committee", async (r) => {
      const who = await auth.duty(r, "merch");
      const preview = r.body.preview === true, id = preview ? null : uuid(r.body.id, "id");
      const committee = text(r.body.committee, "committee", 80), receiver = text(r.body.receiver, "receiver", 120);
      const { skus, web } = await outside(r.now);
      /* Every paid line still open, of people of that committee who are still expected. Unmapped bundles stay. */
      const plan = (orders: Order[]) => orders
        .filter((o) => o.paid && !o.gone && o.committee.toLowerCase() === committee.toLowerCase())
        .map((o) => ({ code: o.code, name: o.name, lines: o.lines.filter((l) => left(l) > 0 && !o.unmapped.includes(l.sku)).map((l) => ({ sku: l.sku, qty: left(l) })) }))
        .filter((o) => o.lines.length);
      const totals = (list: ReturnType<typeof plan>) => {
        const m = new Map<string, number>();
        for (const o of list) for (const l of o.lines) m.set(l.sku, (m.get(l.sku) ?? 0) + l.qty);
        return [...m].map(([sku, qty]) => ({ sku, qty }));
      };
      if (preview) {
        const orders = plan(await loadOrders(db, web, skus));
        return { body: { orders, totals: totals(orders) } };
      }
      const first = plan(await loadOrders(db, web, skus));
      return db.tx(async (q) => {
        await lock(q, [`req:${id}`, ...first.flatMap((o) => [`order:${o.code}`, ...o.lines.map((l) => `sku:${l.sku}`)])]);
        return once(q, id!, `committee:${committee.toLowerCase()}`, r.now, async () => {
          const orders = await loadOrders(q, web, skus), locked = new Set(first.map((o) => o.code));
          const held = new Set(first.flatMap((o) => o.lines.map((l) => l.sku)));
          const list = plan(orders).filter((o) => locked.has(o.code) && o.lines.every((l) => held.has(l.sku)));
          if (!list.length) throw new HttpError(409, "Nothing is waiting for this committee.", "nothing_open");
          const sum = totals(list), of = await stockOf(q, orders);
          if (sum.some((l) => of(l.sku).stock < l.qty)) return short(of, sum, "Not enough stock for the whole committee.");
          for (const o of list) await give(q, o.code, committee, receiver, o.lines, who.actor, r.now);
          await audit(q, who.actor, "merch_handover_committee", committee, r.now, { orders: list.map((o) => o.code) });
          return { body: { orders: list, totals: sum } };
        });
      });
    }),

    route("POST", "/oc/merch/handovers/:id/undo", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.params[0], "id"), reason = text(r.body.reason, "reason", 200);
      return db.tx(async (q) => {
        const h = (await q.query("SELECT order_code FROM merch_handovers WHERE id=$1", [id])).rows[0];
        if (!h) throw new HttpError(404, "Handover not found.", "not_found");
        const lines = (await q.query("SELECT sku, qty FROM merch_handover_lines WHERE handover_id=$1", [id])).rows;
        await lock(q, [`order:${h.order_code}`, ...lines.map((l) => `sku:${l.sku}`)]);
        const done = await q.query("UPDATE merch_handovers SET undone_at=$2, undone_by=$3, undo_reason=$4 WHERE id=$1 AND undone_at IS NULL", [id, new Date(r.now), who.actor, reason]);
        if (done.rowCount) {
          for (const l of lines) await move(q, l.sku, "handover", l.qty, reason, who.actor, r.now);
          await audit(q, who.actor, "merch_handover_undo", h.order_code, r.now, { handover: id, reason });
        }
        return { body: { ok: true } };
      });
    }),

    route("POST", "/oc/merch/stock", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.body.id, "id"), sku = text(r.body.sku, "sku", 80), kind = r.body.kind, reason = text(r.body.reason, "reason", 200);
      if (kind !== "count" && kind !== "in" && kind !== "damaged" && kind !== "correction" && kind !== "return") throw bad('"kind" must be count, in, damaged, correction or return.');
      const qty = int(r.body.qty, "qty", kind === "correction" ? -100_000 : kind === "count" ? 0 : 1, 100_000);
      if (kind === "correction" && !qty) throw bad('"qty" must not be zero.');
      const { skus, web } = await outside(r.now);
      return db.tx(async (q) => {
        await lock(q, [`req:${id}`, `sku:${sku}`]);
        return once(q, id, `stock:${sku}`, r.now, async () => {
          const orders = await loadOrders(q, web, skus), before = (await stockOf(q, orders))(sku);
          if (!skus.has(sku) && !(await q.query("SELECT 1 FROM merch_movements WHERE sku=$1 LIMIT 1", [sku])).rowCount) throw new HttpError(400, "Unknown item.", "unknown_item");
          /* A count sets the stock: the movement is the difference to what the ledger says. */
          const delta = kind === "count" ? qty - before.stock : kind === "damaged" ? -qty : qty;
          if (before.stock + delta < 0) return short(() => before, [{ sku, qty: -delta }], "Stock cannot go below zero.");
          await move(q, sku, kind, delta, reason, who.actor, r.now);
          await audit(q, who.actor, "merch_stock", sku, r.now, { kind, qty, reason });
          return { body: { ok: true, item: { sku, ...(await stockOf(q, orders))(sku) } } };
        });
      });
    }),

    route("PUT", "/oc/merch/settings", async (r) => {
      const who = await auth.duty(r, "merch");
      const place = text(r.body.place, "place", 120), hours = text(r.body.hours, "hours", 120);
      await db.tx(async (q) => {
        await q.query("INSERT INTO merch_settings VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET place=$1, hours=$2", [place, hours]);
        await audit(q, who.actor, "merch_settings", "desk", r.now, { place, hours });
      });
      return { body: { ok: true } };
    }),

    /* Replaces the contents as a whole. Refused once items of an order with this bundle were handed over: the count would no longer fit. */
    route("PUT", "/oc/merch/bundles/:dealId", async (r) => {
      const who = await auth.duty(r, "merch"), deal = text(r.params[0], "dealId", 80);
      const { skus, web } = await outside(r.now), lines = Array.isArray(r.body.lines) && !r.body.lines.length ? [] : lineList(r.body.lines);
      for (const l of lines) if (!skus.has(l.sku)) throw new HttpError(400, "Unknown item.", "unknown_item");
      await db.tx(async (q) => {
        const holds = web.filter((o) => webLines(o.items).some((l) => l.deal && String(l.id) === deal)).map((o) => o.code);
        await lock(q, [`bundle:${deal}`, ...holds.map((c) => `order:${c}`)]);
        const before = (await q.query("SELECT sku, qty FROM merch_bundles WHERE deal_id=$1 ORDER BY sku", [deal])).rows;
        const given = before.length && (await q.query(`SELECT 1 FROM merch_handovers h JOIN merch_handover_lines l ON l.handover_id=h.id
          WHERE h.undone_at IS NULL AND h.order_code = ANY($1) AND l.sku = ANY($2) LIMIT 1`, [holds, before.map((b) => b.sku)])).rows.length;
        if (given) throw new HttpError(409, "Items of this bundle were already handed over. Undo those first.", "already_given");
        await q.query("DELETE FROM merch_bundles WHERE deal_id=$1", [deal]);
        for (const l of lines) await q.query("INSERT INTO merch_bundles VALUES ($1,$2,$3)", [deal, l.sku, l.qty]);
        await audit(q, who.actor, "merch_bundle", deal, r.now, { before, after: lines });
      });
      return { body: { ok: true } };
    }),

    route("GET", "/me/merch", async (r) => {
      const me = await auth.participant(r);
      return { body: await mine(me, r.now, await outside(r.now)) };
    }),
    /* The whole list each time, so a repeated request changes nothing. The first time limit stays while things are added. */
    route("PUT", "/me/merch/hold", async (r) => {
      const me = await auth.participant(r), lines = lineList(r.body.lines), out = await outside(r.now), until = keepUntil(r.now);
      if (lines.reduce((n, l) => n + l.qty, 0) > HOLD_MAX) throw bad(`The desk keeps up to ${HOLD_MAX} pieces for you.`);
      if (lines.some((l) => !out.skus.has(l.sku))) throw new HttpError(400, "Unknown item.", "unknown_item");
      await db.tx(async (q) => {
        await lock(q, [`hold:${me}`, ...lines.map((l) => `sku:${l.sku}`)]);
        const of = await stockOf(q, await loadOrders(q, out.web, out.skus), r.now, me);
        if (lines.some((l) => of(l.sku).available < l.qty)) throw new HttpError(409, "Somebody was faster: this is no longer free. Choose another one.", "not_available");
        await q.query(`INSERT INTO merch_holds (person_id, lines, until, at) VALUES ($1,$2,$3,$4)
          ON CONFLICT (person_id) DO UPDATE SET lines=$2, at=$4, until=CASE WHEN merch_holds.until > $4 THEN merch_holds.until ELSE $3 END`, [me, JSON.stringify(lines), new Date(until), new Date(r.now)]);
      });
      return { body: await mine(me, r.now, out) };
    }),
    route("DELETE", "/me/merch/hold", async (r) => {
      const me = await auth.participant(r);
      await db.tx(async (q) => { await lock(q, [`hold:${me}`]); await q.query("DELETE FROM merch_holds WHERE person_id=$1", [me]); });
      return { body: await mine(me, r.now, await outside(r.now)) };
    }),
    route("DELETE", "/oc/merch/holds/:person", async (r) => {
      const who = await auth.duty(r, "merch"), person = uuid(r.params[0], "person");
      await db.tx(async (q) => {
        await lock(q, [`hold:${person}`]);
        if ((await q.query("DELETE FROM merch_holds WHERE person_id=$1", [person])).rowCount) await audit(q, who.actor, "merch_release", person, r.now);
      });
      return { body: { ok: true } };
    })
  ];

  async function mine(me: string, now: number, { skus, web }: Awaited<ReturnType<typeof outside>>): Promise<MyMerch> {
    const orders = await loadOrders(db, web, skus), of = await stockOf(db, orders, now, me), held = (await holds(db, now, skus, me))[0];
    return {
      orders: orders.filter((o) => o.people.includes(me)).map((o) => ({ code: o.code, paid: o.paid, lines: o.lines.map(({ name, size, qty, given }) => ({ name, size, qty, given })) })),
      desk: (await db.query("SELECT place, hours FROM merch_settings WHERE id=1")).rows[0] as MyMerch["desk"] ?? null,
      hold: held ? { until: held.until, total: held.total, lines: held.lines } : null,
      items: [...skus.values()].map((s) => ({ sku: s.sku, name: s.name, size: s.size, price: s.price, image: s.image, soldOut: of(s.sku).available <= 0 }))
    };
  }

  async function give(q: Parameters<typeof move>[0], orderCode: string, committee: string | null, receiver: string, lines: { sku: string; qty: number }[], actor: string, now: number): Promise<string> {
    const h = (await q.query("INSERT INTO merch_handovers (order_code,committee,receiver,actor,at) VALUES ($1,$2,$3,$4,$5) RETURNING id", [orderCode, committee, receiver, actor, new Date(now)])).rows[0];
    for (const l of lines) {
      await q.query("INSERT INTO merch_handover_lines VALUES ($1,$2,$3)", [h.id, l.sku, l.qty]);
      await move(q, l.sku, "handover", -l.qty, null, actor, now);
    }
    return h.id;
  }
}
