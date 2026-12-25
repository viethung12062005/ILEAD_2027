/* Health for the proxy and the release controller, and error reports from phones. */
import type { Db } from "../platform/db.ts";
import { limiter } from "../platform/auth.ts";
import { logError } from "../platform/log.ts";
import { bad, route, text, type Route } from "../platform/http.ts";

const KINDS = ["error", "rejection", "chunk"];
const FIELDS = ["version", "kind", "message", "where"];

/* Removes what could point to a person: addresses, tokens and ids, query strings, long numbers and quoted input. */
export const scrub = (v: string): string => v
  .replace(/[^\s<>()"',;:/?#=&]+(@|%40)[^\s<>()"',;:/?#=&]+/gi, "[email]")
  .replace(/[?#][^\s:)'"]*/g, "")
  .replace(/"[^"]*"/g, "\"…\"")
  .replace(/(?<![\w+=-])(?=[\w+=-]*\d)[\w+=-]{20,}/g, "[token]")
  .replace(/[\w+=-]{32,}/g, "[token]")
  .replace(/\+?\d[\d ().-]{7,}\d/g, "[number]")
  .replace(/[\u0000-\u001f\u007f]+/g, " ");

export function releaseRoutes(db: Db, version: string, limits = { perIp: 1500, total: 4000 }): Route[] {
  /* The whole venue can share one address: 300 phones with 5 reports each must fit. */
  const perIp = limiter(limits.perIp, 10 * 60_000), total = limiter(limits.total, 10 * 60_000);
  const report = route("POST", "/client-errors", async (r) => {
    perIp(r.ip);
    total("all");
    if (Object.keys(r.body).some((k) => !FIELDS.includes(k))) throw bad("Unknown field.");
    const kind = text(r.body.kind, "kind", 20), from = text(r.body.version, "version", 64), message = text(r.body.message, "message", 300), where = text(r.body.where, "where", 200, 0);
    if (!KINDS.includes(kind) || !/^[\w.+-]+$/.test(from)) throw bad("Unknown kind or version.");
    console.error(JSON.stringify({ level: "error", event: "client_error", version: from, serverVersion: version, kind, message: scrub(message), where: scrub(where) }));
    return { status: 204 };
  });
  return [
    route("GET", "/health", async () => ({ body: { ok: true, version } })),
    route("GET", "/ready", async () => {
      try { await db.query("SELECT 1"); } catch (e) { logError("not_ready", e, { version }); return { status: 503, body: { ok: false, version } }; }
      return { body: { ok: true, version } };
    }),
    { ...report, maxBody: 4096 }
  ];
}
