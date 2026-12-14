/* Real payment gateway adapters: payOS (VietQR), SePay (VietQR), Stripe (Link + Credit Card).
   Zero external dependencies: uses Node built-in crypto and fetch. */
import crypto from "node:crypto";
import { SITE } from "./catalog.js";

const FETCH_TIMEOUT_MS = 10000;

/* Constant-time comparison via SHA-256 digest so length never leaks via timing. */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function safeEqualHex(gotHex, wantHex) {
  if (typeof gotHex !== "string" || typeof wantHex !== "string") return false;
  if (gotHex.length !== wantHex.length || gotHex.length === 0 || gotHex.length % 2 !== 0) return false;
  if (!/^[0-9a-f]+$/i.test(gotHex) || !/^[0-9a-f]+$/i.test(wantHex)) return false;
  const a = Buffer.from(gotHex, "hex");
  const b = Buffer.from(wantHex, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function safeHttpsUrl(raw, allowLocalhost = false) {
  try {
    const u = new URL(String(raw || ""));
    if (u.protocol === "https:") return u.href;
    if (allowLocalhost && u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return u.href;
  } catch {}
  return null;
}

/* ==================== payOS (Domestic VietQR) ==================== */

function sortDeep(val, depth = 0) {
  if (depth > 10) throw new Error("Payload nested too deeply.");
  if (Array.isArray(val)) return val.map((x) => sortDeep(x, depth + 1));
  if (val && typeof val === "object") {
    const out = Object.create(null);
    for (const k of Object.keys(val).sort()) out[k] = sortDeep(val[k], depth + 1);
    return out;
  }
  return val;
}

/* Official payOS HMAC-SHA256 canonical query string over sorted top-level keys. */
export function payosCanonical(obj) {
  return Object.keys(obj)
    .filter((k) => k !== "signature")
    .sort()
    .map((k) => {
      let v = obj[k];
      if (v === null || v === undefined || v === "null" || v === "undefined") v = "";
      else if (Array.isArray(v)) v = JSON.stringify(v.map(sortDeep));
      else if (typeof v === "object") v = JSON.stringify(sortDeep(v));
      return `${k}=${v}`;
    })
    .join("&");
}

export function signPayos(obj, checksumKey) {
  return crypto.createHmac("sha256", checksumKey).update(payosCanonical(obj), "utf8").digest("hex");
}

export function verifyPayosWebhook(body, checksumKey) {
  if (!checksumKey || !body || typeof body !== "object" || !body.data || typeof body.data !== "object") return false;
  if (typeof body.signature !== "string") return false;
  const want = signPayos(body.data, checksumKey);
  return safeEqualHex(body.signature, want);
}

export function parsePayosWebhook(body) {
  const d = body.data || {};
  // payOS dashboard sends a test ping with orderCode 123 when registering the webhook URL.
  if (Number(d.orderCode) === 123 || d.description === "VQRIO123") return { ping: true };
  // Check both outer envelope AND signed inner data.code when present.
  const outerOk = String(body.code) === "00" && body.success !== false;
  const innerOk = d.code === undefined || String(d.code) === "00";
  if (!outerOk || !innerOk) return { ignored: true };
  const amount = Number(d.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { invalid: true };
  const currency = d.currency ? String(d.currency).toLowerCase() : "vnd";
  return {
    txnId: String(d.reference || d.paymentLinkId || d.orderCode || ""),
    amount,
    content: String(d.description || ""),
    providerRef: d.orderCode ? String(d.orderCode) : null,
    currency
  };
}

export async function createPayosCheckout(order, env, fetchImpl = fetch) {
  const clientId = env.PAYOS_CLIENT_ID;
  const apiKey = env.PAYOS_API_KEY;
  const checksumKey = env.PAYOS_CHECKSUM_KEY;
  const base = (env.PAYOS_API_BASE || "https://api-merchant.payos.vn").replace(/\/+$/, "");
  const siteUrl = (env.SITE_URL || "http://localhost:5170").replace(/\/+$/, "");
  const orderCode = Number(order.provider_ref);
  const returnUrl = `${siteUrl}/#orders?paid=${encodeURIComponent(order.code)}`;
  const cancelUrl = `${siteUrl}/#orders?cancelled=${encodeURIComponent(order.code)}`;
  const description = order.code; // 11 chars, safe under payOS 25-char VietQR limit
  const sigPayload = { amount: order.amount, cancelUrl, description, orderCode, returnUrl };
  const signature = signPayos(sigPayload, checksumKey);

  const res = await fetchImpl(`${base}/v2/payment-requests`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      "x-client-id": clientId,
      "x-api-key": apiKey
    },
    body: JSON.stringify({
      orderCode,
      amount: order.amount,
      description,
      buyerName: order.name,
      buyerEmail: order.email,
      returnUrl,
      cancelUrl,
      expiredAt: Math.floor(order.expires_at / 1000),
      signature
    })
  });
  const json = await res.json();
  if (!res.ok || String(json.code) !== "00" || !json.data) {
    throw new Error(`payOS error: ${json.desc || res.status}`);
  }
  if (json.signature && !safeEqualHex(json.signature, signPayos(json.data, checksumKey))) {
    throw new Error("payOS response signature invalid.");
  }
  const d = json.data;
  const b = bankDetails(env);
  const bankId = String(d.bin || b.bankCode);
  const accountNo = String(d.accountNumber || b.accountNo);
  const accountName = String(d.accountName || b.accountName);
  const transferContent = String(d.description || order.code);
  const checkoutUrl = d.checkoutUrl ? safeHttpsUrl(d.checkoutUrl, env.NODE_ENV !== "production") : null;
  const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-${b.template}.png` +
    `?amount=${order.amount}&addInfo=${encodeURIComponent(transferContent)}&accountName=${encodeURIComponent(accountName)}`;
  return {
    provider: "payos",
    method: "vietqr",
    currency: "vnd",
    chargeAmount: order.amount,
    amountLocked: true,
    bank: bankId,
    bin: bankId,
    accountNo,
    accountName,
    amount: order.amount,
    transferContent,
    qrUrl,
    qrCode: d.qrCode || buildDynamicVietQr({ bin: bankId, accountNo, amount: order.amount, addInfo: transferContent }),
    checkoutUrl,
    expiresAt: order.expires_at
  };
}

/* ==================== SePay (Domestic VietQR) ==================== */

export function verifySepayWebhook(authHeader, apiKey) {
  if (!apiKey || typeof authHeader !== "string") return false;
  const m = authHeader.match(/^\s*Apikey\s+(.+?)\s*$/i);
  if (!m) return false;
  return safeEqual(m[1], apiKey);
}

export function parseSepayWebhook(body, expectedAccountNo) {
  if (!body || typeof body !== "object") return { invalid: true };
  const want = String(expectedAccountNo || "").replace(/\s+/g, "");
  if (!want) return { invalid: true }; // fail closed if destination account is unconfigured
  // Only incoming transfers can settle an order.
  if (String(body.transferType || "").toLowerCase() !== "in") return { ignored: true };
  const got = String(body.accountNumber || "").replace(/\s+/g, "");
  if (!got || got !== want) return { ignored: true, reason: "wrong_account" };
  const amount = Number(body.transferAmount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { invalid: true };
  return {
    txnId: String(body.id || body.referenceCode || ""),
    amount,
    content: String(body.content || body.description || ""),
    currency: "vnd"
  };
}

/* ==================== Stripe (International Link + Credit Card) ==================== */

export function signStripe(rawBody, timestampSec, webhookSecret) {
  const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const prefix = Buffer.from(`${timestampSec}.`, "utf8");
  return crypto.createHmac("sha256", webhookSecret).update(Buffer.concat([prefix, rawBuf])).digest("hex");
}

export function verifyStripeWebhook(rawBody, sigHeader, webhookSecret, nowMs = Date.now(), toleranceSec = 300) {
  if (!webhookSecret || typeof sigHeader !== "string" || sigHeader.length > 2048) return false;
  const parts = sigHeader.split(",").map((s) => s.trim());
  let t = null;
  let tCount = 0;
  const v1s = [];
  for (const p of parts) {
    const idx = p.indexOf("=");
    if (idx < 0) continue;
    const k = p.slice(0, idx), v = p.slice(idx + 1);
    if (k === "t") {
      tCount++;
      if (tCount > 1 || !/^\d{1,12}$/.test(v)) return false;
      t = Number(v);
    } else if (k === "v1" && v1s.length < 8) {
      if (v.length === 64 && /^[0-9a-f]+$/i.test(v)) v1s.push(v);
    }
  }
  if (tCount !== 1 || !Number.isSafeInteger(t) || !v1s.length) return false;
  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const want = signStripe(rawBody, t, webhookSecret);
  return v1s.some((sig) => safeEqualHex(sig, want));
}

export function parseStripeWebhook(event, { requireLivemode = false } = {}) {
  if (!event || typeof event !== "object") return { invalid: true };
  if (requireLivemode && event.livemode !== true) return { ignored: true, reason: "test_mode_event" };
  const type = event.type;
  if (type !== "checkout.session.completed" && type !== "checkout.session.async_payment_succeeded") {
    return { ignored: true };
  }
  const obj = event.data?.object;
  if (!obj || obj.payment_status !== "paid") return { ignored: true };
  const amount = Number(obj.amount_total);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { invalid: true };
  return {
    txnId: String(obj.payment_intent || obj.id || ""),
    amount,
    currency: String(obj.currency || "").toLowerCase(),
    content: String(obj.client_reference_id || obj.metadata?.order_code || ""),
    providerRef: obj.id ? String(obj.id) : null
  };
}

export function parseUsdVndRate(raw) {
  const r = raw === undefined || raw === null || raw === "" ? 25000 : Number(raw);
  if (!Number.isFinite(r) || r < 10000 || r > 100000) {
    throw new Error("USD_VND_RATE must be a finite number between 10000 and 100000.");
  }
  return r;
}

export function vndToUsdCents(vndAmount, rate = 25000) {
  const r = parseUsdVndRate(rate);
  return Math.max(50, Math.ceil((vndAmount / r) * 100)); // Stripe minimum is $0.50
}

export async function createStripeCheckout(order, env, nowMs = Date.now(), fetchImpl = fetch) {
  const secretKey = env.STRIPE_SECRET_KEY;
  const base = (env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/+$/, "");
  const siteUrl = (env.SITE_URL || "http://localhost:5170").replace(/\/+$/, "");
  const currency = order.provider_currency || "usd";
  const unitAmount = order.provider_amount;
  // Stripe requires expires_at >= 30 min from now; DB order TTL is 35 min so webhook arrives before DB expiry.
  const stripeExpirySec = Math.floor(nowMs / 1000) + 1860;

  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("payment_method_types[0]", "card");
  params.set("payment_method_types[1]", "link");
  params.set("client_reference_id", order.code);
  params.set("customer_email", order.email);
  params.set("metadata[order_code]", order.code);
  params.set("expires_at", String(stripeExpirySec));
  params.set("success_url", `${siteUrl}/#orders?paid=${encodeURIComponent(order.code)}`);
  params.set("cancel_url", `${siteUrl}/#orders?cancelled=${encodeURIComponent(order.code)}`);
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", currency);
  params.set("line_items[0][price_data][unit_amount]", String(unitAmount));
  params.set("line_items[0][price_data][product_data][name]", `ILEAD 2027 — Registration ${order.code}`);

  const res = await fetchImpl(`${base}/v1/checkout/sessions`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "Authorization": `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": `ilead-order-${order.code}`
    },
    body: params.toString()
  });
  const json = await res.json();
  if (!res.ok || !json.url || !json.id) {
    throw new Error(`Stripe error: ${json.error?.message || res.status}`);
  }
  const checkoutUrl = safeHttpsUrl(json.url, env.NODE_ENV !== "production");
  if (!checkoutUrl) throw new Error("Stripe returned an unsafe checkout URL.");
  return {
    provider: "stripe",
    method: "card",
    currency,
    chargeAmount: unitAmount,
    amount: order.amount,
    transferContent: order.code,
    checkoutUrl,
    sessionId: json.id,
    expiresAt: order.expires_at
  };
}

/* ==================== EMVCo / NAPAS 247 Dynamic VietQR (010212 — amount locked) ==================== */

const BANK_BINS = {
  TCB: "970407", VCB: "970436", MB: "970422", BIDV: "970418",
  VTB: "970415", ACB: "970416", VPB: "970432", TPB: "970423",
  OCB: "970448", MSB: "970426", STB: "970403", VIB: "970441"
};

function tlv(id, val) {
  const s = String(val);
  return `${id}${String(s.length).padStart(2, "0")}${s}`;
}

export function crc16Ccitt(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* Builds a Dynamic VietQR payload (Point of Initiation Method 01=12) so banking apps
   pre-fill and lock the exact VND amount (Tag 54) and transfer reference (Tag 62/08). */
export function buildDynamicVietQr({ bankCode, bin, accountNo, amount, addInfo }) {
  const bankBin = String(bin || BANK_BINS[String(bankCode || "").toUpperCase()] || bankCode || "").trim();
  const acc = String(accountNo || "").replace(/\s+/g, "");
  const amt = String(amount);
  const memo = String(addInfo || "").slice(0, Number(SITE.transfer?.qrMaxLength) || 25);
  const bene = tlv("00", bankBin) + tlv("01", acc);
  const merchant = tlv("00", "A000000727") + tlv("01", bene) + tlv("02", "QRIBFTTA");
  const extra = tlv("08", memo);
  const body = tlv("00", "01") + tlv("01", "12") + tlv("38", merchant) + tlv("53", "704") + tlv("54", amt) + tlv("58", "VN") + tlv("62", extra) + "6304";
  return body + crc16Ccitt(body);
}

/* ==================== Static VietQR fallback (SePay / local mock) ==================== */

/* Domestic conference account. Code, template: public (config). Number and name: secrets, read from BANK_ACCOUNT_NO and
   BANK_ACCOUNT_NAME; only development and test fall back to an obviously fake account. */
export function bankDetails(env = {}) {
  const b = SITE.bank || {};
  const dev = env.NODE_ENV === "development" || env.NODE_ENV === "test";
  return {
    bankCode: String(env.BANK_CODE || b.bankCode || "TCB").trim(),
    template: b.template || "qr_only",
    accountNo: String(env.BANK_ACCOUNT_NO || (dev ? "0000000000" : "")).trim(),
    accountName: String(env.BANK_ACCOUNT_NAME || (dev ? "TEST ACCOUNT" : "")).trim()
  };
}

export function staticVietQrPayment(order, provider = "mock", env = {}) {
  const b = bankDetails(env);
  const accountNo = String((provider === "sepay" && env.SEPAY_ACCOUNT_NO) || b.accountNo).trim();
  const bin = BANK_BINS[String(b.bankCode || "").toUpperCase()] || b.bankCode;
  /* Policy format content (name, LC, function); the order code when the package has no format. */
  const content = order.transfer_content || order.code;
  const memo = content.slice(0, Number(SITE.transfer?.qrMaxLength) || 25);
  const qrCode = buildDynamicVietQr({ bankCode: b.bankCode, bin, accountNo, amount: order.amount, addInfo: content });
  const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bin)}-${encodeURIComponent(accountNo)}-${b.template}.png` +
    `?amount=${order.amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(b.accountName)}`;
  return {
    provider,
    method: "vietqr",
    currency: "vnd",
    chargeAmount: order.amount,
    amountLocked: true,
    bank: b.bankCode,
    bin,
    accountNo,
    accountName: b.accountName,
    amount: order.amount,
    transferContent: content,
    orderCode: order.code,
    qrCode,
    qrUrl,
    checkoutUrl: null,
    expiresAt: order.expires_at
  };
}
