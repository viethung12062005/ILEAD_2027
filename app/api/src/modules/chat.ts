/* Chat of a room or a tribe. The members read it and nobody else. The OC sees one message only when a member shows it. */
import type { Db, Q, Row } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import type { Push } from "../platform/push.ts";
import { bad, HttpError, int, route, text, uuid, type Req, type Route } from "../platform/http.ts";
import { PHOTOS_DELETED, timeOf } from "../../../shared/conference.ts";
import { CHAT_KINDS, CHAT_MAX, CHAT_PAGE, type ChatBrief, type ChatMessage, type ChatPage } from "../../../shared/chat.ts";

const HOUR = 3600_000, CHANGES = 200, OPEN_FOR = 15_000;
/* Who reads whom is the same rule as the list of people in a room: the two halves that share a room one after the other do not meet here.
   $a and $b are the aliases of two participants, g of the group. */
const meets = (a: string, b: string) => `(g.kind <> 'room' OR ${a}.id = ${b}.id OR (${a}.kind <> 'night' AND ${b}.kind <> 'night' AND (${a}.half IS NULL OR ${b}.half IS NULL OR ${a}.half = ${b}.half)))`;
const FROM = `chat_messages c JOIN groups g ON g.id=c.group_id JOIN participants w ON w.id=c.participant_id JOIN participants me ON me.id=$1`;

export async function chatBriefs(db: Q, me: string): Promise<ChatBrief[]> {
  const rows = (await db.query(`SELECT g.id, coalesce(s.muted, false) AS muted, l.n, l.name, l.body, l.at, l.mine,
      (SELECT count(*)::int FROM (SELECT 1 FROM chat_messages c JOIN participants w ON w.id=c.participant_id
        WHERE c.group_id=g.id AND c.n > coalesce(s.seen_n, 0) AND c.participant_id <> me.id AND c.deleted_at IS NULL AND ${meets("me", "w")} LIMIT 100) x) AS unread
    FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants me ON me.id=m.participant_id
    LEFT JOIN chat_seen s ON s.group_id=g.id AND s.participant_id=me.id
    LEFT JOIN LATERAL (SELECT c.n, w.name, c.body, c.at, w.id=me.id AS mine FROM chat_messages c JOIN participants w ON w.id=c.participant_id
      WHERE c.group_id=g.id AND c.deleted_at IS NULL AND ${meets("me", "w")} ORDER BY c.n DESC LIMIT 1) l ON true
    WHERE m.participant_id=$1 AND g.kind = ANY($2) ORDER BY g.kind, g.id`, [me, CHAT_KINDS])).rows;
  return rows.map((r) => ({ group: r.id, unread: r.unread, muted: r.muted, last: r.n === null ? null : { n: r.n, name: r.name, mine: r.mine, text: r.body.slice(0, 120), at: +r.at } }));
}
/* The words go for good; the empty place tells the other phones. */
export async function clearMessage(q: Q, id: string, now: number): Promise<boolean> {
  const c = (await q.query("SELECT group_id FROM chat_messages WHERE id=$1", [id])).rows[0];
  if (!c) return false;
  await q.query("SELECT pg_advisory_xact_lock(hashtext('app:chat:' || $1))", [c.group_id]);
  return !!(await q.query("UPDATE chat_messages SET body='', deleted_at=$2, rev=nextval('chat_rev') WHERE id=$1 AND deleted_at IS NULL", [id, new Date(now)])).rowCount;
}
/* The same date as the photos. */
export async function deleteOldChat(db: Db, now: number): Promise<void> {
  if (now < PHOTOS_DELETED) return;
  for (const t of ["chat_messages", "chat_seen"]) await db.query(`DELETE FROM ${t}`);
}

export function chatRoutes(db: Db, auth: Auth, push: Push): Route[] {
  const writing = limiter(30, 60_000);
  /* Who has a chat on screen: they need no notice. Known only to this copy of the server; at worst one notice too many. */
  const open = new Map<string, number>();
  const looking = (group: string, id: string, now: number) => { if (open.size > 5000) for (const [k, t] of open) if (now - t > OPEN_FOR) open.delete(k); open.set(`${group}:${id}`, now); };

  const member = async (r: Req) => {
    const me = await auth.participant(r), group = text(r.params[0], "group", 80);
    const g = (await db.query("SELECT g.id, g.kind, g.name, p.name AS my_name FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND m.participant_id=$2 AND g.kind = ANY($3)", [group, me, CHAT_KINDS])).rows[0];
    if (!g) throw new HttpError(404, "You are not in this group any more.", "not_member");
    return { me, group, kind: g.kind as string, name: g.name as string, myName: g.my_name as string };
  };
  const shape = (c: Row): ChatMessage => ({ id: c.id, n: c.n, at: +c.at, name: c.name, committee: c.committee, leader: c.leader, mine: c.mine, text: c.deleted_at ? null : c.body });
  const COLUMNS = "c.id, c.n, c.rev, c.at, c.body, c.deleted_at, w.name, w.committee, w.id=me.id AS mine, EXISTS (SELECT 1 FROM group_members l WHERE l.group_id=c.group_id AND l.participant_id=w.id AND l.leader) AS leader";

  /* One notice, then silence until the person opens the chat (or three hours pass). A tribe is quiet at night; a room may need to wake somebody. */
  async function tell(m: Awaited<ReturnType<typeof member>>, body: string, now: number) {
    const time = timeOf(now);
    if (m.kind !== "room" && (time >= "22:00" || time < "07:00")) return;
    const others = (await db.query(`SELECT o.id FROM group_members x JOIN groups g ON g.id=x.group_id JOIN participants o ON o.id=x.participant_id JOIN participants me ON me.id=$2
      WHERE x.group_id=$1 AND o.id <> me.id AND o.state <> 'WITHDRAWN' AND ${meets("me", "o")}`, [m.group, m.me])).rows.map((o) => o.id as string)
      .filter((id) => now - (open.get(`${m.group}:${id}`) ?? 0) > OPEN_FOR);
    if (!others.length) return;
    const told = (await db.query(`INSERT INTO chat_seen (group_id, participant_id, told_at) SELECT $1, unnest($2::uuid[]), $3
      ON CONFLICT (group_id, participant_id) DO UPDATE SET told_at=$3 WHERE NOT chat_seen.muted AND (chat_seen.told_at IS NULL OR chat_seen.told_at < $4) RETURNING participant_id`,
      [m.group, others, new Date(now), new Date(now - 3 * HOUR)])).rows;
    if (told.length) push.send({ title: m.name, body: `${m.myName}: ${body.length > 120 ? `${body.slice(0, 117)}...` : body}`, audience: told.map((t) => `person:${t.participant_id}`), link: `/chat/${encodeURIComponent(m.group)}` });
  }

  return [
    route("GET", "/chats/:group", async (r) => {
      const { me, group } = await member(r), after = r.query.get("after"), before = r.query.get("before");
      if (after !== null && before !== null) throw bad("Ask for one direction.");
      const number = (v: string, name: string) => int(Number(v), name, 0, Number.MAX_SAFE_INTEGER);
      looking(group, me, r.now);
      /* Read first: a message that arrives in between comes again with the next question, it is never missed. */
      const top = Number((await db.query("SELECT coalesce(max(rev), 0) AS v FROM chat_messages WHERE group_id=$1", [group])).rows[0].v);
      const muted = (await db.query("SELECT muted FROM chat_seen WHERE group_id=$1 AND participant_id=$2", [group, me])).rows[0]?.muted ?? false;
      if (after !== null) {
        const rows = (await db.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE c.group_id=$2 AND c.rev > $3 AND ${meets("me", "w")} ORDER BY c.rev LIMIT $4`, [me, group, number(after, "after"), CHANGES + 1])).rows;
        const page = rows.slice(0, CHANGES), more = rows.length > CHANGES;
        return { body: { messages: page.map(shape), rev: more ? page.at(-1)!.rev : top, more, muted } satisfies ChatPage };
      }
      const rows = (await db.query(`SELECT ${COLUMNS} FROM ${FROM} WHERE c.group_id=$2 AND ($3::bigint IS NULL OR c.n < $3) AND ${meets("me", "w")} ORDER BY c.n DESC LIMIT $4`, [me, group, before === null ? null : number(before, "before"), CHAT_PAGE + 1])).rows;
      return { body: { messages: rows.slice(0, CHAT_PAGE).reverse().map(shape), rev: top, more: rows.length > CHAT_PAGE, muted } satisfies ChatPage };
    }),
    route("PUT", "/chats/:group/muted", async (r) => {
      const { me, group } = await member(r), muted = r.body.muted;
      if (typeof muted !== "boolean") throw bad("Say true or false.");
      await db.query("INSERT INTO chat_seen (group_id, participant_id, muted) VALUES ($1,$2,$3) ON CONFLICT (group_id, participant_id) DO UPDATE SET muted=$3", [group, me, muted]);
      return { body: { ok: true } };
    }),
    route("POST", "/chats/:group/seen", async (r) => {
      const { me, group } = await member(r), n = int(r.body.n, "n", 0, Number.MAX_SAFE_INTEGER);
      /* Never further than the last message, or later ones would arrive as read. */
      await db.query(`INSERT INTO chat_seen (group_id, participant_id, seen_n) SELECT $1, $2, least($3::bigint, coalesce(max(n), 0)) FROM chat_messages WHERE group_id=$1
        ON CONFLICT (group_id, participant_id) DO UPDATE SET seen_n=greatest(chat_seen.seen_n, EXCLUDED.seen_n), told_at=NULL`, [group, me, n]);
      return { body: { ok: true } };
    }),
    route("PUT", "/chats/:group/:id", async (r) => {
      const m = await member(r), id = uuid(r.params[1], "id"), body = text(r.body.text, "text", CHAT_MAX);
      writing(m.me);
      const fresh = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:chat:' || $1))", [m.group]);
        const there = (await q.query("SELECT participant_id, group_id FROM chat_messages WHERE id=$1", [id])).rows[0];
        if (there) { if (there.participant_id !== m.me || there.group_id !== m.group) throw bad("Use another id."); return false; }
        await q.query("INSERT INTO chat_messages (id, group_id, participant_id, n, rev, body, at) SELECT $1,$2,$3,v,v,$4,$5 FROM nextval('chat_rev') v", [id, m.group, m.me, body, new Date(r.now)]);
        return true;
      });
      if (fresh) await tell(m, body, r.now);
      return { body: { ok: true } };
    }),
    route("POST", "/chats/:group/:id/report", async (r) => {
      const m = await member(r), id = uuid(r.params[1], "id");
      const c = (await db.query(`SELECT c.body, w.name FROM ${FROM} WHERE c.id=$3 AND c.group_id=$2 AND c.deleted_at IS NULL AND w.id <> me.id AND ${meets("me", "w")}`, [m.me, m.group, id])).rows[0];
      if (!c) throw new HttpError(404, "This message is not in the chat any more.", "not_found");
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:chat:' || $1))", [m.group]);
        await q.query(`INSERT INTO help_requests (id, participant_id, category, body, at, chat_message) SELECT gen_random_uuid(),$1,'report',$2,$3,$4
          WHERE NOT EXISTS (SELECT 1 FROM help_requests WHERE participant_id=$1 AND chat_message=$4)`, [m.me, `${c.name} wrote in the chat of ${m.name}: "${c.body}"`, new Date(r.now), id]);
      });
      return { body: { ok: true } };
    }),
    route("DELETE", "/chats/:group/:id", async (r) => {
      const m = await member(r), id = uuid(r.params[1], "id");
      await db.tx(async (q) => {
        const c = (await q.query("SELECT participant_id FROM chat_messages WHERE id=$1 AND group_id=$2", [id, m.group])).rows[0];
        if (!c) return;
        if (c.participant_id !== m.me) throw new HttpError(403, "You can delete only your own messages.", "forbidden");
        await clearMessage(q, id, r.now);
      });
      return { body: { ok: true } };
    })
  ];
}
