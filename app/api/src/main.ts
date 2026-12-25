import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { readConfig } from "./platform/config.ts";
import { createDb, migrate } from "./platform/db.ts";
import { websiteLogin } from "./platform/website.ts";
import { shutdown } from "./platform/http.ts";
import { loadStatic } from "./platform/static.ts";
import { startJobs } from "./modules/jobs.ts";
import { createSheetsClient } from "./platform/google-sheets.ts";
import { createFolderSheets } from "./platform/folder-sheets.ts";
import { createSheetSync } from "./modules/sheets.ts";
import { createMail } from "./platform/mail.ts";
import { createPush } from "./platform/push.ts";

const cfg = readConfig();
const db = createDb(cfg.databaseUrl, "app", cfg.sourceSchema);
await migrate(db, fileURLToPath(new URL("../migrations", import.meta.url)));

const web = cfg.webDir ? await loadStatic(cfg.webDir, { secure: !cfg.dev }) : undefined;

const book = cfg.sheet ? createSheetsClient(cfg.sheet.id, cfg.sheet.account) : cfg.sheetDir ? createFolderSheets(cfg.sheetDir) : null;
const sheets = book && createSheetSync(db, book);

const mail = createMail(process.env);
/* The app runs without these parts, so say clearly at start which ones are off. */
if (!cfg.dev) for (const [part, on] of [["sign-in codes by e-mail (the desk can still give codes)", mail], ["notifications on locked phones", cfg.vapid], ["Google Sheets", sheets], ["transfer QR at the merchandise desk", process.env.MERCH_ACCOUNT_NO]] as const)
  if (!on) console.warn(`[config] Off: ${part}.`);

const server = createApp({
  sheets,
  web, appVersion: cfg.appVersion, minVersion: cfg.minVersion,
  db, secureCookie: !cfg.dev, demoClock: cfg.dev, vapid: cfg.vapid,
  sendCode: async (email, code) => {
    if (mail) return mail(email, code);
    if (!cfg.dev) throw new Error("No mail transport is configured.");
    console.log(`[dev] sign-in code for ${email}: ${code}`);
  },
  checkOc: cfg.websiteApi ? websiteLogin(cfg.websiteApi)
    : async (user, password) => (user === "oc" && password === "demo-only" ? { name: "Demo OC", role: "owner" } : null)
});
server.listen(cfg.port, () => console.log(`App API on http://localhost:${cfg.port}${cfg.dev ? " (development: demo clock and demo OC login are on)" : ""}`));
/* Scheduled messages, reminders and the participant sync. In development the job clock is the real one, not the demo clock. */
const stopJobs = startJobs(db, createPush(db, cfg.vapid), Date.now, sheets);
let stopping = false;
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => {
  if (stopping) return;
  stopping = true;
  stopJobs();
  setTimeout(() => process.exit(1), 17_000).unref();
  shutdown(server, () => void db.close().finally(() => process.exit(0)));
});
