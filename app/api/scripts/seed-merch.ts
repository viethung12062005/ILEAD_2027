/* Invented merchandise data for a DEVELOPMENT database: a demo catalogue, 25 orders in every state, stock, sales and one closed
   cash shift. All prices are demo values. It replaces the merch tables, so only the development seed may call it. */
import crypto from "node:crypto";
import type { Q } from "../src/platform/db.ts";
import { DEMO_CATALOG, skusOf } from "../src/modules/merch-catalog.ts";

export async function seedMerch(q: Q, now: number): Promise<void> {
  await q.query("TRUNCATE merch_catalog, merch_settings, merch_bundles, merch_imports, merch_requests, merch_movements, merch_handovers, merch_handover_lines, merch_sales, merch_sale_lines, merch_closes, merch_cash RESTART IDENTITY CASCADE");
  const skus = skusOf(DEMO_CATALOG), at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000);
  await q.query("INSERT INTO merch_catalog VALUES (1,$1,$2)", [JSON.stringify(DEMO_CATALOG), at(0)]);
  await q.query("INSERT INTO merch_settings VALUES (1,'Demo merch desk','08:00 to 20:00 (demo)')");
  await q.query("INSERT INTO merch_bundles VALUES ('demo-duo','demo-cap',1),('demo-duo','demo-pin',1)");

  const move = (sku: string, kind: string, qty: number, reason: string | null, minutesAgo: number) =>
    q.query("INSERT INTO merch_movements (sku,kind,qty,reason,actor,at) VALUES ($1,$2,$3,$4,'Demo OC',$5)", [sku, kind, qty, reason, at(minutesAgo)]);
  for (const sku of skus.keys()) await move(sku, "count", 30, "Demo starting stock", 600);

  const emails = ["full@example.com", "half1@example.com", "half2@example.com", "idg@example.com", "night@example.com"];
  const names = [...skus.keys()];
  for (let i = 0; i < 25; i++) {
    const code = `DEMO-${String(i + 1).padStart(3, "0")}`, paid = i % 5 !== 4;
    const lines = [{ sku: names[i % names.length], qty: 1 + (i % 2) }, { sku: "demo-pin", qty: 1 }].filter((l, n, all) => all.findIndex((x) => x.sku === l.sku) === n);
    await q.query("INSERT INTO merch_imports VALUES ($1,$2,$3,$4,$5,$6,$7,'Demo OC')",
      [code, `Demo Person ${i + 1}`, emails[i] ?? `person${i}@example.com`, i % 2 ? "Danang" : "Hanoi", paid, JSON.stringify(lines), at(2000 - i)]);
    /* Of the paid ones: some collected, some partly, one by a friend, one for a committee, one undone, the rest waiting. */
    if (!paid || i % 5 === 3) continue;
    const given = i % 5 === 1 ? lines.slice(0, 1) : lines, undone = i === 12;
    const h = (await q.query("INSERT INTO merch_handovers (order_code,committee,receiver,actor,at,undone_at,undone_by,undo_reason) VALUES ($1,$2,$3,'Demo OC',$4,$5,$6,$7) RETURNING id",
      [code, i === 10 ? "Hanoi" : null, i === 7 ? "Demo Friend" : i === 10 ? "Demo Committee Lead" : `Demo Person ${i + 1}`, at(300 - i), undone ? at(100) : null, undone ? "Demo OC" : null, undone ? "Demo wrong size" : null])).rows[0];
    for (const l of given) {
      await q.query("INSERT INTO merch_handover_lines VALUES ($1,$2,$3)", [h.id, l.sku, l.qty]);
      await move(l.sku, "handover", -l.qty, null, 300 - i);
      if (undone) await move(l.sku, "handover", l.qty, "Demo wrong size", 100);
    }
  }

  const sale = async (method: "cash" | "transfer", state: string, sku: string, qty: number, minutesAgo: number, closeId: string | null) => {
    const id = crypto.randomUUID(), s = skus.get(sku)!, total = s.price * qty;
    await q.query("INSERT INTO merch_sales (id,at,actor,method,total,state,memo) VALUES ($1,$2,'Demo OC',$3,$4,$5,$6)",
      [id, at(minutesAgo), method, total, state, `ILPOSDEMO${minutesAgo}`]);
    await q.query("INSERT INTO merch_sale_lines (sale_id,line,sku,name,size,qty,price) VALUES ($1,1,$2,$3,$4,$5,$6)", [id, sku, s.name, s.size, qty, s.price]);
    await move(sku, "sale", -qty, null, minutesAgo);
    if (state === "undone") await move(sku, "sale", qty, "Demo mistake", minutesAgo - 1);
    else if (method === "cash") await q.query("INSERT INTO merch_cash (sale_id,amount,actor,at,close_id) VALUES ($1,$2,'Demo OC',$3,$4)", [id, total, at(minutesAgo), closeId]);
  };
  const close = crypto.randomUUID(), expected = skus.get("demo-tee-M")!.price * 2 + skus.get("demo-cap")!.price;
  await q.query("INSERT INTO merch_closes (id,actor,at,expected,counted,difference,confirmed_by,confirmed_at) VALUES ($1,'Demo OC',$2,$3,$3,0,'Demo Finance',$4)", [close, at(200), expected, at(190)]);
  await sale("cash", "done", "demo-tee-M", 2, 260, close);
  await sale("cash", "done", "demo-cap", 1, 250, close);
  await sale("cash", "done", "demo-pin", 3, 60, null);
  await sale("transfer", "waiting", "demo-tee-S", 1, 50, null);
  await sale("transfer", "confirmed", "demo-cap", 1, 40, null);
  await sale("cash", "undone", "demo-pin", 1, 30, null);
}
