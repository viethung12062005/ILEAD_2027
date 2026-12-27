/* Keeps the app usable without signal. Personal answers are never cached here; the app keeps its own copy and clears it on sign-out. */
/* The build replaces this line with the version and every built file (vite.config.ts). */
const BUILD = { id: "dev", files: [] };
const CACHE = `il27-${BUILD.id}`;

/* A saved file is found by its address alone. With a Vary header of the server or a proxy, the same file asked for by a script tag would count as missing. */
const ANY = { ignoreVary: true };
/* A page of the network in place of a file is not the file. */
const good = (r) => r.ok && !r.redirected && !(r.headers.get("content-type") || "").includes("text/html");
/* One file into the new cache. What an earlier try or version already holds is not loaded again. */
const take = async (cache, older, f) => {
  if (await cache.match(f, ANY)) return;
  /* A name under /assets/ contains a hash of its content. Other files may have changed under the same name. */
  if (f.startsWith("/assets/")) for (const n of older) {
    const hit = await (await caches.open(n)).match(f, ANY);
    if (hit && good(hit)) return cache.put(f, hit);
  }
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(new Request(f, { cache: "no-cache" }));
      if (!good(r)) throw new Error("file");
      return await cache.put(f, r);
    } catch (e) {
      if (n === 3) throw e;
      await new Promise((ok) => setTimeout(ok, n * 1000 * Math.random()));
    }
  }
};
/* One cache per version, filled completely before the version can take over. */
const fill = async () => {
  const cache = await caches.open(CACHE), page = await fetch("/", { cache: "no-store" });
  if (!page.ok) throw new Error("shell");
  /* In the middle of a release the page may come from another build: try again later. */
  const named = (await page.clone().text()).match(/\/assets\/[\w.-]+/g) || [];
  if (BUILD.files.length && (!named.length || named.some((f) => !BUILD.files.includes(f)))) throw new Error("version");
  const older = (await caches.keys()).filter((n) => n.startsWith("il27-") && n !== CACHE), queue = [...(BUILD.files.length ? BUILD.files : named)];
  /* Four at a time. After a lost file the others under way are still kept for the next try. */
  let lost = null;
  const work = async () => { while (!lost && queue.length) await take(cache, older, queue.shift()).catch((e) => { lost = e; }); };
  await Promise.all([work(), work(), work(), work()]);
  if (lost) throw lost;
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
    e.respondWith(own().then((c) => c.match("/", ANY)).then((hit) => hit || fetch(e.request)));
    return;
  }
  if (/^\/(assets|art|fonts)\/|\.(png|webmanifest)$/.test(url.pathname)) {
    e.respondWith(own().then(async (c) => (await c.match(e.request, ANY)) || (await caches.match(e.request, ANY)) || fetch(e.request).then(async (r) => { if (r.ok) await c.put(e.request, r.clone()); return r; })));
  }
});

self.addEventListener("push", (e) => {
  const m = e.data ? e.data.json() : {};
  /* A reminder that replaces an older one still makes itself heard. */
  e.waitUntil(self.registration.showNotification(m.title || "ILEAD 2027", { body: m.body || "", icon: "/icon-192.png", badge: "/icon-192.png", tag: m.tag, renotify: Boolean(m.tag), data: { link: m.link } }));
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
