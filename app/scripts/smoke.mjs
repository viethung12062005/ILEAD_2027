#!/usr/bin/env node
/**
 * Smoke test for the ILEAD 2027 onsite app (container or live URL).
 * Usage:
 *   node app/scripts/smoke.mjs <base-url> [--version <expected>] [--ring <canary|stable>] [--retries 3]
 *
 * Verifies:
 *   1. GET / -> 200 HTML, X-Content-Type-Options: nosniff, references a hashed /assets/ file
 *   2. GET /sw.js -> 200 JS, Cache-Control prevents immutable caching (no-cache / no-store / max-age=0)
 *   3. GET /assets/<hashed> -> 200 non-empty, Cache-Control has max-age / immutable
 *   4. GET /api/app/health -> 200 JSON { ok: true, version }, matches --version if given, nosniff + no-store
 *   5. GET /api/app/ready -> 200 JSON { ok: true }
 *   6. GET /api/app/bootstrap -> 401 when unauthenticated
 */
import assert from "node:assert/strict";

function parseArgs(argv) {
  let base = "";
  let version = "";
  let ring = "";
  let retries = 3;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--version" && argv[i + 1]) {
      version = argv[++i];
    } else if (a === "--ring" && argv[i + 1]) {
      ring = argv[++i];
    } else if (a === "--retries" && argv[i + 1]) {
      retries = Number(argv[++i]) || 3;
    } else if (!a.startsWith("--") && !base) {
      base = a.replace(/\/+$/, "");
    }
  }
  if (!base) {
    console.error("Usage: smoke.mjs <base-url> [--version <ver>] [--ring <canary|stable>]");
    process.exit(2);
  }
  return { base, version, ring, retries };
}

async function fetchWithRetry(url, headers, retries) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastErr;
}

async function main() {
  const { base, version, ring, retries } = parseArgs(process.argv.slice(2));
  const headers = ring ? { Cookie: `il_ring=${ring}` } : {};

  // 1. Page (/)
  const pageRes = await fetchWithRetry(`${base}/`, headers, retries);
  assert.equal(pageRes.status, 200, `GET / expected 200, got ${pageRes.status}`);
  const pageCt = pageRes.headers.get("content-type") || "";
  assert.match(pageCt, /text\/html/i, `GET / content-type expected text/html, got ${pageCt}`);
  const pageNosniff = pageRes.headers.get("x-content-type-options") || "";
  assert.equal(pageNosniff.toLowerCase(), "nosniff", `GET / missing X-Content-Type-Options: nosniff`);
  const html = await pageRes.text();
  const assetMatch = html.match(/(?:src|href)=["'](\/assets\/[^"']+)["']/);
  assert.ok(assetMatch, "GET / HTML did not reference any /assets/* hashed file");
  const assetPath = assetMatch[1];

  // 2. Service worker (/sw.js)
  const swRes = await fetchWithRetry(`${base}/sw.js`, headers, retries);
  assert.equal(swRes.status, 200, `GET /sw.js expected 200, got ${swRes.status}`);
  const swCt = swRes.headers.get("content-type") || "";
  assert.match(swCt, /javascript/i, `GET /sw.js content-type expected javascript, got ${swCt}`);
  const swCc = (swRes.headers.get("cache-control") || "").toLowerCase();
  assert.ok(
    swCc.includes("no-cache") || swCc.includes("no-store") || swCc.includes("max-age=0"),
    `GET /sw.js Cache-Control must not cache long-term, got "${swCc}"`
  );
  const swBody = await swRes.text();
  assert.ok(swBody.length > 0, "GET /sw.js body is empty");

  // 3. Hashed asset (/assets/...)
  const assetRes = await fetchWithRetry(`${base}${assetPath}`, headers, retries);
  assert.equal(assetRes.status, 200, `GET ${assetPath} expected 200, got ${assetRes.status}`);
  const assetCc = (assetRes.headers.get("cache-control") || "").toLowerCase();
  assert.ok(
    assetCc.includes("immutable") || /max-age=\d+/.test(assetCc),
    `GET ${assetPath} Cache-Control expected immutable/max-age, got "${assetCc}"`
  );
  const assetBuf = await assetRes.arrayBuffer();
  assert.ok(assetBuf.byteLength > 0, `GET ${assetPath} body is empty`);

  // 4. Health (/api/app/health)
  const healthRes = await fetchWithRetry(`${base}/api/app/health`, headers, retries);
  assert.equal(healthRes.status, 200, `GET /api/app/health expected 200, got ${healthRes.status}`);
  assert.equal(
    (healthRes.headers.get("x-content-type-options") || "").toLowerCase(),
    "nosniff",
    "GET /api/app/health missing X-Content-Type-Options: nosniff"
  );
  assert.match(
    healthRes.headers.get("cache-control") || "",
    /no-store/i,
    "GET /api/app/health missing Cache-Control no-store"
  );
  const health = await healthRes.json();
  assert.equal(health?.ok, true, `GET /api/app/health expected ok:true, got ${JSON.stringify(health)}`);
  if (version) {
    assert.equal(
      health?.version,
      version,
      `GET /api/app/health version mismatch: expected ${version}, got ${health?.version}`
    );
  }

  // 5. Ready (/api/app/ready)
  const readyRes = await fetchWithRetry(`${base}/api/app/ready`, headers, retries);
  assert.equal(readyRes.status, 200, `GET /api/app/ready expected 200, got ${readyRes.status}`);
  const ready = await readyRes.json();
  assert.equal(ready?.ok, true, `GET /api/app/ready expected ok:true, got ${JSON.stringify(ready)}`);

  // 6. Auth guard (/api/app/bootstrap -> 401)
  const bootRes = await fetchWithRetry(`${base}/api/app/bootstrap`, headers, retries);
  assert.equal(bootRes.status, 401, `GET /api/app/bootstrap expected 401, got ${bootRes.status}`);

  console.log(
    `Smoke passed: ${base} (asset=${assetPath}, version=${health?.version ?? "n/a"}${ring ? `, ring=${ring}` : ""})`
  );
}

main().catch((err) => {
  console.error(`Smoke failed: ${err?.message || err}`);
  process.exit(1);
});
