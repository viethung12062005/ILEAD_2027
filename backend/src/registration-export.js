import { bad } from "./registration-validation.js";
import { stageOf, csvCell, vatRequested } from "./registration-helpers.js";

export function createExport({ db, SELECT_REGISTRATION, ADMIN_STAGES, STAGE_ALIAS = {}, stageRows, expireStale, registrationData, opsFields }) {
  async function exportRows({ stage: stageIn = "all", full = false } = {}) {
    await expireStale();
    const stage = STAGE_ALIAS[stageIn] || stageIn;
    if (stage !== "all" && !Object.hasOwn(ADMIN_STAGES, stage)) throw bad("Unknown stage filter.");
    const where = stage === "all" ? "TRUE" : ADMIN_STAGES[stage];
    const rows = stageRows((await db.query(`${SELECT_REGISTRATION} WHERE ${where} ORDER BY created_at ASC`)).rows, stage);
    const cols = ["order_code", "stage", "created_at", "paid_at", "package", "amount_vnd", "name", "email", "phone", "entity", "nation",
      "function", "role", "expected_role", "gender", "tshirt_size", "half", "food_preference", "room_arrangement", "facebook", "consent_at"];
    const tailCols = ["group_code", "member_no"];
    const payCols = ["paidMethod", "dueAt", "overdue", "latePaid", "vat_requested", "vat_attached"]; // appended after every older column, in the plain and the full export
    /* IDG answers. Visa answers and the itinerary (Vietnam time, GMT+7, as entered) are sensitive: only with full=1. */
    const idgCols = ["social_platform", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "join_fully", "join_fully_reason", "arrival_city"];
    const idgFullCols = ["needs_visa", "needs_invitation_letter", "visa_apply_place", "arrive_at", "leave_at"];
    const idgCells = (d) => idgCols.map((k) => (k === "social_platform" && d.social_platform === "Other" && d.social_platform_other ? `Other: ${d.social_platform_other}` : d[k]));
    const idgFullCells = (d) => idgFullCols.map((k) => d[k]);
    const fullCols = ["date_of_birth", "id_number", "emergency_contact", "medical"];
    const out = [full ? [...cols, ...idgCols, ...tailCols, ...fullCols, ...idgFullCols, ...payCols] : [...cols, ...idgCols, ...tailCols, ...payCols]];
    const iso = (v) => (v == null || v === "" ? "" : new Date(Number(v)).toISOString());
    const genderOf = (d) => (d.gender === "Other" && d.gender_other ? `Other: ${d.gender_other}` : d.gender);
    for (const o of rows) {
      const d = (await registrationData(o.code)) || {};
      const grp = Array.isArray(d.members) && d.members.length > 0;
      const cells = [o.code, stageOf(o), iso(o.created_at), iso(o.paid_at), o.package_id, o.amount, o.name, o.email, o.phone || d.phone,
        d.entity, d.nation, d.function || d.role, d.function ? d.role : "", d.expected_role, genderOf(d), d.tshirt_size, o.half_choice, d.food_preference, d.room_arrangement,
        d.social_link, d.consent_at, ...idgCells(d), d.group_code, grp ? 1 : ""];
      if (full) cells.push(d.date_of_birth, d.id_number, d.emergency_contact, d.medical, ...idgFullCells(d));
      const pf = opsFields(o);
      cells.push(pf.paidMethod, pf.dueAt, pf.overdue, pf.latePaid, vatRequested(d), o.vat_document_at != null);
      out.push(cells.map((x) => (x instanceof Date ? x.toISOString() : x)));
      /* A group is one registration and one amount: the other members follow as extra rows, with no amount of their own. */
      if (grp) d.members.forEach((m, i) => {
        const mc = [o.code, stageOf(o), iso(o.created_at), iso(o.paid_at), o.package_id, "", m.full_name, m.email, m.phone,
          m.entity, m.nation, m.function || m.role, m.function ? m.role : "", m.expected_role, genderOf(m), m.tshirt_size, "", m.food_preference, m.room_arrangement,
          m.social_link, d.consent_at, ...idgCells({}), d.group_code, i + 2];
        if (full) mc.push(m.date_of_birth, m.id_number, m.emergency_contact, m.medical, ...idgFullCells({}));
        mc.push("", "", "", "", "", ""); // the payment columns belong to the registration row only
        out.push(mc);
      });
    }
    return out;
  }
  async function exportCsv(opts) {
    return (await exportRows(opts)).map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  return { exportRows, exportCsv };
}
