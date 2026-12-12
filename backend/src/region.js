import crypto from "node:crypto";

/* Audience split. A Cloudflare Pages Function in front of the API sets three headers (after stripping client copies):
     X-Region: vn | intl, X-Region-Ts: unix seconds, X-Region-Sig: lowercase hex HMAC-SHA256(REGION_SECRET, "<region>.<ts>").
   Production only ever honours a valid signature. Development and test also accept a plain X-Region, then DEV_REGION. */
export const REGIONS = ["vn", "intl"];
export const REGION_SKEW_SECONDS = 120;
export const REGION_SECRET_MIN = 32;

export function signRegion(region, ts, secret) {
  return crypto.createHmac("sha256", secret).update(`${region}.${ts}`).digest("hex");
}

const one = (v) => (typeof v === "string" ? v.trim() : "");

function verifiedRegion(headers, secret, nowMs) {
  if (!secret || String(secret).length < REGION_SECRET_MIN) return null;
  const region = one(headers["x-region"]);
  const ts = one(headers["x-region-ts"]);
  const sig = one(headers["x-region-sig"]);
  if (!REGIONS.includes(region) || !/^\d{1,12}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (Math.abs(nowMs / 1000 - Number(ts)) > REGION_SKEW_SECONDS) return null;
  const a = Buffer.from(sig, "hex"), b = Buffer.from(signRegion(region, ts, secret), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? region : null;
}

/* 'vn' | 'intl' | null. env: process-like object; nowMs: clock in ms. */
export function resolveRegion(req, env = process.env, nowMs = Date.now()) {
  const h = req.headers || {};
  const signed = verifiedRegion(h, env.REGION_SECRET, nowMs);
  if (signed) return signed;
  if (env.NODE_ENV === "development" || env.NODE_ENV === "test") {
    const plain = one(h["x-region"]);
    if (REGIONS.includes(plain)) return plain;
    const dev = String(env.DEV_REGION || "").trim().toLowerCase();
    if (REGIONS.includes(dev)) return dev;
  }
  return null;
}

export function validateRegionConfig(env) {
  const s = String(env.REGION_SECRET || "");
  if (s.length < REGION_SECRET_MIN) {
    throw new Error(`REGION_SECRET is required in production (at least ${REGION_SECRET_MIN} characters); it must equal the secret of the Cloudflare Pages Function.`);
  }
}
