#!/usr/bin/env node
/* Local helper: signs and POSTs a "paid" Pay2S notification for an order, so the IPN path can be tried without Pay2S.
   Usage: node scripts/pay2s-simulate-ipn.mjs <ORDER_CODE> <AMOUNT_VND> [--memo TEXT] [--url URL] [--allow-remote]
   Keys come from the environment (PAY2S_PARTNER_CODE, PAY2S_ACCESS_KEY, PAY2S_SECRET_KEY); nothing is printed about them.
   Refuses NODE_ENV=production, and any target that is not localhost unless --allow-remote is given. */
import { signPay2sIpn } from "../src/pay2s.js";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !["--memo", "--url"].includes(args[i - 1]));
const [code, amountRaw] = positional;

if (String(process.env.NODE_ENV || "").toLowerCase() === "production") {
  console.error("Refusing to run with NODE_ENV=production.");
  process.exit(1);
}
const url = new URL(opt("--url") || "http://127.0.0.1:8787/api/payments/webhook/pay2s");
const local = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname);
if (!local && !flag("--allow-remote")) {
  console.error("Refusing a non-localhost target. Pass --allow-remote if you really mean it.");
  process.exit(1);
}
const amount = Number(amountRaw);
if (!code || !Number.isSafeInteger(amount) || amount <= 0) {
  console.error("Usage: node scripts/pay2s-simulate-ipn.mjs <ORDER_CODE> <AMOUNT_VND> [--memo TEXT] [--url URL] [--allow-remote]");
  process.exit(1);
}
const { PAY2S_PARTNER_CODE: partnerCode, PAY2S_ACCESS_KEY: accessKey, PAY2S_SECRET_KEY: secret } = process.env;
if (!partnerCode || !accessKey || !secret) {
  console.error("Set PAY2S_PARTNER_CODE, PAY2S_ACCESS_KEY and PAY2S_SECRET_KEY in the environment.");
  process.exit(1);
}
const body = signPay2sIpn({
  accessKey, amount, extraData: "", message: "Success", orderId: code, orderInfo: opt("--memo") || code, orderType: "pay2s", partnerCode,
  payType: "qr", requestId: `SIM${code}`, responseTime: String(Date.now()), resultCode: 0, transId: `SIM${Date.now()}`
}, secret);
const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), redirect: "error" });
console.log(res.status, await res.text());
