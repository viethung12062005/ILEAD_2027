import { HttpError } from "./service.js";
import { SITE, packageById, resultMailVars } from "./catalog.js";
import { mailFacts } from "./mail_facts.js";
import { MAX_UPLOAD_BYTES } from "./uploads.js";
import { renderMail, formatVnd } from "./mail_template.js";
import { can, permissionsOf, ROLE_LABEL } from "./rbac.js";
import { MARK_KINDS } from "./mail_marks.js";
import { NOT_MAILED } from "./registration-admin.js";

export function createAdminRoutes(deps) {
  const { svc, merch, merchVouchers, uploads, attachments, analytics, limitAdmin, limitAdminLogin, limitAdminLoginEmail, requireAdmin, requireCan, requireOwner, withBy, actorName, adminUserView, adminAuth, mailTemplates, mailer, env, now = () => Date.now(), clientIp, syncWorker } = deps;
  return [
    ["GET", /^\/api\/admin\/merch-orders$/, { limiter: limitAdmin }, async () => ({ ok: true, orders: await merch.list() })],
    ["POST", /^\/api\/admin\/merch-orders\/([A-Za-z0-9]+)\/confirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, order: await merch.confirm(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["GET", /^\/api\/admin\/merch-orders\/([A-Za-z0-9]+)\/proof$/, { limiter: limitAdmin }, async ({ m }) => ({ ok: true, ...(await merch.proofLink(m[1])) })],
    ["POST", /^\/api\/admin\/merch-orders\/([A-Za-z0-9]+)\/complete$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => ({ ok: true, order: await merch.complete(m[1], actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-orders\/([A-Za-z0-9]+)\/cancel$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, order: await merch.cancel(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["GET", /^\/api\/admin\/merch-combos$/, { limiter: limitAdmin }, async () => ({ ok: true, combos: await merch.combos(true) })],
    ["POST", /^\/api\/admin\/merch-combos$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => ({ ok: true, combo: await merch.comboSave(null, body, actorName(await requireAdmin(req)) || "admin") })],
    ["PATCH", /^\/api\/admin\/merch-combos\/(combo_[a-z0-9]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, combo: await merch.comboSave(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-combos\/(combo_[a-z0-9]+)\/(on|off)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => ({ ok: true, combo: await merch.comboActive(m[1], m[2] === "on", actorName(await requireAdmin(req)) || "admin") })],
    ["GET", /^\/api\/admin\/merch-campaigns$/, { limiter: limitAdmin }, async () => ({ ok: true, campaigns: await merchVouchers.adminList() })],
    ["POST", /^\/api\/admin\/merch-campaigns$/, { jsonOnly: true, limiter: limitAdmin, status: 201 }, async ({ req, body }) => ({ ok: true, campaign: await merchVouchers.adminCreate(body, actorName(await requireAdmin(req)) || "admin") })],
    ["PATCH", /^\/api\/admin\/merch-campaigns\/([A-Za-z0-9_]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, campaign: await merchVouchers.adminEdit(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-campaigns\/([A-Za-z0-9_]+)\/open$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => ({ ok: true, campaign: await merchVouchers.adminOpen(m[1], actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-campaigns\/([A-Za-z0-9_]+)\/stop$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => ({ ok: true, campaign: await merchVouchers.adminStop(m[1], actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-campaigns\/([A-Za-z0-9_]+)\/extend$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, campaign: await merchVouchers.adminExtend(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["POST", /^\/api\/admin\/merch-campaigns\/([A-Za-z0-9_]+)\/total$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => ({ ok: true, campaign: await merchVouchers.adminRaiseTotal(m[1], body, actorName(await requireAdmin(req)) || "admin") })],
    ["GET", /^\/api\/admin\/orders$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      const overdue = url.searchParams.get("overdue") === "1", vat = url.searchParams.get("vat") || undefined;
      const stage = url.searchParams.get("stage") || url.searchParams.get("status") || (overdue ? "overdue" : vat ? "paid" : "in_review");
      return { ok: true, orders: await svc.listAdminRegistrations(stage, { overdue, vat }) };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, order: await svc.getAdminRegistration(m[1]) };
    }],
    ["GET", /^\/api\/admin\/order-options$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...svc.registrationOptions() };
    }],
    ["GET", /^\/api\/admin\/finance-summary$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.financeSummary()) };
    }],
    ["GET", /^\/api\/admin\/analytics$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      return { ok: true, ...(await analytics.summary(Object.fromEntries(url.searchParams))) };
    }],
    ["GET", /^\/api\/admin\/utm-links$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      return { ok: true, links: await analytics.listLinks(Object.fromEntries(url.searchParams)) };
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
    ["GET", /^\/api\/admin\/dashboard$/, { limiter: limitAdmin }, async ({ req, url }) => {
      const a = await requireCan(req, "dashboard.view");
      const q = url.searchParams;
      return { ok: true, ...(await svc.dashboard({ money: can(a.role, "dashboard.money"), audience: q.get("audience") || "", round: q.get("round") || "" })) };
    }],
    /* The delegate target of the progress chart: { target: { people, by } }, or { target: null } to remove it. */
    ["PUT", /^\/api\/admin\/dashboard-target$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, target: await svc.setTarget(body, actorName(admin) || "admin") };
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
    /* Public registration page mode: preview (first page only) or open. Changing it is logged in app_settings_log. */
    ["GET", /^\/api\/admin\/registration-mode$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, uiMode: await svc.getUiMode() };
    }],
    ["PUT", /^\/api\/admin\/registration-mode$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.setUiMode(body?.uiMode, actorName(admin) || "admin")) };
    }],
    /* Registration rounds (backend/README.md, "Registration rounds"). Every write is logged with the admin's name in registration_round_log and audited. */
    ["GET", /^\/api\/admin\/rounds$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.listRounds()) };
    }],
    ["GET", /^\/api\/admin\/rounds\/log$/, { limiter: limitAdmin }, async ({ req, url }) => {
      await requireAdmin(req);
      return { ok: true, log: await svc.roundLog(url.searchParams.get("limit")) };
    }],
    ["PUT", /^\/api\/admin\/rounds\/([A-Za-z0-9]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, round: await svc.saveRound(m[1], body, actorName(admin) || "admin") };
    }],
    ["POST", /^\/api\/admin\/rounds\/([A-Za-z0-9]+)\/reset$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => {
      const admin = await requireAdmin(req);
      return { ok: true, round: await svc.resetRound(m[1], actorName(admin) || "admin") };
    }],
    /* Grading: who grades what (PIC), the SOP time limits and the OD group tick (backend/README.md, "Grading PIC and OD group"). */
    ["GET", /^\/api\/admin\/grading$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.getGrading()) };
    }],
    ["PUT", /^\/api\/admin\/grading$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.saveGrading(body, actorName(admin))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/pic$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.setPic(m[1], body, actorName(admin))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/od-group$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.setOdGroup(m[1], body, actorName(admin))) };
    }],
    ["GET", /^\/api\/admin\/settings$/, { limiter: limitAdmin }, async ({ req }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.getSettings()) };
    }],
    ["PUT", /^\/api\/admin\/settings$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, body }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.updateSettings(body)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/members\/([123])\/confirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...await svc.confirmMember(m[1], Number(m[2]), withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/members\/([123])\/result-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the result e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendResultMail(m[1], actorName(admin), Number(m[2]))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/confirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      const order = await svc.confirmManual(m[1], withBy(body, admin));
      return { ok: true, order, mail: NOT_MAILED };
    }],
    /* Undo a payment confirmation. No mail. */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/members\/([123])\/unconfirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...await svc.unconfirmPayment(m[1], withBy(body, admin), Number(m[2])) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/unconfirm$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...await svc.unconfirmPayment(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/approve$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.approveRegistration(m[1], body?.by ?? actorName(admin)) };
    }],
    /* Lifecycle transitions (design/LIFECYCLE_PLAN.md table b). None of them sends mail. */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/reject$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.rejectRegistration(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/unreject$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.unrejectRegistration(m[1], withBy(body, admin)) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/cancel$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.cancelRegistrationByAdmin(m[1], withBy(body, admin), { canPay: can(admin.role, "payments.manage") }) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/members\/([123])\/paid-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the payment confirmed e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendPaidMail(m[1], actorName(admin), Number(m[2]))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/paid-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the payment confirmed e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendPaidMail(m[1], actorName(admin))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/payment-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the payment e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendPaymentMail(m[1], actorName(admin))) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/payment-reminder$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the reminder e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendPaymentMail(m[1], actorName(admin), "payment_reminder")) };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/result-mail$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      if (body?.confirm !== true) throw new HttpError(400, "Confirm before sending the result e-mail.", "confirmation_required");
      return { ok: true, ...(await svc.sendResultMail(m[1], actorName(admin))) };
    }],
    /* Records a mail the OC sent by hand. Sends nothing; the permission is the one of sending that mail. */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/mail-sent$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const rule = MARK_KINDS[body?.kind];
      const admin = await requireCan(req, rule ? rule.permission : "orders.manage");
      return { ok: true, ...(await svc.markMailSent(m[1], actorName(admin), body)) };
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
      const sample = {
        ...resultMailVars(),
        ...mailFacts({ o: { package_id: "full", created_at: now(), name: "Nguyen Van A" }, pkg: packageById("full"), form: { full_name: "Nguyen Van A", entity: "Hanoi", function: "oGV" }, site: SITE }),
        hr_letter: true,
        result: m[1] === "result_fail" ? "fail" : "pass",
        name: "Nguyen Van A",
        code: "ILDSAMPLE01",
        amount: formatVnd(2500000),
        memo: "ILEAD 2027 Full Delegate Nguyen Van A Hanoi oGV",
        due_date: "2026-12-24",
        late_fine: formatVnd(500000),
        fee_policy_url: SITE.feePolicyUrlVn || (env.SITE_URL ? `${env.SITE_URL.replace(/\/+$/, "")}/fees` : ""),
        bank: env.BANK_ID || env.BANK_CODE || "",
        account: env.BANK_ACCOUNT_NO || "",
        holder: env.BANK_ACCOUNT_NAME || ""
      };
      const mail = renderMail(draft, sample, { qr: null, siteUrl: env.SITE_URL || "", templateKey: m[1], now });
      if (m[2] === "preview") {
        /* A browser cannot open cid: links, so the preview carries the pictures inline. */
        const inline = new Map(mail.images.map((i) => [i.cid, `data:${i.type};base64,${i.data.toString("base64")}`]));
        /* The group button is left out of a mail whose audience has no https link, so the preview says which one is missing. */
        const warnings = [];
        if (draft.body_html.includes("{group_url}")) {
          if (!/^https:\/\//i.test(resultMailVars().group_url)) warnings.push("No Official Delegates Group link for Vietnam delegates (vn.delegateGroupUrl): the button is left out of their mail.");
          if (!/^https:\/\//i.test(resultMailVars({ idg: true }).group_url)) warnings.push("No Official Delegates Group link for IDG delegates (idg.delegateGroupUrl, or vn.delegateGroupUrl as fallback): the button is left out of their mail.");
        }
        return { ok: true, subject: mail.subject, html: mail.html.replace(/cid:([A-Za-z0-9._-]+)/g, (_c, cid) => inline.get(cid) || "#"), warnings };
      }
      const to = typeof body?.to === "string" ? body.to.trim() : "";
      if (!/^[^\s@<>",;]{1,64}@[^\s@<>",;]{1,120}\.[A-Za-z]{2,}$/.test(to)) throw new HttpError(400, "\"to\" must be one e-mail address.", "bad_request");
      await mailer.send({ to, subject: `[TEST] ${mail.subject}`, text: mail.text, html: mail.html, images: mail.images });
      return { ok: true, sent: true, to };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/unapprove$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m }) => {
      const admin = await requireAdmin(req);
      return { ok: true, order: await svc.unapproveRegistration(m[1], actorName(admin)) };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/adjustments$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.listAdjustmentsForRegistration(m[1])) };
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
      return { ok: true, ...(await svc.registrationForAdmin(m[1])), files: await uploads.listForAdmin(m[1], false), uploadKinds: await uploads.kindsForAdmin(m[1]) };
    }],
    /* Edit window: what can be changed, then the change itself (answers, members, package, voucher, half). */
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/edit$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, ...(await svc.adminEditChoices(m[1])) };
    }],
    ["PATCH", /^\/api\/admin\/orders\/([A-Za-z0-9]+)$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await svc.adminEditRegistration(m[1], body, actorName(admin))) };
    }],
    /* Raw bytes like the delegate upload, but the admin session replaces the registration token; any registration kind is accepted. */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/files\/([a-z0-9_]+)$/, { rawBody: MAX_UPLOAD_BYTES, limiter: limitAdmin }, async ({ req, m, raw }) => {
      const admin = await requireAdmin(req);
      return { ok: true, file: await uploads.attach(m[1], null, m[2], raw, req.headers["content-type"], req.headers["x-file-name"], { admin: actorName(admin) || "admin" }) };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/files$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, files: await uploads.listForAdmin(m[1]), uploadKinds: await uploads.kindsForAdmin(m[1]) };
    }],
    /* Finance documents: a link as JSON, a file as raw bytes (X-File-Name, optional X-Adjustment-Id). Adding and removing need payments.manage (rbac). */
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/attachments$/, { jsonOnly: true, limiter: limitAdmin }, async ({ req, m, body }) => {
      const admin = await requireAdmin(req);
      return { ok: true, attachment: await attachments.addLink(m[1], body, actorName(admin) || "admin") };
    }],
    ["POST", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/attachments\/([a-z_]+)$/, { rawBody: MAX_UPLOAD_BYTES, limiter: limitAdmin }, async ({ req, m, raw }) => {
      const admin = await requireAdmin(req);
      return { ok: true, attachment: await attachments.addFile(m[1], m[2], raw, req.headers["content-type"], req.headers["x-file-name"], req.headers["x-adjustment-id"], actorName(admin) || "admin") };
    }],
    ["GET", /^\/api\/admin\/orders\/([A-Za-z0-9]+)\/attachments$/, { limiter: limitAdmin }, async ({ req, m }) => {
      await requireAdmin(req);
      return { ok: true, attachments: await attachments.list(m[1]) };
    }],
    ["DELETE", /^\/api\/admin\/attachments\/([A-Za-z0-9_]+)$/, { limiter: limitAdmin }, async ({ req, m }) => {
      const admin = await requireAdmin(req);
      return { ok: true, ...(await attachments.remove(m[1], actorName(admin) || "admin")) };
    }],
  ];
}
