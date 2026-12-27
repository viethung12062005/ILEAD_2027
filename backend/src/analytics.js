import crypto from "node:crypto";
import { hostOf, slug } from "./analytics-words.js";
import { attributionReport } from "./attribution.js";

export { slug };

/* Visit and campaign analytics.
   Stored: counters per (day, hour, kind, page, link, country, VN/other, referrer host, utm_*), and a daily hash of the visitor for unique counts.
   Never stored: IP address, user agent, cookie ids, e-mail, anything typed in a form. A "step" event counts that a form step was reached and nothing else. */

const KINDS = ["view", "click", "order", "step"];
/* Form steps: the Vietnam form has 6 and the international form 8; the number after the last one means "registration submitted". */
const FORM_STEPS = { vn: 6, idg: 8 };
const STEP_RE = /^(vn_[0-6]|idg_[0-8])$/;
const BOT = /bot|crawl|spider|slurp|headless|preview|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http|java\//i;
const VN_OFFSET_MS = 7 * 3600 * 1000;

const str = (v) => (typeof v === "string" ? v.trim() : "");

function pathOf(v) {
  const p = str(v).split(/[?#]/)[0].replace(/[^A-Za-z0-9/_.-]/g, "").slice(0, 120);
  return p.startsWith("/") ? p : p ? `/${p}` : "/";
}

export function httpsUrl(v, { max = 500, required = false, field = "url" } = {}, HttpError) {
  const s = str(v);
  if (!s) {
    if (required) throw new HttpError(400, `"${field}" is required.`, "bad_request");
    return "";
  }
  let u;
  try { u = new URL(s); } catch { throw new HttpError(400, `"${field}" must be a full https:// link.`, "bad_request"); }
  if (u.protocol !== "https:" || s.length > max) throw new HttpError(400, `"${field}" must be a full https:// link of at most ${max} characters.`, "bad_request");
  return u.toString();
}

export function createAnalytics({ db, now, HttpError, salt }) {
  const vn = (ms) => new Date(ms + VN_OFFSET_MS);
  const dayOf = (ms) => vn(ms).toISOString().slice(0, 10);

  /* Counts one event. `ctx` carries what the server saw: the verified country (empty if unknown), the client address and agent. They are used in memory only. */
  async function record(body, ctx = {}) {
    const b = body && typeof body === "object" ? body : {};
    const kind = str(b.kind);
    if (!KINDS.includes(kind)) throw new HttpError(400, "Unknown event.", "bad_request");
    if (BOT.test(String(ctx.ua || ""))) return { ok: true, ignored: true };
    const t = now();
    const day = dayOf(t);
    const hour = vn(t).getUTCHours();
    const country = /^[A-Za-z]{2}$/.test(str(ctx.country)) ? str(ctx.country).toUpperCase() : "";
    const grp = country === "VN" ? "vn" : "other";
    /* A form step is a bare counter: no page, referrer or campaign word is kept with it. */
    if (kind === "step" && !STEP_RE.test(str(b.link))) throw new HttpError(400, "Unknown form step.", "bad_request");
    const row = kind === "step" ? { path: "", link: str(b.link), ref_host: "", utm_source: "", utm_medium: "", utm_campaign: "", utm_content: "" } : {
      path: pathOf(b.path),
      link: kind === "click" ? slug(b.link).slice(0, 40) : "",
      ref_host: hostOf(b.ref),
      utm_source: slug(b.utm?.source), utm_medium: slug(b.utm?.medium),
      utm_campaign: slug(b.utm?.campaign), utm_content: slug(b.utm?.content)
    };
    await db.query(
      `INSERT INTO track_daily (day, hour, kind, path, link, country, grp, ref_host, utm_source, utm_medium, utm_campaign, utm_content, n)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)
       ON CONFLICT (day, hour, kind, path, link, country, grp, ref_host, utm_source, utm_medium, utm_campaign, utm_content)
       DO UPDATE SET n = track_daily.n + 1`,
      [day, hour, kind, row.path, row.link, country, grp, row.ref_host, row.utm_source, row.utm_medium, row.utm_campaign, row.utm_content]
    );
    if (kind === "view" && ctx.ip) {
      const vid = crypto.createHmac("sha256", `${salt}|${day}`).update(`${ctx.ip}|${ctx.ua || ""}`).digest("hex").slice(0, 32);
      await db.query(
        "INSERT INTO track_visitors (day, vid, grp, utm_source, utm_campaign) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
        [day, vid, grp, row.utm_source, row.utm_campaign]
      );
    }
    return { ok: true };
  }

  function range(q = {}) {
    const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
    const to = ok(str(q.to)) ? str(q.to) : dayOf(now());
    const from = ok(str(q.from)) ? str(q.from) : dayOf(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000);
    if (from > to) throw new HttpError(400, "\"from\" must not be after \"to\".", "bad_request");
    if (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 366 * 86400000) throw new HttpError(400, "The range is at most 366 days.", "bad_request");
    return { from, to, group: str(q.group) === "hour" ? "hour" : "day" };
  }

  /* Every bucket of the range in order, so a period without visits shows as zeros instead of vanishing from the chart. Hours stop at the
     current Vietnam hour: the rest of today has not happened yet. */
  function buckets(from, to, group) {
    const out = [];
    const last = `${dayOf(now())} ${String(vn(now()).getUTCHours()).padStart(2, "0")}:00`;
    for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= Date.parse(`${to}T00:00:00Z`); ms += 86400000) {
      const day = new Date(ms).toISOString().slice(0, 10);
      if (group !== "hour") out.push(day);
      else for (let h = 0; h < 24; h++) {
        const t = `${day} ${String(h).padStart(2, "0")}:00`;
        if (t <= last) out.push(t);
      }
    }
    return out;
  }

  const num = (v) => Number(v) || 0;
  const split = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      const k = key(r);
      const e = m.get(k) || { vn: 0, other: 0 };
      e[r.grp] += num(r.n);
      m.set(k, e);
    }
    return m;
  };

  async function summary(q) {
    const { from, to, group } = range(q);
    const P = [from, to];
    const rows = (await db.query(
      `SELECT to_char(day,'YYYY-MM-DD') AS day, hour, kind, path, link, country, grp, ref_host, utm_source, utm_medium, utm_campaign, utm_content, n
         FROM track_daily WHERE day BETWEEN $1 AND $2`, P)).rows;
    const visitors = (await db.query(
      "SELECT to_char(day,'YYYY-MM-DD') AS day, grp, count(*)::int AS n FROM track_visitors WHERE day BETWEEN $1 AND $2 GROUP BY 1,2", P)).rows;
    const views = rows.filter((r) => r.kind === "view");
    const clicks = rows.filter((r) => r.kind === "click");
    const registrations = rows.filter((r) => r.kind === "order");
    const sum = (rs, g) => rs.filter((r) => !g || r.grp === g).reduce((s, r) => s + num(r.n), 0);

    const byBucket = split(views, (r) => (group === "hour" ? `${r.day} ${String(r.hour).padStart(2, "0")}:00` : r.day));
    const series = buckets(from, to, group).map((t) => ({ t, ...(byBucket.get(t) || { vn: 0, other: 0 }) }));
    const uniq = [...split(visitors, (r) => r.day)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([t, v]) => ({ t, ...v }));
    const top = (rs, key, limit = 15) => [...split(rs, key)].map(([k, v]) => ({ key: k, ...v, total: v.vn + v.other })).sort((a, b) => b.total - a.total).slice(0, limit);

    const campaigns = new Map();
    for (const r of rows) {
      if (r.kind === "step" || (!r.utm_source && !r.utm_campaign)) continue;
      const k = [r.utm_source, r.utm_medium, r.utm_campaign, r.utm_content].join("\u0001");
      const e = campaigns.get(k) || { source: r.utm_source, medium: r.utm_medium, campaign: r.utm_campaign, content: r.utm_content, views: 0, clicks: 0, orders: 0, vn: 0, other: 0 };
      if (r.kind === "view") { e.views += num(r.n); e[r.grp] += num(r.n); }
      else if (r.kind === "click") e.clicks += num(r.n);
      else e.orders += num(r.n);
      campaigns.set(k, e);
    }
    const reg = (await db.query("SELECT id, name, utm_source, utm_medium, utm_campaign, utm_content, drive_url, image_url, archived FROM utm_links")).rows;
    const regKey = (s, m, c, x) => [s, m, c, x].join("\u0001");
    const regMap = new Map(reg.map((r) => [regKey(r.utm_source, r.utm_medium, r.utm_campaign, r.utm_content), r]));
    const campaignRows = [...campaigns.values()].map((c) => {
      const l = regMap.get(regKey(c.source, c.medium, c.campaign, c.content));
      return { ...c, registered: !!l, linkId: l ? Number(l.id) : null, name: l?.name || "", driveUrl: l?.drive_url || "", imageUrl: l?.image_url || "" };
    }).sort((a, b) => b.views - a.views);

    const registerViews = views.filter((r) => r.path.startsWith("/register"));
    const placed = (await db.query(
      "SELECT status, attribution FROM registrations WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2", P)).rows;
    const reached = split(rows.filter((r) => r.kind === "step"), (r) => r.link);
    const steps = Object.fromEntries(Object.entries(FORM_STEPS).map(([form, n]) => [form, Array.from({ length: n + 1 }, (_, i) => {
      const e = reached.get(`${form}_${i}`);
      return e ? e.vn + e.other : 0;
    })]));

    /* The period of the same length right before this one, for "compared with". */
    const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const length = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    const B = [shift(from, -length), shift(from, -1)];
    const before = (await db.query(
      `SELECT grp, coalesce(sum(n) FILTER (WHERE kind='view'), 0)::int AS views, coalesce(sum(n) FILTER (WHERE kind='order'), 0)::int AS orders,
              coalesce(sum(n) FILTER (WHERE kind='view' AND path LIKE '/register%'), 0)::int AS register_page
         FROM track_daily WHERE day BETWEEN $1 AND $2 GROUP BY 1`, B)).rows;
    const visitorsBefore = (await db.query("SELECT grp, count(*)::int AS n FROM track_visitors WHERE day BETWEEN $1 AND $2 GROUP BY 1", B)).rows;
    const ofGroup = (rs, key) => ({ vn: num(rs.find((r) => r.grp === "vn")?.[key]), other: num(rs.find((r) => r.grp === "other")?.[key]) });

    /* Views per weekday (Monday first) and Vietnam hour. */
    const heat = { vn: Array(168).fill(0), other: Array(168).fill(0) };
    for (const r of views) heat[r.grp][((new Date(`${r.day}T00:00:00Z`).getUTCDay() + 6) % 7) * 24 + num(r.hour)] += num(r.n);

    /* One row per channel: the tagged source, else the referring site. */
    const channelOf = (r) => r.utm_source || r.ref_host || "(direct)";
    const channelOrders = split(registrations, channelOf), channelViews = split(views, channelOf);
    const none = { vn: 0, other: 0 };
    const channels = [...new Set([...channelViews.keys(), ...channelOrders.keys()])]
      .map((source) => ({ source, views: channelViews.get(source) || none, orders: channelOrders.get(source) || none }))
      .sort((a, b) => b.views.vn + b.views.other - a.views.vn - a.views.other).slice(0, 12);

    const orderDays = split(registrations, (r) => r.day);
    const marks = (await db.query(
      `SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, name FROM utm_links
        WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2 ORDER BY created_at`, P)).rows;

    return {
      range: { from, to, group },
      previous: { views: ofGroup(before, "views"), visitors: ofGroup(visitorsBefore, "n"), registerPage: ofGroup(before, "register_page"), orders: ofGroup(before, "orders") },
      orderSeries: buckets(from, to, "day").map((t) => ({ t, ...(orderDays.get(t) || none) })),
      heat, channels, linkMarks: marks,
      attribution: attributionReport(placed), steps,
      totals: {
        views: { vn: sum(views, "vn"), other: sum(views, "other") },
        visitors: { vn: visitors.filter((v) => v.grp === "vn").reduce((s, v) => s + v.n, 0), other: visitors.filter((v) => v.grp === "other").reduce((s, v) => s + v.n, 0) },
        clicks: { vn: sum(clicks, "vn"), other: sum(clicks, "other") },
        orders: { vn: sum(registrations, "vn"), other: sum(registrations, "other") }
      },
      series, visitorsByDay: uniq,
      pages: top(views, (r) => r.path),
      clicks: top(clicks, (r) => r.link),
      referrers: top(views, (r) => r.ref_host || "(direct)"),
      countries: top(views, (r) => r.country || "(unknown)"),
      campaigns: campaignRows,
      untagged: { registered: campaignRows.filter((c) => !c.registered).length },
      funnel: {
        visit: { vn: sum(views, "vn"), other: sum(views, "other") },
        registerPage: { vn: sum(registerViews, "vn"), other: sum(registerViews, "other") },
        order: { vn: sum(registrations, "vn"), other: sum(registrations, "other") }
      }
    };
  }

  /* ---------- Registry of tagged links ---------- */
  const shape = (r, stats) => ({
    id: Number(r.id), name: r.name, baseUrl: r.base_url,
    source: r.utm_source, medium: r.utm_medium, campaign: r.utm_campaign, content: r.utm_content,
    driveUrl: r.drive_url, imageUrl: r.image_url, note: r.note, archived: r.archived,
    createdBy: r.created_by, createdAt: new Date(r.created_at).getTime(),
    url: buildUrl(r.base_url, r.utm_source, r.utm_medium, r.utm_campaign, r.utm_content),
    views: num(stats?.views), clicks: num(stats?.clicks), orders: num(stats?.orders)
  });

  function buildUrl(base, source, medium, campaign, content) {
    const u = new URL(base);
    u.searchParams.set("utm_source", source);
    if (medium) u.searchParams.set("utm_medium", medium);
    u.searchParams.set("utm_campaign", campaign);
    if (content) u.searchParams.set("utm_content", content);
    return u.toString();
  }

  /* With from/to the counts cover that period (the same one as the summary); without them, all time. */
  async function listLinks(q = {}) {
    const period = q.from || q.to ? range(q) : null;
    const links = (await db.query("SELECT * FROM utm_links ORDER BY archived, created_at DESC")).rows;
    const stats = (await db.query(
      `SELECT utm_source, utm_medium, utm_campaign, utm_content,
              sum(n) FILTER (WHERE kind='view') AS views, sum(n) FILTER (WHERE kind='click') AS clicks, sum(n) FILTER (WHERE kind='order') AS orders
         FROM track_daily WHERE (utm_source <> '' OR utm_campaign <> '')${period ? " AND day BETWEEN $1 AND $2" : ""} GROUP BY 1,2,3,4`,
      period ? [period.from, period.to] : [])).rows;
    const m = new Map(stats.map((s) => [[s.utm_source, s.utm_medium, s.utm_campaign, s.utm_content].join("\u0001"), s]));
    return links.map((r) => shape(r, m.get([r.utm_source, r.utm_medium, r.utm_campaign, r.utm_content].join("\u0001"))));
  }

  function fields(b, { partial }) {
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "Send a JSON object.", "bad_request");
    const allowed = ["name", "baseUrl", "source", "medium", "campaign", "content", "driveUrl", "imageUrl", "note", "archived"];
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw new HttpError(400, `Unknown field "${k}".`, "bad_request");
    const out = {};
    const need = (k, v) => { if (!v && !partial) throw new HttpError(400, `"${k}" is required.`, "bad_request"); };
    if ("name" in b || !partial) { const v = str(b.name).slice(0, 120); need("name", v); if (v || !partial) out.name = v; }
    if ("baseUrl" in b || !partial) out.base_url = httpsUrl(b.baseUrl, { required: true, field: "baseUrl" }, HttpError);
    if ("source" in b || !partial) { const v = slug(b.source); need("source", v); out.utm_source = v; }
    if ("medium" in b) out.utm_medium = slug(b.medium);
    if ("campaign" in b || !partial) { const v = slug(b.campaign); need("campaign", v); out.utm_campaign = v; }
    if ("content" in b) out.utm_content = slug(b.content);
    if ("driveUrl" in b) out.drive_url = httpsUrl(b.driveUrl, { field: "driveUrl" }, HttpError);
    if ("imageUrl" in b) out.image_url = httpsUrl(b.imageUrl, { field: "imageUrl" }, HttpError);
    if ("note" in b) out.note = str(b.note).slice(0, 500);
    if ("archived" in b) { if (typeof b.archived !== "boolean") throw new HttpError(400, "\"archived\" must be true or false.", "bad_request"); out.archived = b.archived; }
    return out;
  }

  const dup = (e) => (e?.code === "23505" ? new HttpError(409, "A link with this source, medium, campaign and content already exists.", "duplicate") : e);

  async function createLink(body, by) {
    const f = fields(body, { partial: false });
    try {
      const r = await db.query(
        `INSERT INTO utm_links (name, base_url, utm_source, utm_medium, utm_campaign, utm_content, drive_url, image_url, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [f.name, f.base_url, f.utm_source, f.utm_medium || "", f.utm_campaign, f.utm_content || "", f.drive_url || "", f.image_url || "", f.note || "", str(by).slice(0, 80)]
      );
      return shape(r.rows[0]);
    } catch (e) { throw dup(e); }
  }

  async function updateLink(id, body) {
    const f = fields(body, { partial: true });
    const keys = Object.keys(f);
    if (!keys.length) throw new HttpError(400, "Nothing to change.", "bad_request");
    try {
      const r = await db.query(
        `UPDATE utm_links SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`,
        [Number(id), ...keys.map((k) => f[k])]
      );
      if (!r.rows[0]) throw new HttpError(404, "Link not found.", "not_found");
      return shape(r.rows[0]);
    } catch (e) { throw dup(e); }
  }

  return { record, summary, listLinks, createLink, updateLink };
}
