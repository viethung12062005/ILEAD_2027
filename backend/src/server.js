import "./secrets-env.js";
import { createPublicRoutes } from "./routes-public.js";
import { createAdminRoutes } from "./routes-admin.js";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDb } from "./db.js";
import { createMerch } from "./merch.js";
import { createMerchVouchers } from "./merch-vouchers.js";
import { createMailer, mailTransportConfig } from "./mail.js";
import { createAdminAuth } from "./admin_auth.js";
import { createService, HttpError, isProdEnv } from "./service.js";
import { PRIVATE_CONFIG_PRESENT } from "./catalog.js";
import { resolveRegion, validateRegionConfig } from "./region.js";
import { createStorage } from "./storage.js";
import { createUploads } from "./uploads.js";
import { createAttachments } from "./attachments.js";
import { createAnalytics } from "./analytics.js";
import { createMailTemplates } from "./mail_template.js";
import { createSheetsClient, metadataTokenProvider, parseServiceAccountKey, serviceAccountTokenProvider } from "./sheets.js";
import { createSyncWorker } from "./syncWorker.js";
import { ruleFor, allowed, can, permissionsOf, ROLE_LABEL } from "./rbac.js";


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
  let siteUrl;
  try { siteUrl = new URL(env.SITE_URL); } catch { /* Invalid URLs are rejected below. */ }
  if (!siteUrl || siteUrl.protocol !== "https:") {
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
    env,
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
  /* Merch orders do not run out: an unpaid one stays until an admin cancels it. Buyers upload a transfer proof into the same private storage. */
  const merch = createMerch({ db, storage, env, now });
  const merchVouchers = createMerchVouchers({ db, now });
  const attachments = createAttachments({ db, storage, now });
  const analytics = createAnalytics({ db, now, HttpError, salt: String(env.ANALYTICS_SALT || env.REGION_SECRET || env.ADMIN_TOKEN || "ilead-dev-salt") });

  /* One-way copy of registrations to Google Sheets: off unless SHEETS_SYNC=on. In production a missing spreadsheet id stops the start. */
  let syncWorker = null;
  if (opts.sheets || String(env.SHEETS_SYNC || "").toLowerCase() === "on") {
    let client = opts.sheets;
    if (!client) {
      if (!env.SHEETS_SPREADSHEET_ID) throw new Error("SHEETS_SYNC is on but SHEETS_SPREADSHEET_ID is not set.");
      const saKeyRaw = env.GOOGLE_SHEETS_SA_KEY_JSON || env.GOOGLE_SHEETS_SA_KEY_B64 || "";
      const tokenProvider = saKeyRaw
        ? serviceAccountTokenProvider({ ...parseServiceAccountKey(saKeyRaw), fetchImpl: opts.fetchImpl ?? fetch, now })
        : metadataTokenProvider({ fetchImpl: opts.fetchImpl ?? fetch, now });
      client = createSheetsClient({ spreadsheetId: env.SHEETS_SPREADSHEET_ID, tokenProvider, fetchImpl: opts.fetchImpl ?? fetch });
    }
    syncWorker = createSyncWorker({ db, svc, client, intervalMs: Number(env.SHEETS_SYNC_INTERVAL_MS) || 10_000, siteUrl: env.SITE_URL || "", now });
    ready.then(() => { if (!opts.sheetsManual) syncWorker.start(); }, () => {});
  }

  /* Audience split: routes with `region: true` need a verified audience (vn | intl); null answers 403 region_required. */
  const requireRegion = (req) => {
    const region = resolveRegion(req, env, now());
    if (!region) throw new HttpError(403, "region_required", "region_required");
    return region;
  };

  const limitRegistration = createRateLimiter(Number(env.ORDER_RATE_LIMIT || 30), 10 * 60 * 1000, now);
  const limitCheck = createRateLimiter(Number(env.CHECK_RATE_LIMIT || 60), 10 * 60 * 1000, now);
  const limitLookup = createRateLimiter(Number(env.LOOKUP_RATE_LIMIT || 120), 10 * 60 * 1000, now);
  const limitUpload = createRateLimiter(Number(env.UPLOAD_RATE_LIMIT || 30), 10 * 60 * 1000, now);
  const limitTrack = createRateLimiter(Number(env.TRACK_RATE_LIMIT || 240), 10 * 60 * 1000, now);
  const limitAuthIp = createRateLimiter(Number(env.AUTH_IP_RATE_LIMIT || 30), 10 * 60 * 1000, now);
  const limitVoucherIp = createRateLimiter(Number(env.MERCH_VOUCHER_IP_RATE_LIMIT || 2000), 10 * 60 * 1000, now);
  const limitVoucherUser = createRateLimiter(Number(env.MERCH_VOUCHER_USER_RATE_LIMIT || 30), 10 * 60 * 1000, now);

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
    ...createPublicRoutes({ svc, merch, merchVouchers, uploads, analytics, limitLookup, limitRegistration, limitCheck, limitTrack, limitUpload, limitDocsAccess, limitVoucherIp, limitVoucherUser, limitAuthIp, requireRegion, env, now, clientIp, isTest, prod, bearer }),
    ...createAdminRoutes({ svc, merch, merchVouchers, uploads, attachments, analytics, limitAdmin, limitAdminLogin, limitAdminLoginEmail, requireAdmin, requireCan, requireOwner, withBy, actorName, adminUserView, adminAuth, mailTemplates, mailer, env, now, clientIp, syncWorker })
  ];

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Order-Token, X-Admin-Token, X-File-Name, X-Adjustment-Id" + (env.NODE_ENV === "development" ? ", X-Region, X-Dev-Region" : ""));
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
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
      // Both spellings use exactly the same handlers and authorization rules.
      const registrationPath = /^\/api\/(?:admin\/)?registrations(?=\/|$)/.test(url.pathname);
      const legacyRegistrationPath = /^\/api\/(?:admin\/)?orders(?=\/|$)/.test(url.pathname);
      if (legacyRegistrationPath) res.setHeader("Deprecation", "true");
      if (registrationPath) url.pathname = url.pathname.replace(/^(\/api\/(?:admin\/)?)registrations(?=\/|$)/, "$1orders");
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
        let result = await handler({ req, url, m, raw, body, user, region });
        if (registrationPath && result && typeof result === "object") {
          result = { ...result };
          if (Object.hasOwn(result, "order") && !Object.hasOwn(result, "registration")) result.registration = result.order;
          if (Object.hasOwn(result, "orders") && !Object.hasOwn(result, "registrations")) result.registrations = result.orders;
        }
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
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] received ${signal}, draining connections`);
    const forceExit = setTimeout(() => {
      console.error("[shutdown] timed out waiting for connections to drain");
      process.exit(1);
    }, 15_000);
    forceExit.unref();
    app.close().then(
      () => process.exit(0),
      (e) => { console.error("[shutdown]", e?.message || e); process.exit(1); }
    );
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  app.ready.then(
    () => app.server.listen(port, host, () => console.log(`ILEAD backend listening on http://${host}:${port}`)),
    (e) => { console.error("[startup]", e?.message || e); process.exit(1); }
  );
}
