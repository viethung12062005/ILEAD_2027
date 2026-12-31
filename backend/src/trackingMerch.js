/* Delegate Tracking Tool: the two merch tabs (README "Delegate Tracking Tool").
   "Merch Tracking" has four blocks that share their columns: revenue by payment state, pieces to prepare per product and size (sold alone + inside combos), sets sold per
   combo, then every order, oldest first. Cancelled and expired orders stay in the list but are not counted.
   "Merch No Proof" lists the open orders whose buyer has not uploaded a payment proof. Amounts are the stored ones; nothing is priced here. */
import { SITE, productById } from "./catalog.js";
import { ms } from "./db.js";
import { plain } from "./trackingTabs.js";
import { vnTime } from "./trackingModel.js";

export const MERCH = "Merch Tracking";
export const MERCH_NO_PROOF = "Merch No Proof";
const NO_PROOF = "No proof yet", PROOF = "Proof to check";

export async function loadMerch(db) {
  const orders = (await db.query(`SELECT code, name, email, phone, facebook, lc, aiesec_function, registered, vat_invoice, remark, items_json, amount, discount, status, cancelled_at,
    proof_key IS NOT NULL AS has_proof, completed_at, ${ms("created_at")} AS created_ms, ${ms("paid_at")} AS paid_ms FROM merch_orders ORDER BY created_at, code`)).rows;
  const combos = (await db.query("SELECT id, name, price, slots, sold, items_json, active FROM merch_combos ORDER BY sort, created_at, id")).rows;
  return { orders: orders.map((o) => ({ ...o, lines: JSON.parse(o.items_json) })), combos: combos.map((c) => ({ ...c, items: JSON.parse(c.items_json) })) };
}

const statusOf = (o) => (o.status === "PAID" ? (o.completed_at ? "Completed" : "Paid") : o.status === "EXPIRED" ? (o.cancelled_at ? "Cancelled" : "Expired") : o.has_proof ? PROOF : NO_PROOF);
const nameOf = (id) => productById(id)?.name || id;
const aloneText = (o) => o.lines.filter((l) => !l.combo).map((l) => `${l.qty} × ${l.name}${l.size ? ` ${l.size}` : ""}`).join("\n");
const comboText = (o) => o.lines.filter((l) => l.combo).map((l) => `${l.qty} × ${l.name} (${l.detail})`).join("\n");
/* A promotion deal has no list of pieces, so it counts as none. */
const piecesOf = (o) => o.lines.reduce((t, l) => t + (l.deal ? 0 : l.qty * (l.combo ? (l.picks || []).length : 1)), 0);

const NONE = { alone: 0, combo: 0, paid: 0, waiting: 0 };
const sum = (list) => list.reduce((t, n) => ({ alone: t.alone + n.alone, combo: t.combo + n.combo, paid: t.paid + n.paid, waiting: t.waiting + n.waiting }), NONE);
const counts = (n) => [n.alone, n.combo, n.alone + n.combo, n.paid, n.waiting];

/* items: product id -> { name, sizes: Map size -> counts in pieces }; sets: combo id -> its row, in sets. */
function countOrders({ orders, combos }) {
  const items = new Map(SITE.products.map((p) => [p.id, { name: p.name, sizes: new Map() }]));
  const sets = new Map(combos.map((c) => [c.id, { name: c.active ? c.name : `${c.name} (off)`, price: c.price, slots: c.slots ?? "No limit", left: c.slots == null ? "" : Math.max(c.slots - c.sold, 0),
    inside: c.items.map((i) => `${i.qty} × ${nameOf(i.id)}`).join(", "), paid: 0, waiting: 0 }]));
  const pieces = (id, name, size, from, state, qty) => {
    if (!items.has(id)) items.set(id, { name: name || id, sizes: new Map() });
    const sizes = items.get(id).sizes, n = sizes.get(size || "") || { ...NONE };
    n[from] += qty; n[state] += qty; sizes.set(size || "", n);
  };
  for (const o of orders) {
    if (o.status === "EXPIRED") continue;
    const state = o.status === "PAID" ? "paid" : "waiting";
    for (const l of o.lines) {
      if (!l.combo && !l.deal) { pieces(l.id, l.name, l.size, "alone", state, l.qty); continue; }
      /* A deal, or a combo that is no longer in the table. */
      if (!sets.has(l.id)) sets.set(l.id, { name: l.name, price: l.price, slots: "", left: "", inside: l.deal ? "Promotion deal: its pieces are not counted in block 2" : l.detail, paid: 0, waiting: 0 });
      sets.get(l.id)[state] += l.qty;
      for (const x of l.picks || []) pieces(x.id, x.name, x.size, "combo", state, l.qty);
    }
  }
  return { items, sets: [...sets.values()] };
}

/* Money of the open and paid orders by payment state. Sold alone + in combos (deals included) - discount = the stored amount. */
function revenueRows(orders) {
  const zero = () => ({ orders: 0, alone: 0, combo: 0, discount: 0, amount: 0 }), by = { Paid: zero(), [PROOF]: zero(), [NO_PROOF]: zero() }, all = zero();
  for (const o of orders) {
    if (o.status === "EXPIRED") continue;
    for (const t of [by[o.status === "PAID" ? "Paid" : statusOf(o)], all]) {
      t.orders += 1; t.discount += Number(o.discount); t.amount += Number(o.amount);
      for (const l of o.lines) t[l.combo || l.deal ? "combo" : "alone"] += Number(l.price) * l.qty;
    }
  }
  return [["Paid (money received)", by.Paid], [PROOF, by[PROOF]], [NO_PROOF, by[NO_PROOF]], ["Total if everyone pays", all]].map(([name, t]) => [name, t.orders, t.alone, t.combo, t.discount, t.amount]);
}

export function merchTracking(data, now) {
  const { items, sets } = countOrders(data);
  const rows = [], push = (cells) => rows.push(cells.map(plain)) - 1;
  const title = push([`Merch pre-orders, updated ${vnTime(now)} (Vietnam time)`]);

  const bands = [push(["1. Revenue in VND (cancelled and expired orders are not counted)"])];
  const heads = [push(["Payment", "Orders", "Sold alone", "In combos", "Discount", "Revenue"])];
  const moneyFrom = rows.length;
  for (const r of revenueRows(data.orders)) push(r);
  const moneyTo = rows.length, totals = [moneyTo - 1];

  push([]);
  bands.push(push(["2. Pieces to prepare (cancelled and expired orders are not counted)"]));
  heads.push(push(["Item", "Size", "Sold alone", "In combos", "Total", "Paid", "Not paid yet"]));
  const products = [];
  for (const [id, it] of items) {
    const sized = [...it.sizes.keys()].some(Boolean);
    products.push(push([it.name, sized ? "All sizes" : "", ...counts(sum([...it.sizes.values()]))]));
    if (sized) for (const s of new Set([...(productById(id)?.sizes ?? SITE.sizes), ...it.sizes.keys()])) push(["", s || "No size", ...counts(it.sizes.get(s) || NONE)]);
  }
  totals.push(push(["Total", "", ...counts(sum([...items.values()].flatMap((it) => [...it.sizes.values()])))]));

  push([]);
  bands.push(push(["3. Combos sold (sets)"]));
  heads.push(push(["Combo", "Price (VND)", "Slots", "Slots left", "Total", "Paid", "Not paid yet", "What is inside"]));
  const comboFrom = rows.length, tot = (k) => sets.reduce((t, c) => t + c[k], 0);
  for (const c of sets) push([c.name, Number(c.price), c.slots, c.left, c.paid + c.waiting, c.paid, c.waiting, c.inside]);
  const comboTo = rows.length;
  totals.push(push(["Total", "", "", "", tot("paid") + tot("waiting"), tot("paid"), tot("waiting")]));

  push([]);
  bands.push(push(["4. All orders"]));
  heads.push(push(["Name", "LC", "Status", "Pieces", "Amount (VND)", "Ordered at", "Paid at", "Items sold alone", "Combos", "Phone", "Email", "Facebook", "Function", "Registered as delegate", "VAT invoice", "Note", "Order code"]));
  const orderFrom = rows.length;
  for (const o of data.orders) push([o.name, o.lc, statusOf(o), piecesOf(o), Number(o.amount), vnTime(o.created_ms), vnTime(o.paid_ms), aloneText(o), comboText(o), o.phone, o.email, o.facebook,
    o.aiesec_function, o.registered == null ? "" : o.registered ? "Yes" : "No", o.vat_invoice ? "Yes" : "No", o.remark, o.code]);

  const width = rows[heads.at(-1)].length;
  const vnd = [...[2, 3, 4, 5].map((col) => ({ col, from: moneyFrom, to: moneyTo })), { col: 1, from: comboFrom, to: comboTo }, { col: 4, from: orderFrom, to: rows.length }].filter((c) => c.to > c.from);
  /* No frozen column: the titles are merged over the first columns, and Sheets refuses a merge across a frozen edge. */
  return { name: MERCH, rows, style: { headerRows: heads, bandRows: bands, totalRows: totals, frozenRows: 1, frozenCols: 0, noBanding: true, vnd,
    fills: [{ r0: title, r1: title + 1, c0: 0, c1: width, bg: "night", fg: "gold", size: 14 }, ...products.map((r) => ({ r0: r, r1: r + 1, c0: 0, c1: 7, bg: "band", fg: "night" }))],
    merges: [title, ...bands].map((r) => ({ r0: r, r1: r + 1, c0: 0, c1: 7 })), attention: [{ col: 2, texts: [NO_PROOF, PROOF] }],
    widths: { default: 120, 0: 220, 5: 135, 6: 135, 7: 260, 8: 380, 10: 220, 11: 220, 12: 180, 15: 240 } } };
}

export function merchNoProof({ orders }) {
  const rows = [["Name", "LC", "Phone", "Email", "Facebook", "Items sold alone", "Combos", "Amount (VND)", "Ordered at", "Function", "Note", "Order code"]];
  for (const o of orders) if (statusOf(o) === NO_PROOF) rows.push([o.name, o.lc, o.phone, o.email, o.facebook, aloneText(o), comboText(o), Number(o.amount), vnTime(o.created_ms), o.aiesec_function, o.remark, o.code].map(plain));
  return { name: MERCH_NO_PROOF, rows, style: { headerRows: [0], frozenRows: 1, frozenCols: 1, vnd: [7], attention: [], widths: { default: 130, 0: 200, 3: 220, 4: 220, 5: 240, 6: 340, 9: 180, 10: 240 } } };
}
