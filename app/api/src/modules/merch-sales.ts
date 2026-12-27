/* Onsite sales, transfers and the cash shift. Every write here takes the "cash" lock first, so a close never races a sale. */
import crypto from "node:crypto";
import type { Db, Q, Row } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Res, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import type { Sku } from "./merch-catalog.ts";
import { loadOrders, lock, move, once, short, stockOf } from "./merch-data.ts";
import { lineList, reader, toClose } from "./merch.ts";
import { vietQrPayload } from "./merch-vietqr.ts";
import type { Sale } from "../../../shared/oc.ts";

type Outside = (now: number) => Promise<{ skus: Map<string, Sku>; web: Row[] }>;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const STATES = ["done", "waiting", "confirmed", "undone"];

async function sales(q: Q, where: { id?: string; state?: string | null } = {}): Promise<Sale[]> {
  const rows = (await q.query(`SELECT s.*, p.name AS buyer FROM merch_sales s LEFT JOIN participants p ON p.id=s.buyer_id
    WHERE ($1::uuid IS NULL OR s.id=$1) AND ($2::text IS NULL OR s.state=$2) ORDER BY s.at DESC, s.id`, [where.id ?? null, where.state ?? null])).rows;
  const lines = new Map<string, Sale["lines"]>(rows.map((s) => [s.id, []]));
  for (const l of (await q.query("SELECT * FROM merch_sale_lines WHERE sale_id = ANY($1::uuid[]) ORDER BY sale_id, line", [rows.map((s) => s.id)])).rows) {
    /* An exchanged piece now stands on its new line. */
    if (l.qty > l.exchanged) lines.get(l.sale_id)!.push({ sku: l.sku, name: l.name, size: l.size, qty: l.qty - l.exchanged, price: l.price, returned: l.returned });
  }
  return rows.map((s) => ({ id: s.id, at: +s.at, by: s.actor, method: s.method, total: s.total, state: s.state, memo: s.memo, buyer: s.buyer, enteredLater: s.entered_late, lines: lines.get(s.id)! }));
}
const one = async (q: Q, id: string) => (await sales(q, { id }))[0];

async function insertLine(q: Q, sale: string, line: number, sku: string, name: string, size: string | null, qty: number, price: number) {
  await q.query("INSERT INTO merch_sale_lines (sale_id,line,sku,name,size,qty,price) VALUES ($1,$2,$3,$4,$5,$6,$7)", [sale, line, sku, name, size, qty, price]);
}

/* Splits a wanted quantity of one sku over the lines the buyer still holds. */
function take(lines: Row[], sku: string, qty: number): { line: Row; qty: number }[] {
  const out: { line: Row; qty: number }[] = [];
  for (const line of lines) {
    const n = Math.min(qty, line.sku === sku ? line.qty - line.returned - line.exchanged : 0);
    if (n > 0) { out.push({ line, qty: n }); qty -= n; }
  }
  if (qty) throw bad("More than this sale still holds.");
  return out;
}

export function merchSaleRoutes(db: Db, auth: Auth, env: Record<string, string | undefined>, outside: Outside): Route[] {
  const qrOf = (total: number, memo: string): string | null => env.MERCH_BANK_ID && env.MERCH_ACCOUNT_NO && env.MERCH_ACCOUNT_NAME
    ? vietQrPayload({ bankId: env.MERCH_BANK_ID, accountNo: env.MERCH_ACCOUNT_NO, amount: total, memo }) : null;

  /* One change of an existing sale: locks, idempotency when the client sent an id, and the sale as answer. */
  const change = async (saleId: string, requestId: string | null, op: string, now: number, extraSkus: string[], run: (q: Q, sale: Row, lines: Row[]) => Promise<Res | void>): Promise<Res> =>
    db.tx(async (q) => {
      await lock(q, ["cash"]);
      const lines = (await q.query("SELECT * FROM merch_sale_lines WHERE sale_id=$1 ORDER BY line", [saleId])).rows;
      await lock(q, [...(requestId ? [`req:${requestId}`] : []), ...[...lines.map((l) => l.sku), ...extraSkus].map((s) => `sku:${s}`)]);
      const work = async (): Promise<Res> => {
        const sale = (await q.query("SELECT * FROM merch_sales WHERE id=$1", [saleId])).rows[0];
        if (!sale) throw new HttpError(404, "Sale not found.", "not_found");
        return await run(q, sale, lines) || { body: { sale: await one(q, saleId) } };
      };
      return requestId ? once(q, requestId, `${op}:${saleId}`, now, work) : work();
    });
  const alive = (sale: Row) => { if (sale.state === "undone") throw new HttpError(409, "This sale was undone.", "undone"); };

  return [
    route("POST", "/oc/merch/sales", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.body.id, "id"), lines = lineList(r.body.lines), method = r.body.method;
      if (method !== "cash" && method !== "transfer") throw bad('"method" must be cash or transfer.');
      const buyerId = r.body.buyerId === undefined || r.body.buyerId === null ? null : uuid(r.body.buyerId, "buyerId");
      if (r.body.enteredLater !== undefined && typeof r.body.enteredLater !== "boolean") throw bad('"enteredLater" must be true or false.');
      const { skus, web } = await outside(r.now);
      return db.tx(async (q) => {
        await lock(q, ["cash"]);
        await lock(q, [`req:${id}`, ...(buyerId ? [`hold:${buyerId}`] : []), ...lines.map((l) => `sku:${l.sku}`)]);
        return once(q, id, "sale", r.now, async () => {
          const items = lines.map((l) => {
            const s = skus.get(l.sku);
            if (!s) throw new HttpError(400, "Unknown item.", "unknown_item");
            return { ...s, qty: l.qty };
          });
          if (buyerId && !(await q.query("SELECT 1 FROM participants WHERE id=$1 AND state<>'WITHDRAWN'", [buyerId])).rowCount) throw bad("Unknown buyer.");
          const of = await stockOf(q, await loadOrders(q, web, skus), r.now, buyerId);
          if (lines.some((l) => of(l.sku).available < l.qty)) return short(of, lines, "Not enough available: the rest is owed to paid orders or kept for somebody.");
          /* A sale to this person also ends what the desk kept for them. */
          if (buyerId) await q.query("DELETE FROM merch_holds WHERE person_id=$1", [buyerId]);
          /* The price is the catalogue's, decided here. */
          const total = items.reduce((n, i) => n + i.price * i.qty, 0);
          let memo: string;
          do { memo = `ILPOS${Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join("")}`; }
          while ((await q.query("SELECT 1 FROM merch_sales WHERE memo=$1", [memo])).rowCount);
          await q.query("INSERT INTO merch_sales (id,at,actor,method,total,state,memo,buyer_id,entered_late) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            [id, new Date(r.now), who.actor, method, total, method === "cash" ? "done" : "waiting", memo, buyerId, r.body.enteredLater === true]);
          for (const [n, i] of items.entries()) {
            await insertLine(q, id, n + 1, i.sku, i.name, i.size, i.qty, i.price);
            await move(q, i.sku, "sale", -i.qty, null, who.actor, r.now);
          }
          if (method === "cash") await q.query("INSERT INTO merch_cash (sale_id,amount,actor,at) VALUES ($1,$2,$3,$4)", [id, total, who.actor, new Date(r.now)]);
          await audit(q, who.actor, "merch_sale", id, r.now, { method, total, lines });
          return { body: { sale: await one(q, id), qr: method === "transfer" ? qrOf(total, memo) : null } };
        });
      });
    }),

    route("GET", "/oc/merch/sales", async (r) => {
      await reader(auth, r);
      const state = r.query.get("state") || null;
      if (state && !STATES.includes(state)) throw bad(`"state" must be ${STATES.join(", ")}.`);
      return { body: { sales: await sales(db, { state }) } };
    }),

    route("POST", "/oc/merch/sales/:id/undo", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.params[0], "id"), reason = text(r.body.reason, "reason", 200);
      return change(id, null, "undo", r.now, [], async (q, sale, lines) => {
        if (sale.state === "undone") return;
        if (sale.state === "confirmed") throw new HttpError(409, "Finance confirmed this transfer. Record a return instead.", "confirmed");
        if (lines.some((l) => l.returned)) throw new HttpError(409, "Items were returned. Return the rest instead.", "returned");
        if (sale.method === "cash") {
          if ((await q.query("SELECT 1 FROM merch_cash WHERE sale_id=$1 AND close_id IS NOT NULL LIMIT 1", [id])).rowCount) throw new HttpError(409, "Its cash shift is closed. Record a return instead.", "shift_closed");
          await q.query("INSERT INTO merch_cash (sale_id,amount,actor,at) VALUES ($1,$2,$3,$4)", [id, -sale.total, who.actor, new Date(r.now)]);
        }
        for (const l of lines) if (l.qty > l.exchanged) await move(q, l.sku, "sale", l.qty - l.exchanged, reason, who.actor, r.now);
        await q.query("UPDATE merch_sales SET state='undone', undone_by=$2, undone_at=$3, undo_reason=$4 WHERE id=$1", [id, who.actor, new Date(r.now), reason]);
        await audit(q, who.actor, "merch_sale_undo", id, r.now, { reason });
      });
    }),

    route("POST", "/oc/merch/sales/:id/return", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.params[0], "id"), back = lineList(r.body.lines), reason = text(r.body.reason, "reason", 200);
      const requestId = r.body.id === undefined ? null : uuid(r.body.id, "id");
      return change(id, requestId, "return", r.now, [], async (q, sale, lines) => {
        alive(sale);
        let money = 0;
        for (const b of back) {
          for (const t of take(lines, b.sku, b.qty)) {
            await q.query("UPDATE merch_sale_lines SET returned=returned+$3 WHERE sale_id=$1 AND line=$2", [id, t.line.line, t.qty]);
            money += t.qty * t.line.price;
          }
          await move(q, b.sku, "return", b.qty, reason, who.actor, r.now);
        }
        /* Cash leaves the drawer of the open shift. A transfer is refunded by Finance, outside the app. */
        if (sale.method === "cash") await q.query("INSERT INTO merch_cash (sale_id,amount,actor,at) VALUES ($1,$2,$3,$4)", [id, -money, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "merch_sale_return", id, r.now, { lines: back, reason });
      });
    }),

    route("POST", "/oc/merch/sales/:id/exchange", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.params[0], "id"), from = text(r.body.from, "from", 80), to = text(r.body.to, "to", 80), reason = text(r.body.reason, "reason", 200);
      const qty = r.body.qty === undefined ? 1 : int(r.body.qty, "qty", 1, 100), requestId = r.body.id === undefined ? null : uuid(r.body.id, "id");
      if (from === to) throw bad("Choose a different item.");
      const { skus, web } = await outside(r.now);
      return change(id, requestId, "exchange", r.now, [to], async (q, sale, lines) => {
        alive(sale);
        const next = skus.get(to);
        if (!next) throw new HttpError(400, "Unknown item.", "unknown_item");
        const taken = take(lines, from, qty);
        if (taken.some((t) => t.line.price !== next.price)) throw new HttpError(409, "Only items of the same price can be exchanged.", "price_differs");
        const of = await stockOf(q, await loadOrders(q, web, skus), r.now);
        if (of(to).available < qty) return short(of, [{ sku: to, qty }], "Not enough available for the exchange.");
        let n = Math.max(...lines.map((l) => l.line));
        for (const t of taken) {
          await q.query("UPDATE merch_sale_lines SET exchanged=exchanged+$3 WHERE sale_id=$1 AND line=$2", [id, t.line.line, t.qty]);
          await insertLine(q, id, ++n, to, next.name, next.size, t.qty, t.line.price);
        }
        await move(q, from, "return", qty, reason, who.actor, r.now);
        await move(q, to, "sale", -qty, reason, who.actor, r.now);
        await audit(q, who.actor, "merch_sale_exchange", id, r.now, { from, to, qty, reason });
      });
    }),

    route("POST", "/oc/merch/sales/:id/confirm", async (r) => {
      const who = await auth.duty(r, "finance");
      const id = uuid(r.params[0], "id");
      const reference = r.body.reference === undefined || r.body.reference === null ? null : text(r.body.reference, "reference", 120, 0) || null;
      return change(id, null, "confirm", r.now, [], async (q, sale) => {
        if (sale.method !== "transfer") throw new HttpError(409, "Only a transfer is confirmed.", "not_transfer");
        alive(sale);
        if (sale.state === "confirmed") return;
        await q.query("UPDATE merch_sales SET state='confirmed', reference=$2, confirmed_by=$3, confirmed_at=$4 WHERE id=$1", [id, reference, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "merch_sale_confirm", id, r.now, { reference });
      });
    }),

    route("POST", "/oc/merch/close", async (r) => {
      const who = await auth.duty(r, "merch");
      const id = uuid(r.body.id, "id"), counted = int(r.body.counted, "counted", 0, 1_000_000_000_000);
      const reason = r.body.reason === undefined || r.body.reason === null ? null : text(r.body.reason, "reason", 200, 0) || null;
      return db.tx(async (q) => {
        await lock(q, ["cash"]);
        await lock(q, [`req:${id}`]);
        return once(q, id, "close", r.now, async () => {
          const { expected } = (await q.query("SELECT coalesce(sum(amount),0)::bigint AS expected FROM merch_cash WHERE close_id IS NULL")).rows[0];
          const difference = counted - expected;
          if (difference && !reason) throw new HttpError(400, `The count differs from the expected ${expected} by ${difference}. Give a reason.`, "reason_needed");
          const previous = (await q.query("SELECT max(at) AS at FROM merch_closes")).rows[0].at;
          const row = (await q.query(`INSERT INTO merch_closes (id,actor,person_id,at,from_at,expected,counted,difference,reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [id, who.actor, who.participantId, new Date(r.now), previous, expected, counted, difference, reason])).rows[0];
          await q.query("UPDATE merch_cash SET close_id=$1 WHERE close_id IS NULL", [id]);
          await audit(q, who.actor, "merch_close", id, r.now, { expected, counted, difference, reason });
          return { body: { close: toClose(row) } };
        });
      });
    }),

    route("POST", "/oc/merch/close/:id/confirm", async (r) => {
      const who = await auth.duty(r, "finance");
      const id = uuid(r.params[0], "id");
      return db.tx(async (q) => {
        const c = (await q.query("SELECT * FROM merch_closes WHERE id=$1 FOR UPDATE", [id])).rows[0];
        if (!c) throw new HttpError(404, "Cash close not found.", "not_found");
        if (c.actor === who.actor || (c.person_id && c.person_id === who.participantId)) throw new HttpError(403, "Another person must confirm this close.", "same_person");
        if (c.confirmed_by && c.confirmed_by !== who.actor) throw new HttpError(409, `Already confirmed by ${c.confirmed_by}.`, "already_confirmed");
        if (!c.confirmed_by) {
          await q.query("UPDATE merch_closes SET confirmed_by=$2, confirmed_at=$3 WHERE id=$1", [id, who.actor, new Date(r.now)]);
          await audit(q, who.actor, "merch_close_confirm", id, r.now);
        }
        return { body: { close: toClose({ ...c, confirmed_by: who.actor }) } };
      });
    })
  ];
}
