import { readKey } from "./google-sheets.ts";

/* Reads the environment once and refuses to start with an unsafe production setup. */
export function readConfig(env = process.env) {
  const dev = env.NODE_ENV === "development";
  const databaseUrl = env.APP_DATABASE_URL || (dev ? "postgres://ilead:ilead@127.0.0.1:5433/ilead_app_dev" : "");
  if (!databaseUrl) throw new Error("APP_DATABASE_URL is required.");
  const websiteApi = env.WEBSITE_API_URL || "";
  if (!dev && !websiteApi) throw new Error("WEBSITE_API_URL is required: OC sign-in is checked by the website backend.");
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env;
  /* Without keys the app still works; phones then get news only while the app is open. */
  const vapid = publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
  /* A spreadsheet of its own, shared with the service account. Without it the app works on its own. */
  const { APP_SHEET_ID: sheetId, GOOGLE_SHEETS_SA_KEY_JSON: sheetKey } = env;
  if (!sheetId !== !sheetKey) throw new Error("Set both APP_SHEET_ID and GOOGLE_SHEETS_SA_KEY_JSON, or neither.");
  return {
    /* Development: a folder of CSV files instead of a spreadsheet. */
    sheetDir: env.NODE_ENV === "development" ? env.APP_SHEET_DIR || null : null,
    sheet: sheetId && sheetKey ? { id: sheetId, account: readKey(sheetKey) } : null,
    vapid, dev, databaseUrl, websiteApi,
    sourceSchema: env.SOURCE_SCHEMA || "public",
    port: Number(env.PORT) || 8090,
    webDir: env.WEB_DIR || "",
    appVersion: env.APP_VERSION || "dev",
    minVersion: env.MIN_APP_VERSION || ""
  };
}
