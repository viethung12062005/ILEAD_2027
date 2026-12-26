/* Single source of truth for prices: the same config the website uses (js/config.js).
   The server never trusts prices sent by the browser.
   Every real fee, discount, deadline and per-audience fee-policy sentence is in the PRIVATE pricing config, never in the repo:
   env PRIVATE_CONFIG_JSON (a JSON string, from Secret Manager in production) or the gitignored file backend/private-config.json
   (env PRIVATE_CONFIG_FILE may point to another file). It is handed to site-config.js as window.PRIVATE before that file runs.
   Its content is never logged and never put in an error message. See backend/private-config.example.json. */
import vm from "node:vm";
import fs from "node:fs";

/* Returns { config, source }. source is "env", "file" or "none". Throws a generic error (no content) when the JSON is unusable. */
export function loadPrivateConfig(env = process.env) {
  const raw = String(env.PRIVATE_CONFIG_JSON ?? "").trim();
  const fileUrl = env.PRIVATE_CONFIG_FILE ? null : new URL("../private-config.json", import.meta.url);
  const filePath = env.PRIVATE_CONFIG_FILE || null;
  let text = null, source = "none";
  if (raw) { text = raw; source = "env"; }
  else {
    const target = filePath || fileUrl;
    if (fs.existsSync(target)) { text = fs.readFileSync(target, "utf8"); source = "file"; }
  }
  if (text == null) return { config: null, source };
  let config;
  try { config = JSON.parse(text); } catch { throw new Error(`The private pricing config (${source}) is not valid JSON.`); }
  if (!config || typeof config !== "object" || Array.isArray(config) || !config.vn || !config.idg) {
    throw new Error(`The private pricing config (${source}) must be a JSON object with "vn" and "idg" sections.`);
  }
  return { config, source };
}

/* In the monorepo the website config sits next to the backend. When only backend/ is deployed
   (Railway), the deploy workflow copies it to backend/site-config.js, which takes priority. */
const local = new URL("../site-config.js", import.meta.url);
const file = fs.existsSync(local) ? local : new URL("../../conference-site/js/config.js", import.meta.url);
const loaded = loadPrivateConfig(process.env);
export const PRIVATE_CONFIG_PRESENT = loaded.config != null;
const ctx = { window: {}, __private: loaded.config ? JSON.stringify(loaded.config) : "" };
/* Parsed inside the context so the objects belong to the same realm as the ones site-config.js builds. */
vm.runInNewContext('if (__private) window.PRIVATE = JSON.parse(__private); __private = undefined;', ctx, { timeout: 1000 });
vm.runInNewContext(fs.readFileSync(file, "utf8"), ctx, { timeout: 1000 });
export const SITE = ctx.window.SITE;

/* Values of the result mails that come from the private config. Amounts are written like everywhere else: "1,000,000 VND". */
export const resultMailVars = ({ idg = false } = {}) => {
  const vnd = (n) => (Number(n) > 0 ? `${Number(n).toLocaleString("en-US")} VND` : "");
  const early = (SITE.packageDefs || []).find((d) => d.id === "early")?.prices || {};
  return { fee_north: vnd(early.north), fee_south: vnd(early.south), contact_url: SITE.contactUrlVn || "", oc_phone: SITE.ocPhone || "", group_url: (idg ? SITE.delegateGroupUrlIdg || SITE.delegateGroupUrlVn : SITE.delegateGroupUrlVn) || "", hr_folder_url: SITE.hrLetterFolderUrlVn || "", oc_representative: SITE.ocRepresentative || "", proof_folder_url: SITE.paymentProofFolderUrlVn || "" };
};
export const productById = (id) => SITE.products.find((p) => p.id === id);
export const dealById = (id) => SITE.promo.deals.find((d) => d.id === id);
export const packageById = (id) => SITE.packages.find((p) => p.id === id);
