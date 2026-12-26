import http from "node:http";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { logError } from "./log.ts";
import type { StaticHandler } from "./static.ts";

export class HttpError extends Error {
  status: number; code: string;
  constructor(status: number, message: string, code: string) { super(message); this.status = status; this.code = code; }
}
export const bad = (m: string) => new HttpError(400, m, "bad_request");

export interface Req { params: string[]; body: Record<string, unknown>; cookie: string | null; ip: string; now: number; query: URLSearchParams;
  /* Set on work that waited on a phone: the person who wrote it. */
  wrote?: string }
export interface Res {
  status?: number; body?: unknown; setCookie?: string;
  /* A file to download instead of JSON. */
  raw?: { type: string; text: string; filename: string };
  /* A JPEG for an <img>. The phone may keep it for this many seconds; 0 is never. */
  image?: { data: Buffer; seconds: number };
  /* Server-sent events: the answer stays open and the module writes to it. */
  stream?: (out: Stream) => void;
  /* Work the caller need not wait for. It runs when the answer has left; the server lets it finish before it stops. */
  after?: () => Promise<unknown>;
}
/* One event as it goes over the line. Made once, however many phones get it. */
export const frame = (event: string, data: unknown): Buffer => Buffer.from(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
export interface Stream { write(frame: Buffer): void; end(): void; onEnd(fn: () => void): void }
/* A phone that stopped reading: cut it before its unread events fill the memory. It connects again and asks for what it missed. */
const UNREAD_MAX = 64 * 1024;
const streams = new WeakMap<http.Server, Set<http.ServerResponse>>(), later = new WeakMap<http.Server, Set<Promise<unknown>>>();
export type Handler = (r: Req) => Promise<Res | unknown>;
export interface Route { method: string; path: RegExp; pattern: string; run: Handler; maxBody?: number }
export const route = (method: string, path: string, run: Handler): Route =>
  ({ method, path: new RegExp(`^/api/app${path.replace(/:\w+/g, "([\\w:.-]{1,80})")}$`), pattern: `/api/app${path}`, run });

export const COOKIE = "il_app";
const COOKIE_VALUE = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`);
const MAX_BODY = 256 * 1024;

function hasNul(v: unknown): boolean {
  if (typeof v === "string") return v.includes("\0");
  if (Array.isArray(v)) return v.some(hasNul);
  if (v && typeof v === "object") return Object.entries(v).some(([k, val]) => k.includes("\0") || hasNul(val));
  return false;
}

async function readJson(req: http.IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON.", "json_only");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, "Too large.", "too_large"); parts.push(c); }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if (hasNul(v)) throw bad("Text input contains an invalid character.");
      return v;
    }
  } catch (e) { if (e instanceof HttpError) throw e; /* reported below */ }
  throw bad("Send a JSON object.");
}

/* demoClock lets development and tests set the time with X-Demo-Now. It is never on in production (see config.ts). */
export interface ServerOptions {
  demoClock: boolean; trustProxy: boolean; version?: string;
  /* Gzip streams with small windows when the client accepts it. Off by default until edge flush is verified. */
  streamGzip?: boolean;
  /* The built web app. Everything outside /api goes to it. */
  web?: StaticHandler;
  /* Runs before every API handler; used to close what a feature flag has closed. */
  guard?(method: string, pathname: string, r: Req): Promise<void>;
}
export function createServer(routes: Route[], opts: ServerOptions): http.Server {
  const open = new Set<http.ServerResponse>(), running = new Set<Promise<unknown>>();
  /* An address without parts is found at once; the others are tried only among those with the same method and first word. */
  const fixed = new Map<string, Route>(), some = new Map<string, Route[]>();
  const first = (method: string, path: string) => `${method} ${path.split("/", 4)[3]}`;
  for (const r of routes) {
    if (!r.pattern.includes(":")) { const key = `${r.method} ${r.pattern}`; if (!fixed.has(key)) fixed.set(key, r); continue; }
    const key = first(r.method, r.pattern), list = some.get(key);
    if (list) list.push(r); else some.set(key, [r]);
  }
  const server = http.createServer(async (req, res) => {
    const given = String(req.headers["x-request-id"] || "");
    const requestId = /^[\w-]{8,64}$/.test(given) ? given : crypto.randomUUID();
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const send = (status: number, body?: unknown) => {
      if (body === undefined || status === 204) { res.writeHead(status).end(); return; }
      const text = JSON.stringify(body);
      if (req.method === "GET" && status === 200) {
        const tag = `"${crypto.createHash("sha256").update(text).digest("base64url").slice(0, 22)}"`;
        res.setHeader("ETag", tag);
        if (req.headers["if-none-match"]?.replace(/^W\//, "") === tag) { res.writeHead(304).end(); return; }
      }
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(text);
    };
    let pattern = "unmatched";
    try {
      const raw = req.url || "/";
      if (!raw.startsWith("/") || raw.startsWith("//")) throw bad("Malformed request target.");
      let url: URL;
      /* The app encodes ids such as "bus:bus-1", so routes and guards see the decoded path. Ids still allow only letters, digits, ":", "." and "-". */
      let path: string;
      try {
        url = new URL(raw, "http://app");
        path = decodeURIComponent(url.pathname);
        const decodedSearch = url.search ? decodeURIComponent(url.search) : "";
        if (path.includes("\0") || decodedSearch.includes("\0")) throw bad("Malformed request target.");
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw bad("Malformed request target.");
      }
      if (opts.web && url.pathname !== "/api" && !url.pathname.startsWith("/api/")) { pattern = "web"; opts.web(req, res, raw, url.pathname); return; }
      const hit = fixed.get(`${req.method} ${path}`) ?? some.get(first(req.method!, path))?.find((r) => r.path.test(path));
      if (!hit) throw routes.some((r) => r.path.test(path)) ? new HttpError(405, "Method not allowed.", "method") : new HttpError(404, "Not found.", "not_found");
      pattern = hit.pattern;
      const demo = opts.demoClock ? Number(req.headers["x-demo-now"]) : 0;
      const forwarded = opts.trustProxy ? String(req.headers["cf-connecting-ip"] || "") : "";
      const input: Req = {
        params: hit.path.exec(path)!.slice(1), query: url.searchParams,
        body: req.method === "GET" ? {} : await readJson(req, hit.maxBody),
        cookie: COOKIE_VALUE.exec(req.headers.cookie || "")?.[1] ?? null,
        ip: forwarded || req.socket.remoteAddress || "?", now: demo > 0 ? demo : Date.now(),
        wrote: String(req.headers["x-person"] || "") || undefined
      };
      await opts.guard?.(hit.method, path, input);
      const out = await hit.run(input) as Res;
      if (out?.setCookie) res.setHeader("Set-Cookie", out.setCookie);
      if (out?.raw) {
        /* No JSON, no ETag. Only plain ASCII goes into the header, so a name cannot add a header or close the quotes. */
        const name = out.raw.filename.replace(/[^\w. -]/g, "_").slice(0, 120) || "download";
        res.writeHead(out.status ?? 200, { "Content-Type": out.raw.type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(out.raw.text);
        return;
      }
      if (out?.image) {
        res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": out.image.data.length, "Content-Disposition": "inline",
          "Cache-Control": out.image.seconds ? `private, max-age=${out.image.seconds}` : "private, no-store", Vary: "Cookie" }).end(out.image.data);
        return;
      }
      if (out?.stream) {
        const gzip = (opts.streamGzip ?? process.env.STREAM_GZIP === "1") && /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no", ...(gzip ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" } : {}) });
        res.flushHeaders(); open.add(res); res.on("close", () => open.delete(res)); res.on("error", () => {});
        if (gzip) {
          const gz = zlib.createGzip({ windowBits: 11, memLevel: 2, level: 6, chunkSize: 1024 });
          gz.on("error", () => {}); gz.pipe(res); res.on("close", () => gz.destroy());
          out.stream({
            write(event) { if (res.writableEnded || res.destroyed || gz.destroyed) return; if (res.writableLength + gz.writableLength > UNREAD_MAX) { gz.destroy(); res.destroy(); } else { gz.write(event); gz.flush(zlib.constants.Z_SYNC_FLUSH); } },
            end: () => { if (!gz.destroyed) gz.end(); }, onEnd: (fn) => { if (res.destroyed) fn(); else res.on("close", fn); }
          });
        } else {
          out.stream({
            write(event) { if (res.writableEnded || res.destroyed) return; if (res.writableLength > UNREAD_MAX) res.destroy(); else res.write(event); },
            end: () => { res.end(); }, onEnd: (fn) => { if (res.destroyed) fn(); else res.on("close", fn); }
          });
        }
        return;
      }
      send(out?.status ?? 200, out?.body ?? { ok: true });
      if (out?.after) { const work = out.after().catch((e) => logError("after_answer_failed", e, { requestId, route: pattern })).finally(() => running.delete(work)); running.add(work); }
    } catch (e) {
      /* The rest of a body that is too large is never read, so this connection cannot carry another request. */
      if (e instanceof HttpError && e.status === 413) res.setHeader("Connection", "close");
      if (e instanceof HttpError) { send(e.status, { error: e.code, message: e.message }); return; }
      logError("request_failed", e, { requestId, method: req.method, route: pattern, version: opts.version ?? "dev" });
      if (!res.headersSent) send(500, { error: "server", message: "Something went wrong on our side. Please try again." });
      else res.end();
    }
  });
  streams.set(server, open); later.set(server, running);
  return server;
}

/* Stops taking requests and lets the running ones finish; after the grace time the rest are cut. Open streams end within a few seconds, not all together, and the phones connect to the next copy. */
export function shutdown(server: http.Server, done: () => void, graceMs = 15_000, spreadMs = 5000) {
  const idle = setInterval(() => server.closeIdleConnections(), 100);
  const force = setTimeout(() => server.closeAllConnections(), graceMs);
  const endStreams = () => { for (const res of streams.get(server) ?? []) res.end(); };
  for (const res of streams.get(server) ?? []) setTimeout(() => res.end(), Math.random() * spreadMs).unref();
  server.on("request", () => setImmediate(endStreams));
  server.close(() => { clearInterval(idle); clearTimeout(force); void Promise.all(later.get(server) ?? []).then(done); });
}

export const text = (v: unknown, field: string, max: number, min = 1): string => {
  if (typeof v === "string" && v.includes("\0")) throw bad(`"${field}" contains an invalid character.`);
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < min || s.length > max) throw bad(`"${field}" must be ${min} to ${max} characters.`);
  return s;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuid = (v: unknown, field: string): string => {
  if (typeof v !== "string" || !UUID.test(v)) throw bad(`"${field}" is not a valid id.`);
  return v.toLowerCase();
};
export const int = (v: unknown, field: string, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw bad(`"${field}" must be a whole number from ${min} to ${max}.`);
  return v;
};
