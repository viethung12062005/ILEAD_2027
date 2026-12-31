import { HttpError, normEmail } from "./service.js";
import { resolveRegion } from "./region.js";
import { MAX_UPLOAD_BYTES } from "./uploads.js";
import { SITE } from "./catalog.js";

export function createPublicRoutes(deps) {
  const { svc, merch, merchVouchers, uploads, analytics, limitLookup, limitRegistration, limitCheck, limitTrack, limitUpload, limitDocsAccess, limitAuthIp, limitVoucherIp, limitVoucherUser, requireRegion, env, now, clientIp, isTest, prod, bearer } = deps;
  return [
    ["GET", /^\/api\/health$/, {}, async () => ({ ok: true })],
    ["GET", /^\/api\/slots$/, { limiter: limitLookup }, async () => ({ ok: true, slots: await svc.slots() })],
    ["GET", /^\/api\/rounds$/, { limiter: limitLookup, region: true }, async ({ region }) => ({ ok: true, ...(await svc.roundsStatus(region)) })],
    ["GET", /^\/api\/registration\/config$/, { limiter: limitLookup, region: true }, async ({ region }) => ({ ok: true, ...(await svc.registrationConfig(region)) })],
    ["POST", /^\/api\/quote$/, { jsonOnly: true, limiter: limitLookup, region: true }, async ({ body, region }) => ({ ok: true, ...(await svc.quote(body, region)) })],
    ["POST", /^\/api\/orders$/, { auth: true, jsonOnly: true, limiter: limitRegistration }, async ({ req, body, user }) => {
      if (body?.kind === "merch") throw new HttpError(400, "Merch orders use /api/merch/orders.", "bad_request");
      if (user && body?.customer?.email && normEmail(body.customer.email) !== user) {
        throw new HttpError(403, "E-mail does not match your account.", "forbidden");
      }
      return { ok: true, ...(await svc.createRegistration(body, requireRegion(req))) };
    }],
    /* Pre-check of the Personal Information step: field errors only. Its own limit, so it never spends the order budget. */
    ["POST", /^\/api\/orders\/check$/, { jsonOnly: true, limiter: limitCheck }, async ({ req, body }) => ({
      ok: true, ...(await svc.checkPersonal(body, requireRegion(req)))
    })],
    /* The onsite app sells and hands over by this list. It says what exists, not whether the shop is open. */
    ["GET", /^\/api\/merch\/catalog$/, { limiter: limitLookup }, async () => ({
      /* Combos are the store's own section: no active combo, or a read that fails, means an empty list and the store hides the section. */
      ok: true, sizes: SITE.sizes, combos: await merch.combos(false).catch(() => []), products: SITE.products.map(({ id, name, price, type, sizes, sizeExtra, image, blurb, tag }) => ({ id, name, price, type, sizes: type === "sizes" ? (sizes ?? SITE.sizes) : undefined, sizeExtra, image: image ?? null, blurb: blurb ?? "", tag: tag ?? "" }))
    })],
    ["POST", /^\/api\/merch\/orders$/, { auth: true, jsonOnly: true, limiter: limitRegistration }, async ({ body, user }) => {
      if (user && body?.customer?.email && normEmail(body.customer.email) !== user) throw new HttpError(403, "E-mail does not match your account.", "forbidden");
      return { ok: true, ...(await merch.create(body, { user })) };
    }],
    ["POST", /^\/api\/merch\/vouchers\/check$/, { jsonOnly: true, limiter: limitCheck }, async ({ body }) => ({ ok: true, ...(await merch.voucherRule(body?.code)) })],
    /* Raw bytes like the registration files: Content-Type is the file's type; X-Order-Token is the order's poll token. */
    ["POST", /^\/api\/merch\/orders\/([A-Za-z0-9]+)\/proof$/, { rawBody: 5 * 1024 * 1024, limiter: limitUpload }, async ({ req, m, raw }) => ({
      ok: true, order: await merch.proof(m[1], req.headers["x-order-token"], raw, req.headers["content-type"])
    })],
    ["GET", /^\/api\/merch\/orders\/([A-Za-z0-9]+)\/status$/, { limiter: limitLookup }, async ({ req, m }) => ({ ok: true, order: await merch.status(m[1], req.headers["x-order-token"]) })],
    ["GET", /^\/api\/merch\/campaigns$/, { auth: true, limiter: limitVoucherIp }, async ({ user }) => {
      if (user) limitVoucherUser(user); /* without a session the answer has no voucher of anyone */
      return { ok: true, ...(await merchVouchers.publicCampaigns(user)) };
    }],
    ["POST", /^\/api\/merch\/campaigns\/([A-Za-z0-9_]+)\/claim$/, { auth: true, jsonOnly: true, limiter: limitVoucherIp }, async ({ m, user }) => {
      if (!user) throw new HttpError(401, "Sign in required.", "unauthorized");
      limitVoucherUser(`claim:${user}`); /* own budget: refreshing the page must not block a claim */
      return { ok: true, ...(await merchVouchers.claim(m[1], user)) };
    }],
    /* Visit counter: the country is trusted only when the Pages Function signed the request (same signature as the audience split). Nothing identifying is stored. */
    ["POST", /^\/api\/track$/, { jsonOnly: true, limiter: limitTrack }, async ({ req, body }) => {
      const signed = resolveRegion(req, env, now());
      const country = signed ? String(req.headers["x-visitor-country"] || "") : "";
      return analytics.record(body, { country, ip: clientIp(req), ua: String(req.headers["user-agent"] || "") });
    }],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/registration$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true, ...(await svc.registrationForOwner(m[1], req.headers["x-order-token"]))
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/payment$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true, ...(await svc.paymentDetails(m[1], req.headers["x-order-token"]))
    })],
    /* Raw bytes, not JSON: Content-Type is the file's type; X-Order-Token proves the registration is yours. kind = id_front | id_back | id_photo */
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/files\/([a-z0-9_]+)$/, { rawBody: MAX_UPLOAD_BYTES, limiter: limitUpload }, async ({ req, m, raw }) => ({
      ok: true,
      file: await uploads.attach(m[1], req.headers["x-order-token"], m[2], raw, req.headers["content-type"], req.headers["x-file-name"])
    })],
    /* "Add documents": the registration e-mail proves the registration and returns a one-hour upload ticket; the ticket (or the poll token) in X-Order-Token
       opens the checklist of what is still missing and the upload route above. Same 404 for a wrong code or e-mail; tight per-IP limit. */
    ["POST", /^\/api\/orders\/([A-Za-z0-9]+)\/documents\/access$/, { jsonOnly: true, limiter: limitDocsAccess }, async ({ m, body }) => ({
      ok: true, ...(await svc.documentsTicket(m[1], body?.email))
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/documents$/, { limiter: limitUpload }, async ({ req, m }) => (
      uploads.checklist(m[1], req.headers["x-order-token"])
    )],
    /* One path, two bodies: { registrations:[{ code, token }] } is the device registration list (audience-gated, nothing but the caller's own registrations);
       { code, email } is the older single guest lookup. */
    ["POST", /^\/api\/orders\/lookup$/, { jsonOnly: true, limiter: limitLookup }, async ({ req, body }) => {
      if (body && Object.hasOwn(body, "orders")) return { ok: true, orders: await svc.lookupRegistrations(body.orders, requireRegion(req)) };
      return { ok: true, order: await svc.lookupRegistration(body?.code, body?.email) };
    }],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)\/status$/, { limiter: limitLookup }, async ({ req, m }) => ({
      ok: true,
      order: await svc.pollRegistrationStatus(m[1], req.headers["x-order-token"])
    })],
    ["GET", /^\/api\/orders\/([A-Za-z0-9]+)$/, { limiter: limitLookup }, async ({ m, url }) => ({
      ok: true,
      order: await svc.lookupRegistration(m[1], url.searchParams.get("email"))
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
  ];
}
