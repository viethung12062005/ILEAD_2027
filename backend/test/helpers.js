import "./private-env.js"; // the FAKE fixture pricing config, before the catalog loads (npm test also preloads it with --import)
import crypto from "node:crypto";
import pg from "pg";
import { createDb } from "../src/db.js";
import { SITE } from "../src/catalog.js";

/* Most tests are not about which packages are open: default every package to open in the test process. Tests about the open list
   (no_payment.test.js) set SITE.openPackages themselves. */
SITE.openPackages = [...new Set(SITE.packages.map((p) => p.base))];

/* Same idea for the IDG Early Bird: the fixture config enables it (3 slots), but only the tests about it want the first three IDG orders
   to be cheaper, so every test process starts with it OFF (also the "no early-bird key" case). A test that is about it switches it on
   with SITE.idg.earlyBird = EARLY_BIRD_FIXTURE. */
export const EARLY_BIRD_FIXTURE = SITE.idg.earlyBird;
SITE.idg.earlyBird = null;

/* Stand-in for the later OC approval step (not built yet): after a form passes review the OC e-mails a QR for the exact order and
   the order is tied to a gateway. Tests of the payment webhook call this to make an order payable. */
export async function armPayment(db, code, { provider = "pay2s", memo, method = "vietqr" } = {}) {
  const r = await db.query("SELECT transfer_content FROM orders WHERE code=$1", [code]);
  await db.query(
    "UPDATE orders SET payment_method=$2, provider=$3, provider_ref=$4, transfer_content=$5, match_keys=CASE WHEN $6 THEN NULL ELSE match_keys END WHERE code=$1",
    [code, method, provider, provider === "pay2s" ? code : null, memo || r.rows[0].transfer_content, provider === "pay2s"]
  );
}

/* Tests run against a real Postgres (npm run db:up). Every app gets its own schema, so each test file / app starts clean and
   nothing leaks between them. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@localhost:5433/ilead_test";

const opened = [];

/* A database handle without connecting yet (the pool is lazy). */
export function makeDbForTest() {
  const schema = `t_${crypto.randomBytes(8).toString("hex")}`;
  const db = createDb({ connectionString: TEST_DATABASE_URL, schema, max: 20 });
  opened.push(db);
  return db;
}

/* Migrated and seeded, ready to hand to createApp({ db }). */
export async function openDbForTest() {
  const db = makeDbForTest();
  await db.init();
  return db;
}

/* Closes every pool opened above and drops its schema. */
export async function closeTestDbs() {
  const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  try {
    for (const db of opened.splice(0)) {
      await db.close().catch(() => {});
      await c.query(`DROP SCHEMA IF EXISTS ${db.schema} CASCADE`);
    }
  } finally {
    await c.end();
  }
}

/* ---------- audience header shim ----------
   The API needs a verified audience (X-Region) on price-related routes. Most tests are not about that, so every test process that
   imports this file sends X-Region: vn by default, and intl for a request that carries the IDG package. A request that sets
   x-region itself (or any header named in `noRegion`) is left alone. region.test.js uses `rawFetch` to send exactly what it wants. */
export const rawFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) => {
  const headers = new Headers(init.headers || {});
  if (!headers.has("x-region") && /\/api\//.test(String(url)) && !headers.has("x-no-region")) {
    headers.set("x-region", typeof init.body === "string" && /"package"\s*:\s*"idg"/.test(init.body) ? "intl" : "vn");
  }
  headers.delete("x-no-region");
  return rawFetch(url, { ...init, headers });
};

/* Headers a Cloudflare Pages Function would send: X-Region, X-Region-Ts (unix seconds) and the HMAC signature. */
export function signedRegionHeaders(region, secret, atMs = Date.now()) {
  const ts = String(Math.floor(atMs / 1000));
  return { "X-Region": region, "X-Region-Ts": ts, "X-Region-Sig": crypto.createHmac("sha256", secret).update(`${region}.${ts}`).digest("hex") };
}

/* Discount codes no longer apply to a registration. Voucher machinery that still exists for orders placed before the removal (slot release on
   cancel and expiry, the admin vouchers API) is tested by giving an existing order a voucher and its quota slot directly in the database. */
export async function attachLegacyVoucher(db, orderCode, voucherCode) {
  await db.query("UPDATE orders SET voucher_code=$2 WHERE code=$1", [orderCode, voucherCode]);
  await db.query("UPDATE vouchers SET used = used + 1 WHERE code=$1", [voucherCode]);
}
