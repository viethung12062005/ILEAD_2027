import { ts } from "./db.js";
import { HttpError, bad } from "./registration-validation.js";
import { pkgAudience, registrationPkg, optText } from "./registration-helpers.js";

/* Cancelling: the customer's own unpaid cancel, and the cancellation request the delegate sends and the OC decides. */
export function createCancel({ db, tx, one, now, mailer, SELECT_REGISTRATION, publicRegistration, releaseHolds, registrationByPollToken, pollRegistrationStatus }) {
  /* Customer cancels a still unpaid registration: it expires at once and its promo slot is given back. */
  async function cancelRegistration(code, pollToken) {
    const o0 = await registrationByPollToken(code, pollToken);
    await tx(async (q) => {
      const o = await one(q, "SELECT code, status, items_json FROM registrations WHERE code=$1 FOR UPDATE", [o0.code]);
      if (o.status !== "PENDING") throw new HttpError(409, "Only an unpaid registration can be cancelled.", "not_cancellable");
      await q.query("UPDATE registrations SET status='EXPIRED', idg_early_slot=NULL, note='Cancelled by the customer.' WHERE code=$1", [o.code]);
      await releaseHolds(q, [o]);
    });
    return pollRegistrationStatus(code, pollToken);
  }

  /* ---------- cancellation request (the delegate asks, the OC decides) ----------
     Nothing here cancels a registration or touches money: an approval is only recorded. The OC then records the cancellation case through
     the adjustments endpoint, which is what sets registrations.cancelled_at, the fee and any refund. */
  async function requestCancel(code, pollToken, body, audience) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (k !== "reason") throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 500) throw bad("\"reason\" must be text of 1 to 500 characters.");
    const o0 = await registrationByPollToken(code, pollToken);
    const pkg = registrationPkg(o0);
    if (audience && pkg && pkgAudience(pkg) !== audience) throw new HttpError(403, "region_mismatch", "region_mismatch");
    const requestedAt = now();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_REGISTRATION} WHERE kind='registration' AND code=$1 FOR UPDATE`, [o0.code]);
      if (o.kind !== "registration") throw new HttpError(409, "Only a registration can be cancelled.", "not_registration");
      if (o.cancelled_at != null) throw new HttpError(409, "This registration is already cancelled.", "already_cancelled");
      if (o.cancel_requested_at != null && !o.cancel_request_decision) throw new HttpError(409, "A cancellation request is already waiting for the OC.", "already_requested");
      /* A declined request may be sent again: the new one replaces the old decision. */
      await q.query(
        `UPDATE registrations SET cancel_requested_at=${ts(1)}, cancel_request_reason=$3, cancel_request_decided_at=NULL, cancel_request_decision=NULL,
           cancel_request_decided_by=NULL, cancel_request_note=NULL WHERE code=$2`,
        [requestedAt, o.code, reason]
      );
    });
    try { mailer.notifyOc?.("cancel_requested", { code: o0.code }); } catch (e) { console.error("[notify_error]", e?.message || "failed"); }
    return { cancelRequestedAt: new Date(requestedAt).toISOString() };
  }

  const DECISIONS = ["approved", "declined"];
  async function decideCancel(code, body, actor) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["decision", "by", "note"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    if (!DECISIONS.includes(body.decision)) throw bad("\"decision\" must be approved or declined.");
    const by = optText(body.by, "by", 80) || actor || null, note = optText(body.note, "note", 500);
    const c = String(code || "").toUpperCase();
    await tx(async (q) => {
      const o = await one(q, `${SELECT_REGISTRATION} WHERE kind='registration' AND code=$1 FOR UPDATE`, [c]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      if (o.cancel_requested_at == null) throw new HttpError(409, "There is no cancellation request for this registration.", "no_request");
      if (o.cancel_request_decision) throw new HttpError(409, "This request was already decided.", "already_decided");
      await q.query(
        `UPDATE registrations SET cancel_request_decision=$3, cancel_request_decided_at=${ts(1)}, cancel_request_decided_by=$4, cancel_request_note=$5 WHERE code=$2`,
        [now(), o.code, body.decision, by, note]
      );
    });
    return publicRegistration(await one(db, `${SELECT_REGISTRATION} WHERE kind='registration' AND code=$1`, [c]), { admin: true, ops: true });
  }

  return { cancelRegistration, requestCancel, decideCancel };
}
