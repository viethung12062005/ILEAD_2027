/* Single source of truth for prices: the same config the website uses (js/config.js).
   The server never trusts prices sent by the browser. */
import vm from "node:vm";
import fs from "node:fs";

/* In the monorepo the website config sits next to the backend. When only backend/ is deployed
   (Railway), the deploy workflow copies it to backend/site-config.js, which takes priority. */
const local = new URL("../site-config.js", import.meta.url);
const file = fs.existsSync(local) ? local : new URL("../../conference-site/js/config.js", import.meta.url);
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(file, "utf8"), ctx, { timeout: 1000 });
export const SITE = ctx.window.SITE;

export const productById = (id) => SITE.products.find((p) => p.id === id);
export const dealById = (id) => SITE.promo.deals.find((d) => d.id === id);
export const packageById = (id) => SITE.packages.find((p) => p.id === id);
