/* Keeps the app usable without signal. Personal answers are never cached here; the app keeps its own copy and clears it on sign-out. */
/* The build replaces this line with the version and every built file (vite.config.ts). */
const BUILD = { id: "dev", files: [] };
const CACHE = `il27-${BUILD.id}`;

/* One cache per version, filled completely before the version can take over. */
const fill = async () => {
  const cache = await caches.open(CACHE), page = await fetch("/", { cache: "no-store" });
  if (!page.ok) throw new Error("shell");
  /* In the middle of a release the page may come from another build: try again later. */
  const named = (await page.clone().text()).match(/\/assets\/[\w.-]+/g) || [];
  if (BUILD.files.length && named.some((f) => !BUILD.files.includes(f))) throw new Error("version");
  await cache.addAll((BUILD.files.length ? BUILD.files : named).map((f) => new Request(f, { cache: "no-cache" })));
  await cache.put("/", page);
};
/* No skipWaiting here: the open page keeps its own files until it asks (src/lib/release.ts). */
self.addEventListener("install", (e) => e.waitUntil(fill()));
self.addEventListener("message", (e) => { if (e.data?.type === "activate") void self.skipWaiting(); });
/* The earlier cache is removed only once this version is in control. */
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim().then(() => caches.keys()).then((k) => Promise.all(k.filter((n) => n.startsWith("il27-") && n !== CACHE).map((n) => caches.delete(n))))));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const own = () => caches.open(CACHE);
  if (e.request.mode === "navigate") {
    /* Addresses of the app open this version's page; files are asked from the server. */
    if (/\.\w+$/.test(url.pathname)) return;
    e.respondWith(own().then((c) => c.match("/")).then((hit) => hit || fetch(e.request)));
    return;
  }
  if (/^\/(assets|art|fonts)\/|\.(png|webmanifest)$/.test(url.pathname)) {
    e.respondWith(own().then(async (c) => (await c.match(e.request)) || (await caches.match(e.request)) || fetch(e.request).then(async (r) => { if (r.ok) await c.put(e.request, r.clone()); return r; })));
  }
});

self.addEventListener("push", (e) => {
  const m = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(m.title || "ILEAD 2027", { body: m.body || "", icon: "/icon-192.png", badge: "/icon-192.png", tag: m.tag, data: { link: m.link } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const link = String(e.notification.data?.link || "/messages"), to = link.startsWith("/") && !link.startsWith("//") ? link : "/messages";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (all) => {
    if (!all.length) return self.clients.openWindow(to);
    await all[0].focus();
    all[0].postMessage({ go: to });
  }));
});
