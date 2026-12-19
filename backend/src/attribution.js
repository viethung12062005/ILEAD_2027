/* "How they found us": the journey log a registrant agreed to attach to the registration.
   The browser sends it, so everything is treated as untrusted: only known keys are kept, strings are cut down, the size is capped,
   and anything unreadable is dropped. It never makes a registration fail. No click id value is accepted, only the platform name. */
import { hostOf, slug } from "./analytics-words.js";

const DAY = 86400000;
const MAX_TOUCHES = 10;
const MAX_AGE = 45 * DAY; // the browser keeps 30 days; the margin allows for a device clock that is off
const PLATFORMS = ["facebook", "instagram", "tiktok", "google"];
const SMALL_SAMPLE = 10;
const MAX_SOURCES = 30;

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const timeOf = (v, nowMs) => (Number.isFinite(v) && v >= nowMs - MAX_AGE && v <= nowMs + DAY ? Math.min(Math.round(v), nowMs) : null);

function touchOf(raw, nowMs) {
  if (!isObject(raw)) return null;
  const at = timeOf(raw.at, nowMs);
  if (at === null) return null;
  const t = { at };
  for (const k of ["source", "medium", "campaign", "content"]) {
    const v = slug(raw[k]);
    if (v) t[k] = v;
  }
  const ref = hostOf(raw.ref);
  if (ref) t.ref = ref;
  if (PLATFORMS.includes(raw.platform)) t.platform = raw.platform;
  return t;
}

/* The stored value, or null when the box was not ticked or nothing usable was sent. The first touch is always kept, then the newest ones. */
export function sanitizeAttribution(raw, nowMs) {
  try {
    if (!isObject(raw) || raw.consent !== true || !Array.isArray(raw.touches)) return null;
    const list = raw.touches.length > MAX_TOUCHES ? [raw.touches[0], ...raw.touches.slice(1 - MAX_TOUCHES)] : raw.touches;
    const touches = list.map((t) => touchOf(t, nowMs)).filter(Boolean).sort((a, b) => a.at - b.at);
    if (!touches.length) return null;
    const firstSeen = Math.min(timeOf(raw.firstSeen, nowMs) ?? touches[0].at, touches[0].at);
    const visits = Number.isInteger(raw.visits) ? Math.min(Math.max(raw.visits, 1), 1000) : 1;
    return { v: 1, firstSeen, visits, touches };
  } catch {
    return null;
  }
}

function refSource(host) {
  if (!host) return "";
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(host)) return "facebook";
  if (/(^|\.)instagram\.com$/.test(host)) return "instagram";
  if (/(^|\.)tiktok\.com$/.test(host)) return "tiktok";
  if (/(^|\.)google(\.[a-z]{2,3}){1,2}$/.test(host)) return "google";
  return "";
}

/* One word for where a visit came from: the tagged source, else a known referring site, else the platform of the click id, else the site itself. */
export const sourceOf = (t) => t.source || refSource(t.ref) || t.platform || t.ref || "direct";

/* First source: the very first visit. Last source: the newest visit that had a source, so coming back by typing the address does not erase it. */
export function describeAttribution(stored, submittedAt) {
  if (!stored?.touches?.length) return null;
  const view = (t) => ({ source: sourceOf(t), medium: t.medium || "", campaign: t.campaign || "", content: t.content || "", referrer: t.ref || "", at: t.at });
  const first = stored.touches[0];
  const last = [...stored.touches].reverse().find((t) => sourceOf(t) !== "direct") || stored.touches[stored.touches.length - 1];
  return { first: view(first), last: view(last), firstSeen: stored.firstSeen, days: Math.max(0, Math.floor((submittedAt - stored.firstSeen) / DAY)), visits: stored.visits };
}

/* Counts only. rows: { status, attribution } of the registrations placed in the period. */
export function attributionReport(rows) {
  const first = new Map(), last = new Map();
  let without = 0;
  const add = (map, key, status) => {
    const e = map.get(key) || { source: key, registrations: 0, passed: 0, paid: 0 };
    e.registrations += 1;
    if (status === "AWAITING_PAYMENT" || status === "PAID") e.passed += 1;
    if (status === "PAID") e.paid += 1;
    map.set(key, e);
  };
  for (const r of rows) {
    const d = describeAttribution(r.attribution, 0);
    if (!d) { without += 1; continue; }
    add(first, d.first.source, r.status);
    add(last, d.last.source, r.status);
  }
  const table = (map) => {
    const all = [...map.values()].sort((a, b) => b.registrations - a.registrations || a.source.localeCompare(b.source));
    if (all.length > MAX_SOURCES) {
      const rest = all.splice(MAX_SOURCES - 1);
      all.push(rest.reduce((s, e) => ({ source: s.source, registrations: s.registrations + e.registrations, passed: s.passed + e.passed, paid: s.paid + e.paid }), { source: "(other)", registrations: 0, passed: 0, paid: 0 }));
    }
    /* A rate over fewer than 10 passed registrations says nothing: null means "too few". */
    return all.map((e) => ({ ...e, paidRate: e.passed >= SMALL_SAMPLE ? e.paid / e.passed : null }));
  };
  return { total: rows.length, without, first: table(first), last: table(last) };
}
