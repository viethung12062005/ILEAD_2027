/* Background worker for the one-way copy of registrations to Google Sheets (design/SHEETS_SYNC.md).

   Triggers in migration 016 append a row to sync_dirty inside every transaction that writes orders or registrations. Every tick the
   worker checks that log; when it is not empty it rebuilds the tabs from the database and rewrites them, then deletes the log rows it
   covered. Rows added while it works stay in the log and are picked up on the next tick. A failure never touches the business
   tables; it only backs off and is shown on the admin page. Only a short error code is stored or logged, never a cell value. */

export const TABS = { orders: "Orders", answers: "Answers" };

const ANSWER_KEYS = ["why_attend", "contribution", "agenda_expectation", "tribe_expectation", "night_expectation", "organizing_expectation",
  "night_suggestion", "message", "vat_invoice", "vat_information"];

/* RAW writes already keep a cell from being evaluated; the leading apostrophe matches the CSV export and keeps the text visibly plain. */
export const safeCell = (v) => {
  if (v == null) return "";
  const t = typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v);
  return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;
};

const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000];

export function createSyncWorker({ db, svc, client, intervalMs = 10_000, now = Date.now, log = console }) {
  let timer = null;
  let running = false;
  let failures = 0;
  let notBefore = 0;
  /* The first run after a start is a full rewrite, so a new Sheet or a new revision fills the tabs without waiting for a change or an admin resync. */
  let forced = true;

  async function answersRows() {
    const res = await db.query(
      "SELECT o.code, o.created_at, r.data_json FROM orders o JOIN registrations r ON r.order_code = o.code WHERE o.kind='registration' ORDER BY o.created_at ASC"
    );
    const out = [["order_code", "created_at", ...ANSWER_KEYS]];
    for (const row of res.rows) {
      let d = {};
      try { d = JSON.parse(row.data_json); } catch { /* an unreadable answer set still gets its row */ }
      out.push([row.code, new Date(Number(row.created_at)).toISOString(), ...ANSWER_KEYS.map((k) => d[k])]);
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
        const orders = (await svc.exportRows({ stage: "all", full: true })).map((r) => r.map(safeCell));
        const answers = (await answersRows()).map((r) => r.map(safeCell));
        await client.ensureTabs([TABS.orders, TABS.answers]);
        await client.replaceTab(TABS.orders, orders);
        await client.replaceTab(TABS.answers, answers);
        if (last != null) await db.query("DELETE FROM sync_dirty WHERE id <= $1", [last]);
        await db.query(
          "UPDATE sync_status SET last_ok_at = now(), last_error = NULL, failures = 0, orders_rows = $1, answers_rows = $2 WHERE id = 1",
          [Math.max(0, orders.length - 1), Math.max(0, answers.length - 1)]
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
