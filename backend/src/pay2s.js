import crypto from "node:crypto";
import { safeEqualHex } from "./payments.js";

/* Pay2S "Collection Link" (V1) + signed IPN, for Vietnamese delegates.
   - create:  POST {api}/v1/gateway/api/create, body signed with HMAC-SHA256(secretKey), lowercase hex.
   - IPN:     Pay2S POSTs JSON to PAY2S_IPN_URL, signed in `m2signature` with the same secret.
   The response of "create" is NOT signed, so every field we rely on is checked against our own order. The IPN is the only thing
   that can mark an order paid; the browser redirect is never trusted. Secrets are never logged or returned. */

export const PAY2S_DEFAULT_API = "https://payment.pay2s.vn";
const FETCH_TIMEOUT_MS = 10000;
const HEX64 = /^[0-9a-f]{64}$/;
const SAFE_ID = /^[A-Za-z0-9._:-]+$/;

export function hmacHex(secret, text) {
  return crypto.createHmac("sha256", String(secret)).update(String(text), "utf8").digest("hex");
}

/* Configuration state: "off" (nothing set), "on" (complete) or "partial" (some keys set: refuse to start in production). */
export function pay2sState(env = {}) {
  const need = [
    env.PAY2S_PARTNER_CODE,
    env.PAY2S_ACCESS_KEY,
    env.PAY2S_SECRET_KEY,
    env.PAY2S_BANK_ID,
    env.PAY2S_ACCOUNT_NO || env.BANK_ACCOUNT_NO,
    env.PAY2S_IPN_URL
  ];
  const set = need.filter((v) => String(v || "").trim()).length;
  if (set === 0) return "off";
  return set === need.length ? "on" : "partial";
}

/* The API host must be a pay2s.vn host over https (the key is sent there). Tests may point at a local stub only outside production. */
export function pay2sApiBase(env = {}) {
  const raw = String(env.PAY2S_API_URL || PAY2S_DEFAULT_API).trim();
  let u;
  try { u = new URL(raw); } catch { throw new Error("PAY2S_API_URL is not a valid URL."); }
  const prod = String(env.NODE_ENV || "").toLowerCase() === "production";
  const local = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  const ok = (u.protocol === "https:" && (u.hostname === "pay2s.vn" || u.hostname.endsWith(".pay2s.vn"))) || (!prod && local);
  if (!ok) throw new Error("PAY2S_API_URL must be an https pay2s.vn host.");
  return u.origin;
}

export function pay2sConfig(env = {}) {
  if (pay2sState(env) !== "on") return null;
  const cfg = {
    partnerCode: String(env.PAY2S_PARTNER_CODE).trim(),
    accessKey: String(env.PAY2S_ACCESS_KEY).trim(),
    secretKey: String(env.PAY2S_SECRET_KEY).trim(),
    bankId: String(env.PAY2S_BANK_ID).trim().toUpperCase(),
    accountNo: String(env.PAY2S_ACCOUNT_NO || env.BANK_ACCOUNT_NO).trim(),
    ipnUrl: String(env.PAY2S_IPN_URL).trim(),
    redirectUrl: String(env.PAY2S_REDIRECT_URL || `${String(env.SITE_URL || "").replace(/\/+$/, "")}/#/register`).trim(),
    apiBase: pay2sApiBase(env)
  };
  if (!/^[A-Z0-9]{2,20}$/.test(cfg.bankId)) throw new Error("PAY2S_BANK_ID is not valid.");
  if (!/^[0-9A-Za-z]{4,40}$/.test(cfg.accountNo)) throw new Error("PAY2S account number is not valid.");
  let ipn;
  try { ipn = new URL(cfg.ipnUrl); } catch { throw new Error("PAY2S_IPN_URL is not a valid URL."); }
  const prod = String(env.NODE_ENV || "").toLowerCase() === "production";
  if (ipn.protocol !== "https:" && (prod || !["127.0.0.1", "localhost"].includes(ipn.hostname))) {
    throw new Error("PAY2S_IPN_URL must be https.");
  }
  if (cfg.ipnUrl.length > 500 || cfg.redirectUrl.length > 500) throw new Error("PAY2S urls are too long.");
  return cfg;
}

/* ---------- create a collection (QR) ---------- */

export function createSignatureString(f) {
  return `accessKey=${f.accessKey}&amount=${f.amount}&bankAccounts=Array&ipnUrl=${f.ipnUrl}&orderId=${f.orderId}`
    + `&orderInfo=${f.orderInfo}&partnerCode=${f.partnerCode}&redirectUrl=${f.redirectUrl}&requestId=${f.requestId}&requestType=${f.requestType}`;
}

export function newRequestId(code) {
  const safeCode = String(code || "").replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 33);
  return `R${safeCode}${crypto.randomBytes(8).toString("hex")}`;
}

export function orderInfoFor(code) {
  const s = `ILEAD2027${code}`.replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
  return s.length >= 10 ? s : s.padEnd(10, "0");
}

/* Pay2S's free-text message, made safe to show and log: no key or signature looking text, no secret values, max 200 chars. */
export function sanitizePay2sMessage(raw, cfg = {}) {
  let s = typeof raw === "string" ? raw : "";
  s = s.replace(/[\u0000-\u001f\u007f]+/g, " ");
  for (const secret of [cfg.secretKey, cfg.accessKey]) {
    if (secret && String(secret).length >= 4) s = s.split(String(secret)).join("[redacted]");
  }
  s = s.replace(/(access|secret)[_-]?key\S*|signature\S*|m2signature\S*/gi, "[redacted]");
  s = s.replace(/[A-Za-z0-9+/_=-]{24,}/g, "[redacted]");
  return s.replace(/\s+/g, " ").trim().slice(0, 200);
}

/* A rejected create-collection reply. The message keeps the pay2s_rejected_<code> prefix and carries Pay2S's own resultCode and
   (sanitised) message. Logs once per rejection: the code, the message and the top-level key NAMES only, never values or the body. */
function pay2sRejected(json, status, cfg) {
  const obj = json && typeof json === "object" && !Array.isArray(json) ? json : null;
  const code = Number(obj?.resultCode) || status;
  const message = sanitizePay2sMessage(obj?.message, cfg);
  const keys = obj
    ? Object.keys(obj).slice(0, 30).map((k) => String(k).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40))
    : [json === null ? "null" : Array.isArray(json) ? "array" : typeof json];
  console.error("[pay2s_rejected]", JSON.stringify({ code, message, keys }));
  const err = new Error(`pay2s_rejected_${code}${message ? `: ${message}` : ""}`);
  err.pay2sCode = code;
  err.pay2sMessage = message;
  return err;
}

/* Returns the memo Pay2S generated (the real transfer content). Throws on anything unexpected; the caller releases the order. */
export async function createPay2sCollection(order, env, fetchImpl = fetch) {
  const cfg = pay2sConfig(env);
  if (!cfg) throw new Error("pay2s_unconfigured");
  const amount = Number(order.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("pay2s_bad_amount");
  if (!SAFE_ID.test(order.code) || order.code.length > 80) throw new Error("pay2s_bad_order_id");
  const fields = {
    accessKey: cfg.accessKey,
    amount,
    ipnUrl: cfg.ipnUrl,
    orderId: order.code,
    orderInfo: orderInfoFor(order.code),
    partnerCode: cfg.partnerCode,
    redirectUrl: cfg.redirectUrl,
    requestId: newRequestId(order.code),
    requestType: "pay2s"
  };
  const body = {
    accessKey: fields.accessKey,
    partnerCode: fields.partnerCode,
    partnerName: "ILEAD 2027",
    requestId: fields.requestId,
    amount: fields.amount,
    orderId: fields.orderId,
    orderInfo: fields.orderInfo,
    orderType: "pay2s",
    requestType: fields.requestType,
    bankAccounts: [{ account_number: cfg.accountNo, bank_id: cfg.bankId }],
    redirectUrl: fields.redirectUrl,
    ipnUrl: fields.ipnUrl,
    lang: "vi",
    signature: hmacHex(cfg.secretKey, createSignatureString(fields))
  };
  const res = await fetchImpl(`${cfg.apiBase}/v1/gateway/api/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  let json;
  try { json = await res.json(); } catch { throw new Error("pay2s_bad_response"); }
  const resultCode = json?.resultCode;
  if (!res.ok || !json || typeof json !== "object" || Array.isArray(json) || (resultCode !== 0 && resultCode !== "0")) {
    throw pay2sRejected(json, res.status, cfg);
  }
  /* The reply is unsigned: it must echo exactly what we asked for, and name our own account. */
  if (String(json.orderId ?? "") !== order.code) throw new Error("pay2s_order_mismatch");
  if (typeof json.amount === "boolean" || json.amount === "" || !Number.isSafeInteger(Number(json.amount)) || Number(json.amount) !== amount) {
    throw new Error("pay2s_amount_mismatch");
  }
  if (String(json.partnerCode ?? "") !== cfg.partnerCode) throw new Error("pay2s_partner_mismatch");
  const memo = String(json.orderInfo || "").trim();
  if (!/^[A-Za-z0-9]{6,40}$/.test(memo)) throw new Error("pay2s_bad_memo");
  const list = Array.isArray(json.qrList) ? json.qrList : [];
  const mine = list.find((q) => String(q?.account_number) === cfg.accountNo);
  if (!mine) throw new Error("pay2s_account_mismatch");
  /* qrData is Pay2S's own EMVCo QR text for this order; the mail draws it locally. Absent or odd values just mean "no QR image". */
  const rawQr = typeof mine.qrData === "string" ? mine.qrData : typeof mine.qrCode === "string" ? mine.qrCode : null;
  /* Accept bounded EMV payload text only. Never fetch qrUrl or an https qrCode. */
  const qrData = rawQr && Buffer.byteLength(rawQr, "utf8") <= 1000 && /^[\x20-\x7e]{20,1000}$/.test(rawQr) && !/^https?:\/\//i.test(rawQr) ? rawQr : null;
  return { memo, accountNo: cfg.accountNo, bankId: cfg.bankId, requestId: fields.requestId, qrData };
}

/* ---------- IPN (server-to-server) ---------- */

export function ipnSignatureString(b, accessKey = b.accessKey) {
  return `accessKey=${accessKey}&amount=${b.amount}&extraData=${b.extraData ?? ""}&message=${b.message}&orderId=${b.orderId}`
    + `&orderInfo=${b.orderInfo}&orderType=${b.orderType}&partnerCode=${b.partnerCode}&payType=${b.payType}&requestId=${b.requestId}`
    + `&responseTime=${b.responseTime}&resultCode=${b.resultCode}&transId=${b.transId}`;
}

const REQUIRED_IPN_FIELDS = [
  "amount", "message", "orderId", "orderInfo", "orderType",
  "partnerCode", "payType", "requestId", "responseTime", "resultCode", "transId", "m2signature"
];

function isScalar(v) {
  return typeof v === "string" || (typeof v === "number" && Number.isFinite(v));
}

/* True only for a well-formed, correctly signed notification for OUR partner/access key. Fields are used as received. */
export function verifyPay2sIpn(body, env = {}) {
  const cfg = pay2sConfig(env);
  if (!cfg) return { ok: false, reason: "unconfigured" };
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, reason: "bad_request" };
  for (const k of REQUIRED_IPN_FIELDS) {
    if (!isScalar(body[k])) return { ok: false, reason: "bad_request" };
  }
  if (body.extraData !== undefined && body.extraData !== null && !isScalar(body.extraData)) {
    return { ok: false, reason: "bad_request" };
  }
  /* Pay2S's docs sign with the accessKey configured on our side; some IPN bodies omit it. If present it must match ours. */
  if (body.accessKey !== undefined && body.accessKey !== null && String(body.accessKey) !== cfg.accessKey) {
    return { ok: false, reason: "bad_signature" };
  }
  const sig = body.m2signature;
  if (typeof sig !== "string" || !HEX64.test(sig)) return { ok: false, reason: "bad_signature" };
  const want = hmacHex(cfg.secretKey, ipnSignatureString(body, cfg.accessKey));
  if (!safeEqualHex(sig, want)) return { ok: false, reason: "bad_signature" };
  if (String(body.partnerCode) !== cfg.partnerCode) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}

/* The shape applyPayment expects, or { cancelled: true } for a cancel notice, or null when it is not a usable payment. */
export function parsePay2sIpn(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.resultCode === "" || !isScalar(body.resultCode)) return null;
  const code = Number(body.resultCode);
  if (!Number.isInteger(code)) return null;
  if (code === 2) return { cancelled: true };
  if (code !== 0) return null;
  if (body.amount === "" || !isScalar(body.amount)) return null;
  const amount = Number(body.amount);
  const txnId = String(body.transId).trim();
  const orderId = String(body.orderId).trim();
  if (!Number.isSafeInteger(amount) || amount <= 0 || !txnId || txnId.length > 100 || !SAFE_ID.test(orderId)) return null;
  return { txnId, amount, content: String(body.orderInfo).slice(0, 200), providerRef: orderId, currency: "vnd" };
}

/* Signs a notification the way Pay2S does. Used only by tests and the local simulate script. */
export function signPay2sIpn(fields, secretKey) {
  return { ...fields, m2signature: hmacHex(secretKey, ipnSignatureString(fields)) };
}
