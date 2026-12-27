/* Web Push. Works on Android and desktop browsers, and on iPhone (16.4+) once the app is on the Home Screen. */
import webpush from "web-push";
import type { Db } from "./db.ts";
import { logError } from "./log.ts";
import { attendees, reaches } from "../modules/audience.ts";

export interface VapidKeys { publicKey: string; privateKey: string; subject: string }
/* A topic lets a person switch it off and groups reminders on the phone (the newest replaces the older one; news stays apart, so none is lost). */
export const TOPICS = ["session", "meal", "bus", "news"] as const;
export type Topic = (typeof TOPICS)[number];
export interface Note { title: string; body: string; audience: string[]; link: string; exclude?: string[]; topic?: Topic }

const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([\w-]+\.)*push\.apple\.com$/, /^([\w-]+\.)*notify\.windows\.com$/];
export function pushHost(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const u = new URL(endpoint);
  return u.protocol === "https:" && !u.port && !u.username && HOSTS.some((h) => h.test(u.hostname));
}

export function createPush(db: Db, keys: VapidKeys | null) {
  async function deliver(n: Note) {
    const ids = (await attendees(db)).filter((p) => reaches(n.audience, p.words) && !reaches(n.exclude ?? [], p.words)).map((p) => p.id);
    const subs = (await db.query("SELECT s.* FROM push_subscriptions s JOIN participants p ON p.id=s.participant_id WHERE s.participant_id = ANY($1) AND NOT ($2 = ANY(p.notify_off))", [ids, n.topic ?? ""])).rows;
    const payload = JSON.stringify({ title: n.title, body: n.body, link: n.link, tag: n.topic === "news" ? undefined : n.topic });
    let sent = 0, failed = 0, last: string | null = null;
    for (let i = 0; i < subs.length; i += 40) await Promise.all(subs.slice(i, i + 40).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { vapidDetails: keys!, TTL: 3600, timeout: 8000 });
        sent++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await db.query("DELETE FROM push_subscriptions WHERE endpoint=$1", [s.endpoint]);
        else { failed++; last = status ? `The push service answered ${status}` : "The push service did not answer"; logError("push_failed", e, { status }); }
      }
    }));
    /* One row for the OC settings: is delivery working, and if not, since when. */
    if (sent || failed) await db.query(`INSERT INTO push_health VALUES (1, CASE WHEN $1::int > 0 THEN now() END, CASE WHEN $2::int > 0 THEN now() END, $3::text, CASE WHEN $1::int > 0 THEN 0 ELSE $2::int END)
      ON CONFLICT (id) DO UPDATE SET last_ok_at=coalesce(excluded.last_ok_at, push_health.last_ok_at), last_failed_at=coalesce(excluded.last_failed_at, push_health.last_failed_at),
        last_error=coalesce(excluded.last_error, push_health.last_error), failed_since_ok=CASE WHEN $1::int > 0 THEN 0 ELSE push_health.failed_since_ok + $2::int END`, [sent, failed, last]);
  }
  return {
    publicKey: keys?.publicKey ?? null,
    /* The message is already saved and visible in the app, so a push problem never fails the request. */
    send(n: Note) { if (keys) void deliver(n).catch((e) => logError("push_failed", e)); }
  };
}
export type Push = ReturnType<typeof createPush>;
