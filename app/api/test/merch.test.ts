/* Merchandise: duties, catalogue, orders, stock, handover, sales and cash. Real PostgreSQL, in a database of its own. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { createCatalog, parseCatalog, skusOf } from "../src/modules/merch-catalog.ts";
import { merchExport } from "../src/modules/merch.ts";
import { seedMerch } from "../scripts/seed-merch.ts";
import { at } from "../../shared/conference.ts";

const base_url = new URL(process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test");
const DB = "ilead_merch_test", tag = crypto.randomBytes(4).toString("hex");
let site: Db, db: Db, base = "", server: ReturnType<typeof createApp>, web: http.Server, down = false, hits = 0;
let T = at("2027-01-28", "10:00");
const uuid = () => crypto.randomUUID();

const catalogue = {
  sizes: ["S", "M"],
  products: [
    { id: "tee", name: "Test tee", price: 100000, type: "sizes" },
    { id: "cap", name: "Test cap", price: 50000, type: "simple" },
    { id: "pin", name: "Test pin", price: 50000, type: "simple" },
    { id: "bag", name: "Test bag", price: 70000, type: "simple" }
  ]
};

const who: Record<string, string> = {}, ids: Record<string, string> = {};
const call = async (method: string, path: string, as: string, body?: unknown, app = base) => {
  const res = await fetch(`${app}/api/app${path}`, {
    method, headers: { "X-Demo-Now": String(T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(who[as] ? { Cookie: who[as] } : {}) },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const ok = async (method: string, path: string, as: string, body?: unknown) => {
  const r = await call(method, path, as, body);
  assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r.body;
};
const refused = async (status: number, code: string, method: string, path: string, as: string, body?: unknown) => {
  const r = await call(method, path, as, body);
  assert.deepEqual([r.status, r.body?.error], [status, code], `${method} ${path}: ${JSON.stringify(r.body)}`);
  return r.body;
};

const person = async (key: string, email: string, o: { kind?: string; duties?: string[]; committee?: string; state?: string } = {}) => {
  const id = (await db.query("INSERT INTO participants (name,email,committee,kind,duties,state,pass_token,hello_token) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [`Name ${key}`, email, o.committee ?? "Danang", o.kind ?? "delegate", o.duties ?? [], o.state ?? "ACTIVE", uuid(), uuid()])).rows[0].id;
  const token = uuid();
  await db.query("INSERT INTO sessions (token_hash,participant_id,expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date(at("2027-03-01", "00:00"))]);
  who[key] = `il_app=${token}`;
  ids[key] = id;
};
const webOrder = (code: string, email: string, lines: object[], status = "PAID", name = `Buyer ${code}`) => site.query(
  "INSERT INTO merch_orders (code,email,name,phone,items_json,amount,status,created_at,expires_at) VALUES ($1,$2,$3,'phone-secret',$4,1000,$5,now(),now())",
  [code, email, name, JSON.stringify(lines), status]);

const count = (sku: string, qty: number) => ok("POST", "/oc/merch/stock", "desk", { id: uuid(), sku, kind: "count", qty, reason: "Test count" });
const item = async (sku: string) => (await ok("GET", "/oc/merch", "desk")).items.find((i: any) => i.sku === sku);
const sell = (lines: object[], method = "cash", extra: object = {}) => call("POST", "/oc/merch/sales", "desk", { id: uuid(), lines, method, ...extra });
const handover = (code: string, lines: object[], id = uuid(), receiver = "Receiver") => call("POST", `/oc/merch/orders/${code}/handover`, "desk", { id, lines, receiver });
const order = async (code: string) => (await ok("GET", `/oc/merch/orders?q=${code}`, "desk")).orders[0];
const listen = async (s: http.Server) => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
const start = (database: Db) => createApp({ db: database, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });

before(async () => {
  const admin = new pg.Client({ connectionString: base_url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${DB}`).catch((e) => { if (e.code !== "42P04" && e.code !== "23505") throw e; });
  await admin.end();
  const url = new URL(base_url);
  url.pathname = `/${DB}`;
  site = createDb(url.href, `m_site_${tag}`, "public", 2);
  db = createDb(url.href, `m_${tag}`, site.schema, 12);
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, fileURLToPath(new URL("../migrations", import.meta.url)));

  web = http.createServer((req, res) => {
    if (down || req.url !== "/api/merch/catalog") { res.writeHead(503).end(); return; }
    hits++;
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(catalogue));
  });
  Object.assign(process.env, { WEBSITE_API_URL: await listen(web), MERCH_BANK_ID: "VCB", MERCH_ACCOUNT_NO: "0123456789", MERCH_ACCOUNT_NAME: "TEST HOLDER" });
  server = start(db);
  base = await listen(server);

  await person("desk", "desk@example.com", { kind: "oc", duties: ["merch"] });
  await person("finance", "finance@example.com", { kind: "oc", duties: ["finance"] });
  await person("both", "both@example.com", { kind: "oc", duties: ["merch", "finance"] });
  await person("other", "other@example.com", { kind: "oc", duties: ["scan", "people", "admin"] });
  await person("ann", "ann@example.com", { committee: "Hue" });
  await person("annNight", "ann@example.com", { kind: "night", committee: "Hue" });
  await person("bob", "bob@example.com", { committee: "Hue" });
  await person("gone", "gone@example.com", { committee: "Hue", state: "WITHDRAWN" });
});
after(async () => {
  server.close();
  web.close();
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`);
  await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close();
  await site.close();
});

const WRITES: [string, string, "merch" | "finance"][] = [
  ["POST", "/oc/merch/orders/import", "merch"], ["POST", "/oc/merch/orders/AAA/handover", "merch"], ["POST", "/oc/merch/handover-committee", "merch"],
  ["POST", `/oc/merch/handovers/${uuid()}/undo`, "merch"], ["POST", "/oc/merch/stock", "merch"], ["PUT", "/oc/merch/settings", "merch"],
  ["POST", "/oc/merch/sales", "merch"], ["POST", `/oc/merch/sales/${uuid()}/undo`, "merch"], ["POST", `/oc/merch/sales/${uuid()}/return`, "merch"],
  ["POST", `/oc/merch/sales/${uuid()}/exchange`, "merch"], ["POST", `/oc/merch/sales/${uuid()}/confirm`, "finance"],
  ["POST", "/oc/merch/close", "merch"], ["POST", `/oc/merch/close/${uuid()}/confirm`, "finance"]
];

test("every route refuses a visitor and a person without the duty", async () => {
  for (const [method, path, duty] of WRITES) {
    await refused(401, "signed_out", method, path, "nobody");
    for (const as of ["other", "ann", duty === "merch" ? "finance" : "desk"]) await refused(403, "forbidden", method, path, as);
  }
  for (const path of ["/oc/merch", "/oc/merch/orders", "/oc/merch/sales"]) {
    await refused(401, "signed_out", "GET", path, "nobody");
    for (const as of ["other", "ann"]) await refused(403, "forbidden", "GET", path, as);
    for (const as of ["desk", "finance"]) await ok("GET", path, as);
  }
  await refused(401, "signed_out", "GET", "/me/merch", "nobody");
});

test("the catalogue is read from the website, kept 5 minutes, and survives an outage", async () => {
  const board = await ok("GET", "/oc/merch", "desk");
  assert.deepEqual(board.items.map((i: any) => i.sku), ["tee-S", "tee-M", "cap", "pin", "bag"]);
  const after1 = hits;
  T += 4 * 60_000;
  await ok("GET", "/oc/merch", "desk");
  assert.equal(hits, after1);
  T += 2 * 60_000;
  await ok("GET", "/oc/merch", "desk");
  assert.equal(hits, after1 + 1);
  down = true;
  T += 6 * 60_000;
  assert.equal((await ok("GET", "/oc/merch", "desk")).items.length, 5);
  /* A freshly started server has only the stored copy. */
  const second = start(db), url = await listen(second);
  assert.equal((await call("GET", "/oc/merch", "desk", undefined, url)).body.items.length, 5);
  second.close();
  down = false;
  T += 6 * 60_000;
});

test("a product can have its own sizes and a size that costs more; an older catalogue without them still works", () => {
  const list = (products: unknown[]) => [...skusOf(parseCatalog({ sizes: ["S", "2XL", "3XL"], products })).values()].map((s) => [s.sku, s.price]);
  const jersey = { id: "jersey", name: "Jersey", price: 199000, type: "sizes" }, tee = { id: "tee", name: "Tee", price: 100000, type: "sizes" };
  assert.deepEqual(list([{ ...jersey, sizes: ["S", "2XL"], sizeExtra: { "2XL": 5000 } }, tee]), [["jersey-S", 199000], ["jersey-2XL", 204000], ["tee-S", 100000], ["tee-2XL", 100000], ["tee-3XL", 100000]]);
  assert.deepEqual(list([{ ...jersey, sizeExtra: { S: -1, "2XL": "5000" } }]), [["jersey-S", 199000], ["jersey-2XL", 199000], ["jersey-3XL", 199000]], "a bad extra is ignored");
});

test("without a catalogue the lists are empty; development falls back to the demo one", async () => {
  const empty = createDb(new URL(`/${DB}`, base_url).href, `m_empty_${tag}`, `m_none_${tag}`, 2);
  await migrate(empty, fileURLToPath(new URL("../migrations", import.meta.url)));
  assert.equal((await createCatalog(empty, {})(T)).size, 0);
  assert.ok((await createCatalog(empty, { NODE_ENV: "development", WEBSITE_API_URL: "http://127.0.0.1:1" })(T)).has("demo-cap"));
  /* No website URL, no view: the desk still opens and says there are no website orders. */
  const saved = process.env.WEBSITE_API_URL;
  delete process.env.WEBSITE_API_URL;
  const app = start(empty), url = await listen(app);
  process.env.WEBSITE_API_URL = saved;
  const id = (await empty.query("INSERT INTO participants (name,email,kind,duties,pass_token,hello_token) VALUES ('E','e@example.com','oc','{merch}','a','b') RETURNING id")).rows[0].id;
  await empty.query("INSERT INTO sessions (token_hash,participant_id,expires_at) VALUES ($1,$2,'2027-03-01')", [sha("empty-token"), id]);
  who.empty = "il_app=empty-token";
  const board = await call("GET", "/oc/merch", "empty", undefined, url);
  assert.equal(board.status, 200);
  assert.deepEqual([board.body.items, board.body.report, board.body.notCollected], [[], [], 0]);
  assert.deepEqual((await call("GET", "/oc/merch/orders", "empty", undefined, url)).body, { orders: [] });
  const mine = await call("GET", "/me/merch", "empty", undefined, url);
  assert.deepEqual(mine.body, { orders: [], desk: null, hold: null, items: [] });
  app.close();
  await empty.query(`DROP SCHEMA ${empty.schema} CASCADE`);
  await empty.close();
});

test("stock is a ledger: count sets, others move, repeated ids count once", async () => {
  await count("cap", 5);
  await count("cap", 4);
  const id = uuid(), body = { id, sku: "cap", kind: "in", qty: 3, reason: "Delivery" };
  const [a, b] = await Promise.all([ok("POST", "/oc/merch/stock", "desk", body), ok("POST", "/oc/merch/stock", "desk", body)]);
  assert.deepEqual(a, b);
  assert.equal((await item("cap")).stock, 7);
  await ok("POST", "/oc/merch/stock", "desk", { id: uuid(), sku: "cap", kind: "damaged", qty: 2, reason: "Torn" });
  await ok("POST", "/oc/merch/stock", "desk", { id: uuid(), sku: "cap", kind: "correction", qty: -1, reason: "Miscount" });
  assert.equal((await item("cap")).stock, 4);
  await refused(409, "not_available", "POST", "/oc/merch/stock", "desk", { id: uuid(), sku: "cap", kind: "damaged", qty: 5, reason: "x" });
  await refused(409, "id_reused", "POST", "/oc/merch/stock", "desk", { ...body, sku: "pin" });
  for (const bad of [{ kind: "sale" }, { qty: 0 }, { qty: 100001 }, { qty: 1.5 }, { reason: "" }, { reason: "x".repeat(201) }, { id: "1" }, { sku: "nothing" }])
    assert.equal((await call("POST", "/oc/merch/stock", "desk", { ...body, id: uuid(), ...bad })).status, 400, JSON.stringify(bad));
});

test("import: preview, row errors, re-import, and no clash with website orders", async () => {
  await webOrder("ILMWEB", "Ann@Example.com", [{ id: "tee", size: "M", name: "Test tee", price: 100000, qty: 2 }, { id: "cap", name: "Test cap", price: 50000, qty: 1 }]);
  const row = { code: "imp-1", name: "Import One", email: "bob@example.com", committee: "Hue", sku: "pin", qty: 1, paid: true };
  const preview = await ok("POST", "/oc/merch/orders/import", "desk", { rows: [row, { ...row, sku: "nothing" }, { ...row, code: "ILMWEB" }], preview: true });
  assert.deepEqual([preview.ok, preview.errors.map((e: any) => e.row)], [1, [2, 3]]);
  assert.equal(await order("IMP-1"), undefined);
  await refused(400, "import_invalid", "POST", "/oc/merch/orders/import", "desk", { rows: [row, { ...row, qty: 0 }] });
  for (const rows of [[], Array(3001).fill({})]) assert.equal((await call("POST", "/oc/merch/orders/import", "desk", { rows })).status, 400);
  await ok("POST", "/oc/merch/orders/import", "desk", { rows: [row, { ...row, qty: 1 }] });
  await ok("POST", "/oc/merch/orders/import", "desk", { rows: [row, { ...row, qty: 1 }] });
  assert.deepEqual((await order("IMP-1")).lines, [{ sku: "pin", name: "Test pin", size: null, qty: 2, given: 0 }]);
});

test("orders match by e-mail, carry no e-mail or phone, and owed stock cannot be sold", async () => {
  const web = await order("ILMWEB");
  assert.deepEqual([web.source, web.paid, web.committee, web.personId], ["website", true, "Hue", ids.ann]);
  assert.ok(!/@|secret/.test(JSON.stringify(await ok("GET", "/oc/merch/orders", "desk"))));
  const night = (await ok("GET", `/oc/merch/orders?person=${ids.annNight}`, "desk")).orders;
  assert.deepEqual(night.map((o: any) => [o.code, o.personId]), [["ILMWEB", ids.annNight]]);
  await count("tee-M", 3);
  assert.deepEqual(await item("tee-M").then((i) => [i.stock, i.owed, i.available]), [3, 2, 1]);
  const no = await sell([{ sku: "tee-M", qty: 2 }]);
  assert.deepEqual([no.status, no.body.error, no.body.items[0].available, no.body.items[0].owed], [409, "not_available", 1, 2]);
});

test("the last free item is sold once, and the price is the server's", async () => {
  const two = await Promise.all([sell([{ sku: "tee-M", qty: 1, price: 1 }]), sell([{ sku: "tee-M", qty: 1 }])]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  const sale = two.find((r) => r.status === 200)!.body;
  assert.deepEqual([sale.sale.total, sale.sale.state, sale.qr], [100000, "done", null]);
  assert.equal((await item("tee-M")).available, 0);
  /* The same id sent twice at once makes one sale. */
  await count("bag", 5);
  const body = { id: uuid(), lines: [{ sku: "bag", qty: 1 }], method: "transfer", buyerId: ids.bob, enteredLater: true };
  const [a, b] = await Promise.all([ok("POST", "/oc/merch/sales", "desk", body), ok("POST", "/oc/merch/sales", "desk", body)]);
  assert.deepEqual(a, b);
  assert.equal((await item("bag")).stock, 4);
  assert.deepEqual([a.sale.state, a.sale.buyer, a.sale.enteredLater], ["waiting", "Name bob", true]);
  assert.match(a.sale.memo, /^ILPOS[2-9A-Z]{6}$/);
  assert.ok(a.qr.startsWith("000201") && a.qr.includes(a.sale.memo));
  for (const bad of [{ lines: [] }, { lines: [{ sku: "bag", qty: 101 }] }, { lines: Array(31).fill({ sku: "bag", qty: 1 }) }, { method: "card" }, { buyerId: ids.gone }, { lines: [{ sku: "nothing", qty: 1 }] }])
    assert.equal((await call("POST", "/oc/merch/sales", "desk", { ...body, id: uuid(), ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await ok("GET", "/oc/merch", "finance")).waitingTransfers, 1);
  const confirmed = await ok("POST", `/oc/merch/sales/${a.sale.id}/confirm`, "finance", { reference: "BANK-REF" });
  assert.equal(confirmed.sale.state, "confirmed");
  await ok("POST", `/oc/merch/sales/${a.sale.id}/confirm`, "finance", {});
  await refused(409, "confirmed", "POST", `/oc/merch/sales/${a.sale.id}/undo`, "desk", { reason: "x" });
  assert.equal((await ok("GET", "/oc/merch/sales?state=waiting", "desk")).sales.length, 0);
});

test("handover: unpaid refused, in parts, once, with stock, and undone", async () => {
  await webOrder("ILMUNPAID", "bob@example.com", [{ id: "cap", qty: 1 }], "PENDING");
  assert.equal((await handover("ILMUNPAID", [{ sku: "cap", qty: 1 }])).body.error, "not_paid");
  assert.equal((await handover("NOSUCH", [{ sku: "cap", qty: 1 }])).status, 404);
  assert.equal((await handover("ILMWEB", [{ sku: "pin", qty: 1 }])).status, 400);
  assert.equal((await handover("ILMWEB", [{ sku: "tee-M", qty: 3 }])).status, 400);
  const id = uuid(), first = await handover("ILMWEB", [{ sku: "tee-M", qty: 1 }], id, "A friend");
  assert.equal(first.status, 200);
  assert.deepEqual((await handover("ILMWEB", [{ sku: "tee-M", qty: 1 }], id, "A friend")).body, first.body);
  assert.equal(first.body.order.lines.find((l: any) => l.sku === "tee-M").given, 1);
  const rest = [{ sku: "tee-M", qty: 1 }, { sku: "cap", qty: 1 }];
  const two = await Promise.all([handover("ILMWEB", rest), handover("ILMWEB", rest)]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  const again = two.find((r) => r.status === 409)!.body;
  assert.deepEqual([again.error, again.handover.receiver], ["already_given", "A friend"]);
  assert.equal((await item("tee-M")).stock, 0);
  const done = two.find((r) => r.status === 200)!.body.handover.id;
  await ok("POST", `/oc/merch/handovers/${done}/undo`, "desk", { reason: "Wrong person" });
  await ok("POST", `/oc/merch/handovers/${done}/undo`, "desk", { reason: "Wrong person" });
  assert.deepEqual(await item("tee-M").then((i) => [i.stock, i.owed]), [1, 1]);
  assert.equal((await order("ILMWEB")).handovers.filter((h: any) => h.undone).length, 1);
  /* Nothing in stock: nothing is handed over. */
  await webOrder("ILMEMPTY", "x@example.com", [{ id: "tee", size: "S", qty: 1 }]);
  assert.equal((await handover("ILMEMPTY", [{ sku: "tee-S", qty: 1 }])).body.error, "not_available");
  /* Handed-over items cannot be taken out of an imported order. */
  await ok("POST", "/oc/merch/stock", "desk", { id: uuid(), sku: "pin", kind: "count", qty: 10, reason: "Count" });
  assert.equal((await handover("IMP-1", [{ sku: "pin", qty: 1 }])).status, 200);
  const row = { code: "IMP-1", name: "Import One", email: "bob@example.com", committee: "Hue", sku: "pin", qty: 2, paid: false };
  await refused(400, "import_invalid", "POST", "/oc/merch/orders/import", "desk", { rows: [row] });
});

test("bundles: a mapped deal becomes its items, an unmapped one cannot be handed over and is listed", async () => {
  await db.query("INSERT INTO merch_bundles VALUES ('deal-duo','cap',1),('deal-duo','pin',2)");
  await webOrder("ILMDEAL", "x@example.com", [{ id: "deal-duo", deal: true, name: "Duo", qty: 1 }, { id: "deal-unknown", deal: true, name: "Mystery", qty: 1 }]);
  const o = await order("ILMDEAL");
  assert.deepEqual(o.lines.map((l: any) => [l.sku, l.qty]), [["cap", 1], ["pin", 2], ["deal-unknown", 1]]);
  assert.match(o.lines[2].name, /contents not set/);
  assert.equal((await handover("ILMDEAL", [{ sku: "deal-unknown", qty: 1 }])).body.error, "not_mapped");
  const board = await ok("GET", "/oc/merch", "desk");
  assert.deepEqual(board.bundles.find((b: any) => b.dealId === "deal-unknown"), { dealId: "deal-unknown", name: "Mystery", orders: 1, lines: [] });
  assert.ok(!board.items.some((i: any) => i.sku === "deal-unknown"));

  const set = (as: string, lines: unknown) => call("PUT", "/oc/merch/bundles/deal-unknown", as, { lines });
  assert.equal((await set("desk", [{ sku: "nothing", qty: 1 }])).body.error, "unknown_item");
  assert.equal((await set("desk", [{ sku: "pin", qty: 3 }])).status, 200);
  assert.deepEqual((await order("ILMDEAL")).lines.map((l: any) => [l.sku, l.qty]), [["cap", 1], ["pin", 5]]);
  await count("pin", 20);
  assert.equal((await handover("ILMDEAL", [{ sku: "pin", qty: 1 }])).status, 200);
  assert.equal((await set("desk", [{ sku: "cap", qty: 1 }])).body.error, "already_given");
});

test("committee handover: preview, one receiver, all or nothing, without people who left", async () => {
  await webOrder("ILMBOB", "bob@example.com", [{ id: "bag", qty: 2 }]);
  await webOrder("ILMGONE", "gone@example.com", [{ id: "bag", qty: 1 }]);
  const body = { id: uuid(), committee: "hue", receiver: "Committee lead" };
  const preview = await ok("POST", "/oc/merch/handover-committee", "desk", { ...body, preview: true });
  assert.deepEqual(preview.orders.map((o: any) => o.code).sort(), ["ILMBOB", "ILMWEB", "IMP-1"]);
  assert.equal((await order("ILMBOB")).lines[0].given, 0);
  await count("cap", 0);
  assert.equal((await call("POST", "/oc/merch/handover-committee", "desk", body)).body.error, "not_available");
  assert.equal((await order("ILMBOB")).lines[0].given, 0);
  await count("cap", 10);
  const [a, b] = await Promise.all([ok("POST", "/oc/merch/handover-committee", "desk", body), ok("POST", "/oc/merch/handover-committee", "desk", body)]);
  assert.deepEqual(a, b);
  assert.equal((await order("ILMBOB")).handovers[0].receiver, "Committee lead");
  assert.equal((await order("ILMGONE")).lines[0].given, 0);
  await refused(409, "nothing_open", "POST", "/oc/merch/handover-committee", "desk", { ...body, id: uuid() });
});

test("return, exchange, undo and the cash shift", async () => {
  /* Start from an empty drawer. */
  const open = (await ok("GET", "/oc/merch", "desk")).cash.expected;
  await ok("POST", "/oc/merch/close", "desk", { id: uuid(), counted: open });
  await count("cap", 20);
  await count("pin", 20);
  await count("bag", 20);
  const s = (await sell([{ sku: "cap", qty: 3 }])).body.sale;
  await refused(409, "price_differs", "POST", `/oc/merch/sales/${s.id}/exchange`, "desk", { from: "cap", to: "bag", reason: "x" });
  const swap = { id: uuid(), from: "cap", to: "pin", reason: "Changed mind" };
  const x = await ok("POST", `/oc/merch/sales/${s.id}/exchange`, "desk", swap);
  assert.deepEqual(await ok("POST", `/oc/merch/sales/${s.id}/exchange`, "desk", swap), x);
  assert.deepEqual(x.sale.lines.map((l: any) => [l.sku, l.qty]), [["cap", 2], ["pin", 1]]);
  const back = { id: uuid(), lines: [{ sku: "cap", qty: 1 }], reason: "Faulty" };
  await ok("POST", `/oc/merch/sales/${s.id}/return`, "desk", back);
  await ok("POST", `/oc/merch/sales/${s.id}/return`, "desk", back);
  assert.equal((await call("POST", `/oc/merch/sales/${s.id}/return`, "desk", { ...back, id: uuid(), lines: [{ sku: "cap", qty: 2 }] })).status, 400);
  await refused(409, "returned", "POST", `/oc/merch/sales/${s.id}/undo`, "desk", { reason: "x" });
  assert.equal((await ok("GET", "/oc/merch", "desk")).cash.expected, 100000);
  const t = (await sell([{ sku: "bag", qty: 1 }])).body.sale;
  const both = await Promise.all([1, 2].map(() => ok("POST", `/oc/merch/sales/${t.id}/undo`, "desk", { reason: "Mistake" })));
  assert.equal(both[0].sale.state, "undone");
  assert.equal((await item("bag")).stock, 20);
  assert.equal((await ok("GET", "/oc/merch", "desk")).cash.expected, 100000);
  const kept = (await sell([{ sku: "pin", qty: 1 }])).body.sale;

  await refused(400, "reason_needed", "POST", "/oc/merch/close", "desk", { id: uuid(), counted: 1 });
  assert.equal((await call("POST", "/oc/merch/close", "desk", { id: uuid(), counted: -1 })).status, 400);
  /* Two desks close at once: the money is counted into one shift only. */
  const closes = await Promise.all(["both", "desk"].map((as) => call("POST", "/oc/merch/close", as, { id: uuid(), counted: 140000, reason: "Short" })));
  assert.deepEqual(closes.map((c) => c.status), [200, 200]);
  assert.deepEqual(closes.map((c) => c.body.close.expected).sort((a, b) => a - b), [0, 150000]);
  const c = closes[0].body.close;
  await refused(403, "same_person", "POST", `/oc/merch/close/${c.id}/confirm`, "both", {});
  assert.equal((await ok("POST", `/oc/merch/close/${c.id}/confirm`, "finance", {})).close.confirmedBy, "Name finance");
  await refused(409, "shift_closed", "POST", `/oc/merch/sales/${kept.id}/undo`, "desk", { reason: "Late" });
  await ok("POST", `/oc/merch/sales/${kept.id}/return`, "desk", { lines: [{ sku: "pin", qty: 1 }], reason: "Late" });
  assert.equal((await ok("GET", "/oc/merch", "desk")).cash.expected, -50000);
});

test("my merch shows only my orders; settings, report and export", async () => {
  await ok("PUT", "/oc/merch/settings", "desk", { place: "Hall door", hours: "09:00 to 18:00" });
  assert.equal((await call("PUT", "/oc/merch/settings", "desk", { place: "", hours: "x" })).status, 400);
  const mine = await ok("GET", "/me/merch", "ann");
  assert.deepEqual(mine.orders.map((o: any) => o.code), ["ILMWEB"]);
  assert.deepEqual(await ok("GET", "/me/merch", "annNight"), mine);
  assert.deepEqual(mine.desk, { place: "Hall door", hours: "09:00 to 18:00" });
  assert.equal(mine.items.find((i: any) => i.name === "Test tee" && i.size === "S").soldOut, true);
  assert.ok(!/@|Buyer|Import One|secret/.test(JSON.stringify(mine)));
  const board = await ok("GET", "/oc/merch", "desk");
  const caps = board.report.find((r: any) => r.sku === "cap");
  assert.deepEqual([caps.day, caps.soldOnsite, caps.revenue, caps.given], ["2027-01-28", 1, 50000, 1]);
  assert.ok(board.notCollected >= 1);
  const rows = await merchExport(db);
  assert.ok(rows.every((r) => r.length === rows[0].length && r.every((v) => typeof v === "string")));
  assert.deepEqual([...new Set(rows.slice(1).map((r) => r[0]))].sort(), ["close", "handover", "order", "sale"]);
  assert.ok(!/@|Buyer|secret/.test(JSON.stringify(rows)));
});

test("order ahead: the desk keeps things for one person, sells them only to that person, and lets go in time", async () => {
  const keep = (as: string, lines: object[]) => call("PUT", "/me/merch/hold", as, { lines }), start = T;
  await count("cap", 0);
  const owed = (await item("cap")).owed;
  await count("cap", owed + 2);
  await refused(401, "signed_out", "PUT", "/me/merch/hold", "nobody", { lines: [{ sku: "cap", qty: 1 }] });
  await refused(403, "forbidden", "DELETE", `/oc/merch/holds/${ids.ann}`, "other");
  for (const lines of [[], [{ sku: "nothing", qty: 1 }], [{ sku: "cap", qty: 6 }]]) assert.equal((await keep("ann", lines)).status, 400);
  /* Two people want the last two at the same moment. */
  const two = await Promise.all([keep("ann", [{ sku: "cap", qty: 2 }]), keep("bob", [{ sku: "cap", qty: 2 }])]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  const [winner, loser] = two[0].status === 200 ? ["ann", "bob"] : ["bob", "ann"], cap = (m: { items: { sku: string; soldOut: boolean }[] }) => m.items.find((i) => i.sku === "cap")!.soldOut;
  const mine = await ok("GET", "/me/merch", winner);
  assert.deepEqual([mine.hold.total, mine.hold.until, cap(mine)], [100000, at("2027-01-28", "22:00"), false]);
  assert.deepEqual([(await ok("GET", "/me/merch", loser)).hold, cap(await ok("GET", "/me/merch", loser)), (await item("cap")).available], [null, true, 0]);
  assert.equal((await sell([{ sku: "cap", qty: 1 }])).body.error, "not_available");
  assert.deepEqual((await ok("GET", "/oc/merch", "desk")).holds.map((h: { person: string; lines: { qty: number }[] }) => [h.person, h.lines[0].qty]), [[ids[winner], 2]]);
  /* The person pays for one at the desk: the other one is free again. */
  assert.equal((await sell([{ sku: "cap", qty: 1 }], "cash", { buyerId: ids[winner] })).status, 200);
  assert.deepEqual([(await ok("GET", "/me/merch", winner)).hold, (await item("cap")).available], [null, 1]);
  /* Adding something later does not move the time; after it everything is free. */
  T = at("2027-01-28", "17:00"); assert.equal((await keep("bob", [{ sku: "cap", qty: 1 }])).status, 200);
  T = at("2027-01-28", "19:00"); assert.equal((await keep("bob", [{ sku: "cap", qty: 1 }])).body.hold.until, at("2027-01-28", "22:00"));
  T = at("2027-01-28", "22:01"); assert.equal((await item("cap")).available, 1);
  assert.equal((await keep("bob", [{ sku: "cap", qty: 1 }])).body.hold.until, at("2027-01-29", "22:00"));
  await ok("DELETE", `/oc/merch/holds/${ids.bob}`, "desk");
  assert.equal((await item("cap")).available, 1);
  await keep("bob", [{ sku: "cap", qty: 1 }]);
  assert.equal((await ok("DELETE", "/me/merch/hold", "bob")).hold, null);
  T = at("2027-01-31", "22:00"); assert.equal((await keep("bob", [{ sku: "cap", qty: 1 }])).body.error, "closed");
  T = start;
});

test("the demo seed loads", async () => {
  await db.tx((q) => seedMerch(q, T));
  const orders = (await ok("GET", "/oc/merch/orders", "desk")).orders.filter((o: any) => o.code.startsWith("DEMO-"));
  assert.equal(orders.length, 25);
  for (const state of ["unpaid", "open", "partial", "done"]) assert.ok((await ok("GET", `/oc/merch/orders?state=${state}`, "desk")).orders.length, state);
  assert.equal((await ok("GET", "/oc/merch", "desk")).closes.length, 1);
});
