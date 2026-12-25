/* Background worker for the one-way copy of registrations to Google Sheets (design/SHEETS_SYNC.md).

   Triggers in migration 016 append a row to sync_dirty inside every transaction that writes registrations or registrations. Every tick the
   worker checks that log; when it is not empty it rebuilds the tabs from the database and rewrites them, then deletes the log rows it
   covered. Rows added while it works stay in the log and are picked up on the next tick. A failure never touches the business
   tables; it only backs off and is shown on the admin page. Only a short error code is stored or logged, never a cell value. */

/* Two tabs, one per delegate type, one row per person: the registration columns that apply to that form first, then the free-text answers of the form. */
import { packageById } from "./catalog.js";
import { headerLabel } from "./sheetHeaders.js";
import { buildTracking, syncTracking, trackingTabNames } from "./trackingSync.js";

export const TABS = { vn: "Vietnam Registration", idg: "IDG Registration" };

const IDG_ONLY_COLS = ["social_platform", "aiesec_country", "citizenship", "lc_oe_ig", "commission", "join_fully", "join_fully_reason", "arrival_city",
  "needs_visa", "needs_invitation_letter", "visa_apply_place", "arrive_at", "leave_at",
  "discount_apply", "discount_reason", "discount_support", "discount_learning", "discount_contribution", "discount_regular_fee"];
/* Columns the organisers do not want in the Sheet. They are still read from the export (the registration code joins the answers, the member number
   marks a group member row); they are only left out of what is written. */
const HIDDEN_COLS = ["order_code", "stage", "paid_at", "group_code", "member_no", "paidMethod"];
const VN_ONLY_COLS = ["entity", "nation", "id_number", "id_issue_date", "vat_invoice", "vat_information", "expected_role", "half", "group_code", "member_no"];

const ANSWER_KEYS = {
  vn: ["why_attend", "contribution", "agenda_expectation", "tribe_expectation", "night_expectation", "organizing_expectation",
    "night_suggestion", "message", "half_transport", "logistics_needs", "arrival_departure"],
  idg: ["transport_support", "why_attend", "contribution", "agenda_expectation", "tribe_expectation", "accompany_preference", "organizing_expectation",
    "night_expectation", "night_suggestion", "message", "logistics_needs", "arrival_departure"]
};

/* RAW writes already keep a cell from being evaluated; the leading apostrophe matches the CSV export and keeps the text visibly plain. */
export const safeCell = (v) => {
  if (v == null) return "";
  const t = typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v);
  return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;
};

const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000];

export function createSyncWorker({ db, svc, client, intervalMs = 10_000, now = Date.now, log = console, siteUrl = "" }) {
  let timer = null;
  let running = false;
  let failures = 0;
  let notBefore = 0;
  /* The first run after a start is a full rewrite, so a new Sheet or a new revision fills the tabs without waiting for a change or an admin resync. */
  let forced = true;

  /* The long answers by registration code (a registration with no registration form has none). */
  async function answersByCode() {
    const res = await db.query(
      "SELECT o.code, r.data_json FROM registrations o JOIN registration_forms r ON r.registration_code = o.code"
    );
    const out = new Map();
    for (const row of res.rows) {
      let d = {};
      try { d = JSON.parse(row.data_json); } catch { /* an unreadable answer set still gets its row */ }
      out.set(row.code, d);
    }
    return out;
  }

  /* One tab per delegate type. The registration columns come from the admin export (so the Sheet and the CSV never disagree); the long answers
     follow. A group member row (member_no 2 and 3) has no answers of its own: the lead's answers stay on the lead row. */
  async function registrationTabs() {
    const [head, ...rows] = await svc.exportRows({ stage: "all", full: true });
    const answers = await answersByCode();
    const col = (name) => head.indexOf(name);
    const out = { reg: {}, table: [head, ...rows], answers };
    for (const [type, drop] of [["vn", IDG_ONLY_COLS], ["idg", VN_ONLY_COLS]]) {
      const keep = head.map((h, i) => (drop.includes(h) || HIDDEN_COLS.includes(h) ? -1 : i)).filter((i) => i >= 0);
      const mine = rows.filter((r) => (packageById(r[col("package")])?.delegateType === "idg") === (type === "idg"));
      const cells = mine.map((r) => {
        const member = Number(r[col("member_no")]) >= 2;
        const d = member ? {} : answers.get(r[0]) || {};
        return [...keep.map((i) => r[i]), ...ANSWER_KEYS[type].map((k) => d[k])];
      });
      const headRow = [...keep.map((i) => head[i]), ...ANSWER_KEYS[type]].map((k) => headerLabel(type, k));
      out[type] = [headRow, ...cells];
      /* The same rows with their registration code and member position, for the per-round tabs (cells are made safe there). */
      out.reg[type] = { head: headRow, rows: cells.map((r) => r.map(safeCell)), meta: mine.map((r) => ({ code: r[0], position: Math.max(1, Number(r[col("member_no")]) || 1) })) };
    }
    return out;
  }

  /* Returns "idle" | "synced" | "skipped" | "failed". */
  async function runOnce() {
    if (running) return "skipped";
    running = true;
    const lockConn = await db.pool.connect();
    try {
      const lock = await lockConn.query("SELECT pg_try_advisory_lock(hashtext('ilead:sheets-sync:' || current_schema())) AS ok");
      if (!lock.rows[0].ok) return "skipped"; // another instance is syncing
      if (now() < notBefore && !forced) return "skipped";
      const dirty = await db.query("SELECT max(id) AS last FROM sync_dirty");
      const last = dirty.rows[0].last;
      if (last == null && !forced) return "idle";
      forced = false;
      try {
        await db.query("UPDATE sync_status SET last_attempt_at = now() WHERE id = 1");
        const tabs = await registrationTabs();
        const vn = tabs.vn.map((r) => r.map(safeCell));
        const idg = tabs.idg.map((r) => r.map(safeCell));
        /* A package tab follows from the configured packages and from the package ids the registrations hold. */
        const packageCol = tabs.table[0].indexOf("package");
        const packageIds = tabs.table.slice(1).map((r) => r[packageCol]);
        const taken = Object.values(TABS);
        const names = trackingTabNames(packageIds, taken);
        const existing = await client.ensureTabs([...taken, ...names]);
        await client.replaceTab(TABS.vn, vn);
        await client.replaceTab(TABS.idg, idg);
        /* The tracking tabs (README "Delegate Tracking Tool"). They are written after the two registration tabs, so those never wait for them. */
        await syncTracking({ client, existing, names,
          build: (goals) => buildTracking({ db, reg: tabs.reg, table: tabs.table, answers: tabs.answers, now: now(), siteUrl, goals, packageIds, taken, log }) });
        if (last != null) await db.query("DELETE FROM sync_dirty WHERE id <= $1", [last]);
        await db.query(
          "UPDATE sync_status SET last_ok_at = now(), last_error = NULL, failures = 0, orders_rows = $1, answers_rows = $1 WHERE id = 1",
          [Math.max(0, vn.length - 1 + idg.length - 1)]
        );
        failures = 0;
        notBefore = 0;
        return "synced";
      } catch (e) {
        failures += 1;
        const code = String(e?.code && /^[a-z0-9_]+$/.test(e.code) ? e.code : "sync_error").slice(0, 60);
        notBefore = now() + BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)];
        await db.query("UPDATE sync_status SET last_error = $1, failures = $2 WHERE id = 1", [code, failures]).catch(() => {});
        log.error("[sheets_sync]", code);
        return "failed";
      }
    } finally {
      try { await lockConn.query("SELECT pg_advisory_unlock(hashtext('ilead:sheets-sync:' || current_schema()))"); } catch { /* released with the connection */ }
      lockConn.release();
      running = false;
    }
  }

  const tick = () => runOnce().catch((e) => log.error("[sheets_sync]", e?.code || "sync_error"));

  return {
    runOnce,
    start() { if (!timer) { timer = setInterval(tick, intervalMs); timer.unref?.(); tick(); } },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
    /* Admin "full resync": rewrite every tab on the next run, even when nothing changed and even during a backoff. */
    async resync() { forced = true; notBefore = 0; return runOnce(); },
    async status() {
      const r = (await db.query("SELECT * FROM sync_status WHERE id = 1")).rows[0];
      const pending = Number((await db.query("SELECT count(*) AS n FROM sync_dirty")).rows[0].n);
      return {
        ok: true,
        lastOkAt: r.last_ok_at ? new Date(r.last_ok_at).toISOString() : null,
        lastAttemptAt: r.last_attempt_at ? new Date(r.last_attempt_at).toISOString() : null,
        lastError: r.last_error,
        failures: r.failures,
        pendingChanges: pending,
        orders: r.orders_rows,
        answers: r.answers_rows
      };
    }
  };
}
