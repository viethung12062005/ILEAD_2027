/* Serves the built web app from memory with immutable caching, ETag/304, SPA fallback and page security headers. */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";

export type StaticHandler = (req: http.IncomingMessage, res: http.ServerResponse, rawPath: string, pathname: string) => boolean;

interface Entry {
  body: Buffer;
  type: string;
  etag: string;
  cacheControl: string;
  isPage: boolean;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8"
};

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'";

function cacheControlFor(urlPath: string, ext: string): string {
  if (urlPath.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (ext === ".html" || urlPath === "/sw.js" || ext === ".webmanifest") return "no-cache";
  return "public, max-age=86400";
}

function hasTraversal(rawPath: string, pathname: string): boolean {
  const rawOnly = rawPath.split("?", 1)[0];
  if (rawOnly.includes("\\") || /%5c/i.test(rawOnly) || /%2e/i.test(rawOnly) || /(^|\/)\.\.(\/|$)/.test(rawOnly)) return true;
  if (pathname.includes("\\") || pathname.includes("\0") || /(^|\/)\.\.(\/|$)/.test(pathname)) return true;
  return false;
}

async function walk(root: string, rel: string, out: Map<string, Entry>): Promise<void> {
  const dir = rel ? path.join(root, rel) : root;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(root, childRel, out);
    else if (e.isFile()) {
      const urlPath = `/${childRel}`;
      const body = await fs.readFile(path.join(root, childRel));
      const ext = path.extname(e.name).toLowerCase();
      const etag = `"${crypto.createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`;
      out.set(urlPath, {
        body,
        type: TYPES[ext] ?? "application/octet-stream",
        etag,
        cacheControl: cacheControlFor(urlPath, ext),
        isPage: ext === ".html"
      });
    }
  }
}

export async function loadStatic(dir: string, opts: { secure: boolean }): Promise<StaticHandler> {
  const root = path.resolve(dir);
  const files = new Map<string, Entry>();
  await walk(root, "", files);

  return (req, res, rawPath, pathname) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" }).end("Method not allowed.");
      return true;
    }
    if (hasTraversal(rawPath, pathname)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found.");
      return true;
    }

    let entry: Entry | undefined;
    if (pathname === "/") entry = files.get("/index.html");
    else if (files.has(pathname)) entry = files.get(pathname);
    else if (!path.posix.basename(pathname).includes(".")) entry = files.get("/index.html");

    if (!entry) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found.");
      return true;
    }

    res.setHeader("Content-Type", entry.type);
    res.setHeader("Cache-Control", entry.cacheControl);
    res.setHeader("ETag", entry.etag);
    if (entry.isPage) {
      res.setHeader("Content-Security-Policy", CSP);
      res.setHeader("Referrer-Policy", "same-origin");
      res.setHeader("Permissions-Policy", "camera=(self)");
      res.setHeader("X-Robots-Tag", "noindex");
      if (opts.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }

    if (req.headers["if-none-match"]?.replace(/^W\//, "") === entry.etag) {
      res.writeHead(304).end();
      return true;
    }

    res.setHeader("Content-Length", String(entry.body.length));
    if (req.method === "HEAD") res.writeHead(200).end();
    else res.writeHead(200).end(entry.body);
    return true;
  };
}
