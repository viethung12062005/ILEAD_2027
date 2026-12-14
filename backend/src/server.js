import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDb } from "./db.js";
import { createMailer, mailTransportConfig } from "./mail.js";
import { pay2sState, pay2sConfig, verifyPay2sIpn, parsePay2sIpn } from "./pay2s.js";
import { createAdminAuth } from "./admin_auth.js";
import { createService, HttpError, isProdEnv, normEmail } from "./service.js";
import { SITE, PRIVATE_CONFIG_PRESENT } from "./catalog.js";
import { resolveRegion, validateRegionConfig } from "./region.js";
import { createStorage } from "./storage.js";
import { createUploads, MAX_UPLOAD_BYTES } from "./uploads.js";
import { createAnalytics } from "./analytics.js";
import { createMailTemplates, renderMail, formatVnd } from "./mail_template.js";
import { createSheetsClient, metadataTokenProvider } from "./sheets.js";
import { createSyncWorker } from "./syncWorker.js";
import { ruleFor, allowed, can, permissionsOf, ROLE_LABEL } from "./rbac.js";
import {
  verifyPayosWebhook,
  parsePayosWebhook,
  verifySepayWebhook,
  parseSepayWebhook,
  verifyStripeWebhook,
  parseStripeWebhook,
  parseUsdVndRate,
  safeHttpsUrl,
  bankDetails
} from "./payments.js";

const MAX_BODY = 256 * 1024;

function createRateLimiter(limit, windowMs, now) {
  const buckets = new Map();
  return (key) => {
    const t = now();
    const prev = (buckets.get(key) || []).filter((x) => t - x < windowMs);
    if (prev.length >= limit) throw new HttpError(429, "Too many requests. Please try again later.", "rate_limited");
    buckets.set(key, [...prev, t]);
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) if (!v.some((x) => t - x < windowMs)) buckets.delete(k);
    }
  };
}

export function validateProductionConfig(env) {
  const forced = String(env.PAYMENT_PROVIDER || "").toLowerCase();
  const anyPayos = Boolean(env.PAYOS_CLIENT_ID || env.PAYOS_API_KEY || env.PAYOS_CHECKSUM_KEY || forced === "payos");
  const fullPayos = Boolean(env.PAYOS_CLIENT_ID && env.PAYOS_API_KEY && env.PAYOS_CHECKSUM_KEY);
  if (anyPayos && !fullPayos) {
    throw new Error("Incomplete payOS configuration: PAYOS_CLIENT_ID, PAYOS_API_KEY, and PAYOS_CHECKSUM_KEY are all required.");
  }
  if (forced === "sepay" && !env.SEPAY_API_KEY) {
    throw new Error("SEPAY_API_KEY is required when PAYMENT_PROVIDER=sepay.");
  }
  const anyStripe = Boolean(env.STRIPE_SECRET_KEY || env.STRIPE_WEBHOOK_SECRET);
  const fullStripe = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
  if (anyStripe && !fullStripe) {
    throw new Error("Incomplete Stripe configuration: both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are required.");
  }
  /* Pay2S: if any PAY2S_* variable is set, every required one must be set and well-formed (no half-configured gateway). */
  const anyPay2s = Object.keys(env).some((k) => k.startsWith("PAY2S_") && String(env[k] ?? "").trim());
  if (anyPay2s) {
    const required = ["PAY2S_PARTNER_CODE", "PAY2S_ACCESS_KEY", "PAY2S_SECRET_KEY", "PAY2S_BANK_ID", "PAY2S_IPN_URL"];
    const missing = required.filter((k) => !String(env[k] || "").trim());
    if (!String(env.PAY2S_ACCOUNT_NO || env.BANK_ACCOUNT_NO || "").trim()) missing.push("PAY2S_ACCOUNT_NO");
    if (missing.length) throw new Error(`Incomplete Pay2S configuration: set ${missing.join(", ")}.`);
    try { pay2sConfig(env); } catch (e) { throw new Error(`Invalid Pay2S configuration: ${e.message}`); }
  }
  /* Registration orders never touch a gateway (the OC reviews the form first and e-mails the QR), so no gateway
     or bank variable is required to start. A gateway that is configured must still be complete (checked above). */
  if (fullStripe && String(env.STRIPE_CURRENCY || "usd").toLowerCase() === "usd") {
    parseUsdVndRate(env.USD_VND_RATE);
  }
  if (!safeHttpsUrl(env.SITE_URL, false)) {
    throw new Error("SITE_URL must be a valid https:// URL in production.");
  }
  if (!String(env.ALLOWED_ORIGINS || "").trim()) {
    throw new Error("ALLOWED_ORIGINS must be explicitly set in production.");
  }
  validateRegionConfig(env);
  /* Fail closed: without the private pricing config the site would serve the fake placeholder fees. */
  if (!PRIVATE_CONFIG_PRESENT) {
    throw new Error("The private pricing config is required in production: set PRIVATE_CONFIG_JSON (see backend/private-config.example.json).");
  }
}

export function createApp(opts = {}) {
  const env = opts.env ?? process.env;
  const prod = isProdEnv(env);
  const isTest = env.NODE_ENV === "test";
  const now = opts.now ?? (() => Date.now());
  if (prod) validateProductionConfig(env);

  const secret = env.WEBHOOK_SECRET || (prod ? "" : "dev-webhook-secret");
  const mailDisabled = String(env.MAIL_DISABLED || "").toLowerCase() === "true";
  const gmailMail = { clientId: env.GOOGLE_CLIENT_ID || "", clientSecret: env.GOOGLE_CLIENT_SECRET || "", refreshToken: env.GOOGLE_REFRESH_TOKEN || "" };
  const hasGmail = Boolean(gmailMail.clientId && gmailMail.clientSecret && gmailMail.refreshToken);
  const smtpMail = mailTransportConfig(env); // throws at startup when MAIL_TRANSPORT=smtp lacks a setting
  if (prod && !opts.mailer && !mailDisabled && (!(env.RESEND_API_KEY || hasGmail || smtpMail) || !env.MAIL_FROM)) {
    throw new Error("Production mailer required: set MAIL_FROM and either the Google OAuth variables (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN) or RESEND_API_KEY.");
  }
  /* opts.db: an already opened database (tests). Otherwise a pool on DATABASE_URL; ready resolves once migrations ran and the seed is in. */
  const db = opts.db ?? createDb({ connectionString: env.DATABASE_URL });
  const ready = opts.db ? Promise.resolve() : db.init().then(() => {});
  ready.catch(() => {}); // surfaced by the caller that awaits `ready`; avoids an unhandled rejection meanwhile
  const mailer = opts.mailer ?? createMailer({
    file: env.MAIL_OUTBOX_FILE || null,
    log: !prod && !isTest,
    resendApiKey: env.RESEND_API_KEY || "",
    from: env.MAIL_FROM || "",
    gmail: hasGmail ? gmailMail : null,
    smtp: smtpMail,
    fetchImpl: opts.fetchImpl ?? fetch,
    disabled: mailDisabled
  });
  const mailTemplates = createMailTemplates({ db, HttpError, now });
  const svc = createService({
    db,
    roundsNow: opts.roundsNow ?? null,
    mailer,
    mailTemplates,
    secret,
    env,
    fetchImpl: opts.fetchImpl ?? fetch,
    now,
    siteUrl: env.SITE_URL || "http://localhost:5170"
  });
  const origins = (env.ALLOWED_ORIGINS || (prod ? "" : "http://localhost:5170,http://127.0.0.1:5170"))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const trustProxy = String(env.TRUST_PROXY || "").toLowerCase() === "true";

  /* Private file storage: R2 when configured, an in-memory fake outside production, none (uploads answer 503) in production without R2. */
  const storage = opts.storage !== undefined ? opts.storage : createStorage(env, { prod });
  const uploads = createUploads({ db, storage, svc, now });
  const analytics = createAnalytics({ db, now, HttpError, salt: String(env.ANALYTICS_SALT || env.REGION_SECRET || env.ADMIN_TOKEN || "ilead-dev-salt") });

  /* One-way copy of registrations to Google Sheets: off unless SHEETS_SYNC=on. In production a missing spreadsheet id stops the start. */
  let syncWorker = null;
  if (opts.sheets || String(env.SHEETS_SYNC || "").toLowerCase() === "on") {
    let client = opts.sheets;
    if (!client) {
      if (!env.SHEETS_SPREADSHEET_ID) throw new Error("SHEETS_SYNC is on but SHEETS_SPREADSHEET_ID is not set.");
      client = createSheetsClient({ spreadsheetId: env.SHEETS_SPREADSHEET_ID, tokenProvider: metadataTokenProvider({ fetchImpl: opts.fetchImpl ?? fetch }), fetchImpl: opts.fetchImpl ?? fetch });
    }
    syncWorker = createSyncWorker({ db, svc, client, intervalMs: Number(env.SHEETS_SYNC_INTERVAL_MS) || 10_000 });
    ready.then(() => { if (!opts.sheetsManual) syncWorker.start(); }, () => {});
  }

  /* Audience split: routes with `region: true` need a verified audience (vn | intl); null answers 403 region_required. */
  const requireRegion = (req) => {
    const region = resolveRegion(req, env, now());
    if (!region) throw new HttpError(403, "region_required", "region_required");
    return region;
  };

  const limitOrder = createRateLimiter(Number(env.ORDER_RATE_LIMIT || 30), 10 * 60 * 1000, now);
  const limitLookup = createRateLimiter(Number(env.LOOKUP_RATE_LIMIT || 120), 10 * 60 * 1000, now);
  const limitUpload = createRateLimiter(Number(env.UPLOAD_RATE_LIMIT || 30), 10 * 60 * 1000, now);
  const limitPay2sIpn = createRateLimiter(Number(env.PAY2S_IPN_RATE_LIMIT || 120), 10 * 60 * 1000, now);
  const limitTrack = createRateLimiter(Number(env.TRACK_RATE_LIMIT || 240), 10 * 60 * 1000, now);
  const limitAuthIp = createRateLimiter(Number(env.AUTH_IP_RATE_LIMIT || 30), 10 * 60 * 1000, now);

  const clientIp = (req) => {
    if (trustProxy) {
      const cf = req.headers["cf-connecting-ip"];
      if (typeof cf === "string" && cf.trim()) return cf.trim();
      const xff = req.headers["x-forwarded-for"];
      if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
    }
    return req.socket?.remoteAddress || "unknown";
  };

  const requireJsonContentType = (req) => {
    const ct = String(req.headers["content-type"] || "").toLowerCase();
    if (!ct.startsWith("application/json")) {
      throw new HttpError(415, "Content-Type must be application/json.", "unsupported_media_type");
    }
  };

  const readBody = (req, max = MAX_BODY) => new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    let tooLarge = false;
    req.on("data", (c) => {
      n += c.length;
      if (n > max) {
        if (!tooLarge) { tooLarge = true; req.pause(); reject(new HttpError(413, "Request too large.")); }
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => { if (!tooLarge) resolve(Buffer.concat(chunks)); });
    req.on("error", reject);
  });
  const json = (res, status, obj) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj));
  };
  const parse = (raw) => {
    try { return JSON.parse(raw.toString("utf8") || "{}"); } catch { throw new HttpError(400, "Body must be JSON."); }
  };
  const bearer = (req) => {
    const m = String(req.headers.authorization || "").match(/^Bearer\s+([0-9a-f]{64})$/i);
    return m ? m[1] : null;
  };

  /* Admin endpoints accept either the shared ADMIN_TOKEN (break-glass owner, name "token") or a personal session token from
     POST /api/admin/login. ADMIN_TOKEN is compared in constant time (hashed to equal length). With neither ADMIN_TOKEN nor
     ADMIN_SESSION_SECRET set the admin API is off (404). Session tokens are signed with ADMIN_SESSION_SECRET, or else with a key
     derived from ADMIN_TOKEN (rotating ADMIN_TOKEN then ends every session). */
  const limitAdmin = createRateLimiter(Number(env.ADMIN_RATE_LIMIT || 600), 10 * 60 * 1000, now);
  const limitAdminLogin = createRateLimiter(Number(env.ADMIN_LOGIN_RATE_LIMIT || 10), 10 * 60 * 1000, now);
  const limitAdminLoginEmail = createRateLimiter(Number(env.ADMIN_LOGIN_EMAIL_RATE_LIMIT || 10), 10 * 60 * 1000, now);
  const limitCancelRequest = createRateLimiter(Number(env.CANCEL_REQUEST_RATE_LIMIT || 10), 10 * 60 * 1000, now);
  const limitDocsAccess = createRateLimiter(Number(env.DOCS_ACCESS_RATE_LIMIT || 10), 10 * 60 * 1000, now);
  const adminToken = String(env.ADMIN_TOKEN || "");
  const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest();
  const sessionSecret = env.ADMIN_SESSION_SECRET
    ? String(env.ADMIN_SESSION_SECRET)
    : (adminToken ? crypto.createHmac("sha256", adminToken).update("ilead-admin-session-v1").digest("hex") : "");
  const adminAuth = sessionSecret ? createAdminAuth({ db, secret: sessionSecret, now, sessionHours: env.ADMIN_SESSION_HOURS }) : null;
  const requireAdmin = async (req) => {
    if (!adminToken && !adminAuth) throw new HttpError(404, "Not found.", "not_found");
    const h = String(req.headers.authorization || "");
    const given = h.startsWith("Bearer ") ? h.slice(7).trim() : String(req.headers["x-admin-token"] || "");
    if (adminToken && crypto.timingSafeEqual(sha256(given), sha256(adminToken))) return { id: null, name: "token", role: "owner", email: null, legacy: true };
    const u = adminAuth ? await adminAuth.userFromToken(given) : null;
    if (!u) throw new HttpError(401, "Invalid admin token.", "unauthorized");
    return { id: u.id, name: u.name, role: u.role, email: u.email, legacy: false };
  };
  const requireCan = async (req, permission) => {
    const a = await requireAdmin(req);
    if (!can(a.role, permission)) throw new HttpError(403, "Your role cannot do this.", "forbidden");
    return a;
  };
  const requireOwner = async (req) => {
    const a = await requireAdmin(req);
    if (a.role !== "owner") throw new HttpError(403, "Only an owner can manage accounts.", "forbidden");
    return a;
  };
  const adminUserView = (user) => ({ ...user, roleLabel: ROLE_LABEL[user.role], permissions: permissionsOf(user.role) });
  /* "by" defaults to the signed-in person's name when the request leaves it out. The shared token is not a person, so with it "by"
     stays as it always was (empty unless the caller sends one). */
  const actorName = (admin) => (admin.legacy ? undefined : admin.name);
  const withBy = (body, admin) => (actorName(admin) && body && typeof body === "object" && !Array.isArray(body) && (body.by === undefined || body.by === null) ? { ...body, by: admin.name } : body);

  /* Route entries: [method, regex, { auth, jsonOnly, limiter, rawBody (max bytes; body is not parsed) }, handler] */
  const routes = [
    ["GET", /^\/api\/health$/, {}, async () => ({ ok: true })],
    ["GET", /^\/api\/slots$/, { limiter: limitLookup }, async () => ({ ok: true, slots: await svc.slots(), voucherSlots: await svc.voucherSlots() })],
    ["GET", /^\/api\/rounds$/, { limiter: limitLookup, region: true }, async ({ region }) => ({ ok: true, ...svc.roundsStatus(region) })],
    ["GET", /^\/api\/registration\/config$/, { limiter: limitLookup, region: true }, async ({ region }) => ({ ok: true, ...(await svc.registrationConfig(region)) })],
    ["POST", /^\/api\/quote$/, { jsonOnly: true, limiter: limitLookup, region: true }, async ({ body, region }) => ({ ok: true, ...(await svc.quote(body, region)) })],
    ["POST", /^\/api\/vouchers\/validate$/, { jsonOnly: true, limiter: limitLookup, region: true }, async ({ body, region }) => ({ ok: true, ...(await svc.validateVoucher(body, region)) })],
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/cancel-request$/, { jsonOnly: true, limiter: limitCancelRequest, region: true, status: 201 }, async ({ req, m, body, region }) => ({
      ok: true,
      ...(await svc.requestCancel(m[1], req.headers["x-order-token"], body, region))
    })],
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/cancel$/, { jsonOnly: true, limiter: limitLookup }, async ({ req, m }) => ({
      ok: true,
      order: await svc.cancelOrder(m[1], req.headers["x-order-token"])
    })],
    ["POST", /^\/api\/orders$/, { auth: true, jsonOnly: true, limiter: limitOrder, region: true }, async ({ body, user, region }) => {
      if (user && body?.customer?.email && normEmail(body.customer.email) !== user) {
        throw new HttpError(403, "E-mail does not match your account.", "forbidden");
      }
      return { ok: true, ...(await svc.createOrder(body, region)) };
    }],
    ["GET", /^\/api\/admin\/orders$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      return { ok: true, orders: await svc.listAdminOrders(url.searchParams.get("stage") || url.searchParams.get("status") || "proof_submitted") };
    }],
    ["GET", /^\/api\/admin\/finance-summary$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.financeSummary()) };
    }],
    /* Visit counter: the country is trusted only when the Pages Function signed the request (same signature as the audience split). Nothing identifying is stored. */
    ["POST", /^\/api\/track$/, { jsonOnly: true, limiter: limitTrack }, async ({ req, body }) => {
      const signed = resolveRegion(req, env, now());
      const country = signed ? String(req.headers["x-visitor-country"] || "") : "";
      return analytics.record(body, { country, ip: clientIp(req), ua: String(req.headers["user-agent"] || "") });
    }],
    ["GET", /^\/api\/admin\/analytics$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      return { ok: true, ...(await analytics.summary(Object.fromEntries(url.searchParams))) };
    }],
    ["GET", /^\/api\/admin\/utm-links$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, links: await analytics.listLinks() };
    }],
    ["POST", /^\/api\/admin\/utm-links$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, link: await analytics.createLink(body, actorName(admin) || "admin") };
    }],
    ["PATCH", /^\/api\/admin\/utm-links\/(\d{1,12})$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      await requireAdmin(req);
      return { ok: true, link: await analytics.updateLink(m[1], body) };
    }],
    ["GET", /^\/api\/admin\/counts$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, counts: await svc.adminCounts() };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/cancel-request\/decide$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.decideCancel(m[1], body, admin.name) };
    }],
    ["POST", /^\/api\/admin\/login$/, { jsonOnly: true }, async ({ req, body }) => {
      if (!adminAuth) throw new HttpError(404, "Not found.", "not_found");
      limitAdminLogin(clientIp(req));
      const email = String(body?.email ?? "").trim().toLowerCase().slice(0, 254);
      limitAdminLoginEmail(email || "-");
      const result = await adminAuth.login(body?.email, body?.password);
      return { ok: true, ...result, user: adminUserView(result.user) };
    }],
    ["GET", /^\/api\/admin\/me$/, { limiter: limitAdmin }, async ({ req }) => {
      const a = await requireAdmin(req);
      return { ok: true, user: { id: a.id, email: a.email, name: a.name, role: a.role, roleLabel: ROLE_LABEL[a.role] || a.role, permissions: permissionsOf(a.role), legacyToken: a.legacy } };
    }],
    /* Dashboard: aggregates only. Money figures are included only for roles that may see payments. */
    ["GET", /^\/api\/admin\/dashboard$/, { limiter: limitAdmin }, async ({ req }) => {
      const a = await requireCan(req, "dashboard.view");
      return { ok: true, ...(await svc.dashboard({ money: can(a.role, "payments.manage") })) };
    }],
    ["GET", /^\/api\/admin\/users$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireOwner(req);
      return { ok: true, users: await adminAuth.list() };
    }],
    ["POST", /^\/api\/admin\/users$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => {
      const a = await requireOwner(req);
      return { ok: true, user: await adminAuth.create(body, a.name) };
    }],
    ["PATCH", /^\/api\/admin\/users\/([0-9]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      await requireOwner(req);
      return { ok: true, user: await adminAuth.update(m[1], body) };
    }],
    ["GET", /^\/api\/admin\/settings$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.getSettings()) };
    }],
    ["PUT", /^\/api\/admin\/settings$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, body }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.updateSettings(body)) };
    }],
    ["GET", /^\/api\/admin\/vouchers$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, vouchers: await svc.listVouchers() };
    }],
    ["GET", /^\/api\/admin\/voucher-options$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...svc.voucherOptions() };
    }],
    ["POST", /^\/api\/admin\/vouchers$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => {
      await requireAdmin(req);
      return { ok: true, voucher: await svc.createVoucher(body) };
    }],
    ["POST", /^\/api\/admin\/vouchers\/bulk$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.createVouchersBulk(body)) };
    }],
    ["PATCH", /^\/api\/admin\/vouchers\/([A-Za-z0-9_-]{1,40})$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      await requireAdmin(req);
      return { ok: true, voucher: await svc.updateVoucher(m[1], body) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/confirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.confirmManual(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/approve$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.approveOrder(m[1], body?.by ?? actorName(admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/payment-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.sendPaymentMail(m[1], { fresh: body?.fresh === true })) };
    }],
    ["GET", /^\/api\/admin\/mail-templates\/([a-z_]{1,40})$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, template: await mailTemplates.get(m[1]) };
    }],
    ["PUT", /^\/api\/admin\/mail-templates\/([a-z_]{1,40})$/, { jsonOnly: true, limiter: limitAdmin, maxBody: 2_000_000 }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, template: await mailTemplates.save(m[1], body, actorName(admin) || "admin") };
    }],
    ["GET", /^\/api\/admin\/mail-templates\/([a-z_]{1,40})\/history$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, history: await mailTemplates.history(m[1]) };
    }],
    ["POST", /^\/api\/admin\/mail-templates\/([a-z_]{1,40})\/reset$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => {
      const admin = await requireAdmin(req);
      return { ok: true, template: await mailTemplates.reset(m[1], actorName(admin) || "admin") };
    }],
    /* Preview (nothing sent) and a test send to one address, both with made-up sample data. The draft in the body is used, not the saved one. */
    ["POST", /^\/api\/admin\/mail-templates\/([a-z_]{1,40})\/(preview|test)$/, { jsonOnly: true, limiter: limitAdmin, maxBody: 2_000_000 }, async ({ req, m, body }) => {
      await requireAdmin(req);
      const saved = await mailTemplates.get(m[1]);
      const draft = {
        subject: typeof body?.subject === "string" && body.subject.trim() ? body.subject : saved.subject,
        body_html: typeof body?.body_html === "string" ? body.body_html : saved.body_html
      };
      const sample = { name: "Nguyen Van A", code: "ILDSAMPLE01", amount: formatVnd(2500000), memo: "ILEAD2027SAMPLE01" };
      const mail = renderMail(draft, sample, { qr: null, siteUrl: env.SITE_URL || "" });
      if (m[2] === "preview") return { ok: true, subject: mail.subject, html: mail.html.replace(/cid:([A-Za-z0-9._-]+)/g, "#") };
      const to = typeof body?.to === "string" ? body.to.trim() : "";
      if (!/^[^\s@<>",;]{1,64}@[^\s@<>",;]{1,120}\.[A-Za-z]{2,}$/.test(to)) throw new HttpError(400, "\"to\" must be one e-mail address.", "bad_request");
      await mailer.send({ to, subject: `[TEST] ${mail.subject}`, text: mail.text, html: mail.html, images: mail.images });
      return { ok: true, sent: true, to };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/unapprove$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, order: await svc.unapproveOrder(m[1]) };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/adjustments$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.listAdjustmentsForOrder(m[1])) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/adjustments$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.recordAdjustment(m[1], withBy(body, admin))) };
    }],
    ["GET", /^\/api\/admin\/adjustments$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      const g = (k) => url.searchParams.get(k) || undefined;
      return { ok: true, adjustments: await svc.listAllAdjustments({ kind: g("kind"), status: g("status"), notified: g("notified") }) };
    }],
    ["PATCH", /^\/api\/admin\/adjustments\/([A-Za-z0-9_]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, adjustment: await svc.updateAdjustment(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/adjustments\/([A-Za-z0-9_]+)\/void$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, adjustment: await svc.voidAdjustment(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/adjustments\/([A-Za-z0-9_]+)\/notified$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, adjustment: await svc.markAdjustmentNotified(m[1], withBy(body, admin)) };
    }],
    ["GET", /^\/api\/admin\/sync\/status$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return syncWorker ? { enabled: true, ...(await syncWorker.status()) } : { ok: true, enabled: false };
    }],
    ["POST", /^\/api\/admin\/sync\/resync$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      if (!syncWorker) throw new HttpError(409, "Sheets sync is not enabled.", "sync_disabled");
      return { ok: true, result: await syncWorker.resync() };
    }],
    ["GET", /^\/api\/admin\/orders\/export\.csv$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      const csv = await svc.exportCsv({ stage: url.searchParams.get("stage") || "all", full: url.searchParams.get("full") === "1" });
      return { __csv: csv, filename: url.searchParams.get("full") === "1" ? "ilead-registrations-full.csv" : "ilead-registrations.csv" };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/registration$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.registrationForAdmin(m[1])), files: await uploads.listForAdmin(m[1], false) };
    }],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/registration$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true, ...(await svc.registrationForOwner(m[1], req.headers["x-order-token"]))
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/payment$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true, ...(await svc.paymentDetails(m[1], req.headers["x-order-token"]))
    })],
    /* Edit window: what can be changed, then the change itself (answers, members, package, voucher, half). */
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/edit$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.adminEditChoices(m[1])) };
    }],
    ["PATCH", /^\/api\/admin\/orders\/([A-Za-z0-9]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.adminEditOrder(m[1], body, actorName(admin))) };
    }],
    /* Raw bytes like the delegate upload, but the admin session replaces the order token; any registration kind is accepted. */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/files\/([a-z0-9_]+)$/, { rawBody: MAX_UPLOAD_BYTES, limiter: limitAdmin }, async ({ req, m, raw }) => {
      const admin = await requireAdmin(req);
      return { ok: true, file: await uploads.attach(m[1], null, m[2], raw, req.headers["content-type"], req.headers["x-file-name"], { admin: actorName(admin) || "admin" }) };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/files$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, files: await uploads.listForAdmin(m[1]) };
    }],
    /* Raw bytes, not JSON: Content-Type is the file's type; X-Order-Token proves the order is yours. kind = id_front | id_back | id_photo | payment_proof. */
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/files\/([a-z0-9_]+)$/, { rawBody: MAX_UPLOAD_BYTES, limiter: limitUpload }, async ({ req, m, raw }) => ({
      ok: true,
      file: await uploads.attach(m[1], req.headers["x-order-token"], m[2], raw, req.headers["content-type"], req.headers["x-file-name"])
    })],
    /* "Add documents": the registration e-mail proves the order and returns a one-hour upload ticket; the ticket (or the poll token) in X-Order-Token
       opens the checklist of what is still missing and the upload route above. Same 404 for a wrong code or e-mail; tight per-IP limit. */
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/documents\/access$/, { jsonOnly: true, limiter: limitDocsAccess }, async ({ m, body }) => ({
      ok: true, ...(await svc.documentsTicket(m[1], body?.email))
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/documents$/, { limiter: limitUpload }, async ({ req, m }) => (
      uploads.checklist(m[1], req.headers["x-order-token"])
    )],
    /* One path, two bodies: { orders:[{ code, token }] } is the device order list (audience-gated, nothing but the caller's own orders);
       { code, email } is the older single guest lookup. */
    ["POST", /^\/api\/orders\/lookup$/, { jsonOnly: true, limiter: limitLookup }, async ({ req, body }) => {
      if (body && Object.hasOwn(body, "orders")) return { ok: true, orders: await svc.lookupOrders(body.orders, requireRegion(req)) };
      return { ok: true, order: await svc.lookupOrder(body?.code, body?.email) };
    }],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/status$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true,
      order: await svc.pollOrderStatus(m[1], req.headers["x-order-token"])
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)$/, { limiter: limitLookup }, async ({ m, url }) => ({
      ok: true,
      order: await svc.lookupOrder(m[1], url.searchParams.get("email"))
    })],
    ["POST", /^\/api\/auth\/request$/, { jsonOnly: true, limiter: limitAuthIp }, async ({ body }) => {
      const { link } = await svc.requestLogin(body?.email);
      const exposeDevLink = isTest || (!prod && String(env.ALLOW_DEV_ENDPOINTS || "").toLowerCase() === "true");
      return { ok: true, ...(exposeDevLink ? { devLink: link } : {}) };
    }],
    ["POST", /^\/api\/auth\/verify$/, { jsonOnly: true, limiter: limitAuthIp }, async ({ body }) => ({
      ok: true,
      ...(await svc.verifyLogin(body?.token))
    })],
    ["POST", /^\/api\/auth\/logout$/, { jsonOnly: true, limiter: limitAuthIp }, async ({ req }) => ({
      ok: true,
      revoked: await svc.revokeSession(bearer(req))
    })],
    ["GET", /^\/api\/me$/, { auth: true, limiter: limitLookup }, async ({ user }) => {
      if (!user) throw new HttpError(401, "Sign in required.", "unauthorized");
      return { ok: true, ...(await svc.me(user)) };
    }],

    /* ---------- Real payment webhooks (skip Bearer session lookup) ---------- */
    ["POST", /^\/api\/payments\/webhook\/payos$/, {}, async ({ body }) => {
      if (!env.PAYOS_CHECKSUM_KEY) throw new HttpError(503, "payOS webhook not configured.", "unconfigured");
      if (!verifyPayosWebhook(body, env.PAYOS_CHECKSUM_KEY)) throw new HttpError(401, "Bad signature.", "bad_signature");
      const parsed = parsePayosWebhook(body);
      if (parsed.invalid) throw new HttpError(400, "Invalid payOS payload.", "bad_request");
      if (parsed.ping) return { ok: true, ping: true };
      if (parsed.ignored) return { ok: true, ignored: true };
      return svc.applyPayment("payos", parsed);
    }],
    ["POST", /^\/api\/payments\/webhook\/sepay$/, {}, async ({ req, body }) => {
      if (!env.SEPAY_API_KEY) throw new HttpError(503, "SePay webhook not configured.", "unconfigured");
      if (!verifySepayWebhook(req.headers.authorization, env.SEPAY_API_KEY)) throw new HttpError(401, "Bad API key.", "bad_signature");
      const expectedAccount = String(env.SEPAY_ACCOUNT_NO || bankDetails(env).accountNo || "").trim();
      const parsed = parseSepayWebhook(body, expectedAccount);
      if (parsed.invalid) throw new HttpError(400, "Invalid SePay payload.", "bad_request");
      if (parsed.ignored) return { ok: true, success: true, ignored: true };
      const r = await svc.applyPayment("sepay", parsed);
      return { ...r, success: true }; // SePay expects { success: true }
    }],
    /* Pay2S IPN: signature first (no DB access before it passes), 200 {"success":true} only after the durable write. */
    ["POST", /^\/api\/payments\/webhook\/pay2s$/, { limiter: limitPay2sIpn }, async ({ body }) => {
      if (pay2sState(env) !== "on") throw new HttpError(503, "Pay2S webhook not configured.", "unconfigured");
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid Pay2S payload.", "bad_request");
      const v = verifyPay2sIpn(body, env);
      if (!v.ok) {
        if (v.reason === "bad_request") throw new HttpError(400, "Invalid Pay2S payload.", "bad_request");
        return { __status: 401, ok: false, error: "bad_signature" };
      }
      const parsed = parsePay2sIpn(body);
      if (!parsed || parsed.cancelled) return { success: true };
      await svc.applyPayment("pay2s", parsed); // a throw here becomes 500, so Pay2S retries
      return { success: true };
    }],
    ["POST", /^\/api\/payments\/webhook\/stripe$/, {}, async ({ req, raw, body }) => {
      if (!env.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, "Stripe webhook not configured.", "unconfigured");
      if (!verifyStripeWebhook(raw, req.headers["stripe-signature"], env.STRIPE_WEBHOOK_SECRET, now())) {
        throw new HttpError(401, "Bad signature.", "bad_signature");
      }
      const parsed = parseStripeWebhook(body, { requireLivemode: prod });
      if (parsed.invalid) throw new HttpError(400, "Invalid Stripe event.", "bad_request");
      if (parsed.ignored) return { ok: true, ignored: true };
      return svc.applyPayment("stripe", parsed);
    }]
  ];

  if (!prod) {
    routes.push(["POST", /^\/api\/payments\/webhook\/mock$/, {}, async ({ raw, req, body }) => {
      if (!svc.verifySignature(raw, req.headers["x-signature"])) throw new HttpError(401, "Bad signature.", "bad_signature");
      return svc.applyPayment("mock", { txnId: body.txnId, amount: body.amount, content: body.content, currency: body.currency });
    }]);
    routes.push(["POST", /^\/api\/dev\/simulate-payment$/, { jsonOnly: true }, async ({ body }) => {
      const o = await svc.lookupOrder(body.code, body.email);
      return svc.applyPayment(o.provider || "mock", {
        txnId: body.txnId || "SIM" + crypto.randomBytes(5).toString("hex"),
        amount: body.amount ?? o.chargeAmount,
        currency: body.currency ?? o.currency,
        content: `${o.name} chuyen tien ${o.code}`
      });
    }]);
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Order-Token, X-Admin-Token, X-File-Name" + (env.NODE_ENV === "development" ? ", X-Region, X-Dev-Region" : ""));
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    if (prod) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    try {
      const url = new URL(req.url, "http://x");
      for (const [method, re, optsRoute, handler] of routes) {
        const m = url.pathname.match(re);
        if (req.method !== method || !m) continue;
        // Pre-body checks: enforce Content-Type and rate limit BEFORE buffering body.
        if (optsRoute.jsonOnly) requireJsonContentType(req);
        if (optsRoute.limiter) optsRoute.limiter(clientIp(req));
        /* RBAC: every /api/admin/* route needs a rule in rbac.js and a role that holds it, checked before the body is read. */
        if (url.pathname.startsWith("/api/admin/")) {
          const rule = ruleFor(method, url.pathname);
          if (!rule) throw new HttpError(403, "No access rule for this route.", "forbidden");
          if (rule !== "public") {
            const who = await requireAdmin(req);
            if (!allowed(who.role, rule)) throw new HttpError(403, "Your role cannot do this.", "forbidden");
          }
        }
        const region = optsRoute.region ? requireRegion(req) : null;
        if (optsRoute.rawBody && Number(req.headers["content-length"]) > optsRoute.rawBody) throw new HttpError(413, "File too large.", "file_too_large");
        const hasBody = method === "POST" || method === "PUT" || method === "PATCH";
        const raw = hasBody ? await readBody(req, optsRoute.rawBody || optsRoute.maxBody) : Buffer.alloc(0);
        const body = hasBody && !optsRoute.rawBody ? parse(raw) : {};
        const user = optsRoute.auth ? await svc.userFromSession(bearer(req)) : null;
        const result = await handler({ req, url, m, raw, body, user, region });
        if (result && typeof result.__csv === "string") {
          res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${result.filename}"` });
          return res.end("\ufeff" + result.__csv);
        }
        if (result && result.__status) { const { __status, ...rest } = result; return json(res, __status, rest); }
        return json(res, optsRoute.status || 200, result);
      }
      json(res, 404, { ok: false, error: "Not found." });
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { ok: false, error: e.message, code: e.code, ...(e.fields ? { fields: e.fields } : {}) });
      console.error("[error]", e?.message || "internal_error");
      json(res, 500, { ok: false, error: "Something went wrong." });
    }
  });
  const close = async () => {
    syncWorker?.stop();
    await new Promise((resolve) => (server.listening ? server.close(() => resolve()) : resolve()));
    if (!opts.db) await db.close();
  };
  return { server, db, svc, mailer, ready, close, syncWorker };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || (isProdEnv(process.env) ? "0.0.0.0" : "127.0.0.1");
  const app = createApp();
  app.ready.then(
    () => app.server.listen(port, host, () => console.log(`ILEAD backend listening on http://${host}:${port}`)),
    (e) => { console.error("[startup]", e?.message || e); process.exit(1); }
  );
}
