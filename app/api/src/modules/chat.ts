/* Chat of a room or a tribe. The members read it and nobody else. The OC sees one message only when a member shows it. */
import type { Db, Q, Row } from "../platform/db.ts";
import { limiter, sha, type Auth } from "../platform/auth.ts";
import { logError } from "../platform/log.ts";
import type { Push } from "../platform/push.ts";
import { careAlert } from "./care.ts";
import { createStreams } from "../platform/streams.ts";
import { bad, frame, HttpError, int, route, text, uuid, type Req, type Route } from "../platform/http.ts";
import { PHOTOS_DELETED, quietUntil } from "../../../shared/conference.ts";
import { CHAT_KINDS, CHAT_MAX, CHAT_PAGE, FIND_MAX, FIND_MIN, dmId, packMsg, type Peer, type ChatBatchEvent, type ChatBrief, type ChatEvent, type ChatMessage, type ChatPage } from "../../../shared/chat.ts";

const HOUR = 3600_000, CHANGES = 200, OPEN_FOR = 15_000, COALESCE = 250;
/* Who reads whom is the same rule as the list of people in a room: the two halves that share a room one after the other do not meet here.
   $a and $b are the aliases of two participants, g of the group. */
const meets = (a: string, b: string) => `(g.kind <> 'room' OR ${a}.id = ${b}.id OR (${a}.kind <> 'night' AND ${b}.kind <> 'night' AND (${a}.half IS NULL OR ${b}.half IS NULL OR ${a}.half = ${b}.half)))`;
const FROM = `chat_messages c JOIN groups g ON g.id=c.group_id JOIN participants w ON w.id=c.participant_id JOIN participants me ON me.id=$1`;

export async function chatBriefs(db: Q, me: string): Promise<ChatBrief[]> {
  const rows = (await db.query(`SELECT g.id, g.kind, coalesce(s.muted, false) AS muted, l.n, l.name, l.body, l.at, l.mine,
      (SELECT json_build_object('id', o.id, 'name', o.name, 'committee', o.committee) FROM group_members x JOIN participants o ON o.id=x.participant_id
        WHERE g.kind='dm' AND x.group_id=g.id AND x.participant_id <> me.id) AS peer,
      (SELECT count(*)::int FROM (SELECT 1 FROM chat_messages c JOIN participants w ON w.id=c.participant_id
        WHERE c.group_id=g.id AND c.n > coalesce(s.seen_n, 0) AND c.participant_id <> me.id AND c.deleted_at IS NULL AND ${meets("me", "w")} LIMIT 100) x) AS unread
    FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants me ON me.id=m.participant_id
    LEFT JOIN chat_seen s ON s.group_id=g.id AND s.participant_id=me.id
    LEFT JOIN LATERAL (SELECT c.n, w.name, c.body, c.at, w.id=me.id AS mine FROM chat_messages c JOIN participants w ON w.id=c.participant_id
      WHERE c.group_id=g.id AND c.deleted_at IS NULL AND ${meets("me", "w")} ORDER BY c.n DESC LIMIT 1) l ON true
    WHERE m.participant_id=$1 AND g.kind = ANY($2) AND (g.kind <> 'dm' OR l.n IS NOT NULL) ORDER BY g.kind, CASE WHEN g.kind='dm' THEN -extract(epoch FROM l.at) ELSE 0 END, g.id`, [me, CHAT_KINDS])).rows;
  return rows.map((r) => ({ group: r.id, ...(r.peer ? { peer: r.peer } : {}), unread: r.unread, muted: r.muted, last: r.n === null ? null : { n: r.n, name: r.name, mine: r.mine, text: r.body.slice(0, 120), at: +r.at } }));
}
/* Every change of a message says "group rev" to all copies of the server when it is committed. Never the words. `change` returns group_id and rev. */
const andTell = (change: string) => `WITH x AS (${change} RETURNING group_id, rev) SELECT pg_notify(current_schema() || '_chat', group_id || ' ' || rev) FROM x`;
/* The words go for good; the empty place tells the other phones. */
export async function clearMessage(q: Q, id: string, now: number): Promise<boolean> {
  const c = (await q.query("SELECT group_id FROM chat_messages WHERE id=$1", [id])).rows[0];
  if (!c) return false;
  await q.query("SELECT pg_advisory_xact_lock(hashtext('app:chat:' || $1))", [c.group_id]);
  return !!(await q.query(andTell("UPDATE chat_messages SET body='', deleted_at=$2, rev=nextval('chat_rev') WHERE id=$1 AND deleted_at IS NULL"), [id, new Date(now)])).rowCount;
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
    const g = (await db.query(`SELECT g.id, g.kind, g.name, p.name AS my_name,
        coalesce((SELECT max(rev) FROM chat_messages WHERE group_id=g.id), 0) AS top, coalesce((SELECT muted FROM chat_seen WHERE group_id=g.id AND participant_id=p.id), false) AS muted FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND m.participant_id=$2 AND g.kind = ANY($3)`, [group, me, CHAT_KINDS])).rows[0];
    if (!g) throw new HttpError(404, "You are not in this group any more.", "not_member");
    return { me, group, kind: g.kind as string, name: g.name as string, myName: g.my_name as string, top: Number(g.top), muted: g.muted as boolean };
  };
  const shape = (c: Row): ChatMessage => ({ id: c.id, n: c.n, rev: Number(c.rev), at: +c.at, name: c.name, committee: c.committee, leader: c.leader, mine: c.mine, text: c.deleted_at ? null : c.body });
  const WORDS = "c.id, c.n, c.rev, c.at, c.body, c.deleted_at, w.name, w.committee, EXISTS (SELECT 1 FROM group_members l WHERE l.group_id=c.group_id AND l.participant_id=w.id AND l.leader) AS leader", COLUMNS = `${WORDS}, w.id=me.id AS mine`;

  /* One question to the database for each change (or 250 ms burst), however many phones are open. Who may read is decided now, not when the phone connected. */
  const streams = createStreams(), due = new Map<string, [number, number]>(), running = new Set<string>(), sentAt = new Map<string, number>(), doneTo = new Map<string, number>();
  let hearing: Promise<void> | null = null, gen = 0;
  const lost = () => { gen++; hearing = null; due.clear(); doneTo.clear(); streams.endAll(); };
  const hear = () => (hearing ??= db.listen("chat", (p) => {
    const cut = p.lastIndexOf(" "), group = p.slice(0, cut), rev = Number(p.slice(cut + 1));
    if (Number.isNaN(rev)) { if (group === "out") streams.signedOut(p.slice(cut + 1)); return; }
    if (rev <= (doneTo.get(group) ?? 0)) return;
    /* Keep [min, max] pending rev so notices already covered by doneTo never hide a newer notice in the same burst. */
    const d = due.get(group);
    due.set(group, d ? [Math.min(d[0], rev), Math.max(d[1], rev)] : [rev, rev]);
    if (!running.has(group)) { running.add(group); void carry(group).finally(() => running.delete(group)); }
  }, lost).catch((e) => { hearing = null; logError("chat_listen_failed", e); throw new HttpError(503, "Live messages are not ready. The app asks again by itself.", "busy"); }));
  /* A quiet chat goes out at once; further changes within COALESCE wait and travel in one read and one write per phone. */
  async function carry(group: string) {
    for (let failed = 0; ; ) {
      const pre = due.get(group);
      if (!pre) return;
      if (pre[1] <= (doneTo.get(group) ?? 0)) { due.delete(group); return; }
      const wait = COALESCE - (Date.now() - (sentAt.get(group) ?? 0));
      if (wait > 0) await new Promise((ok) => setTimeout(ok, wait));
      const cur = due.get(group);
      if (!cur) return;
      due.delete(group);
      const done = doneTo.get(group) ?? 0;
      if (cur[1] <= done) { failed = 0; continue; }
      const rev = Math.max(cur[0], done + 1), g = gen;
      try {
        const high = await deliver(group, rev);
        if (g === gen && high !== undefined) doneTo.set(group, Math.max(doneTo.get(group) ?? 0, high));
        if (sentAt.size > 5000) for (const [k, t] of sentAt) if (Date.now() - t > COALESCE) { sentAt.delete(k); doneTo.delete(k); }
        sentAt.set(group, Date.now());
        failed = 0;
      } catch (e) {
        logError("chat_deliver_failed", e);
        if (++failed > 4) { due.delete(group); streams.endAll(); return; }
        const next = due.get(group);
        due.set(group, next ? [Math.min(next[0], rev), Math.max(next[1], cur[1])] : [rev, cur[1]]);
        await new Promise((ok) => setTimeout(ok, 250 * 2 ** failed));
      }
    }
  }
  async function deliver(group: string, rev: number): Promise<number | undefined> {
    if (!streams.anybody()) return;
    const rows = (await db.query(`SELECT ${WORDS}, w.id AS writer, ARRAY(SELECT me.id::text FROM group_members x JOIN participants me ON me.id=x.participant_id
        WHERE x.group_id=c.group_id AND me.state <> 'WITHDRAWN' AND ${meets("me", "w")}) AS readers
      FROM chat_messages c JOIN groups g ON g.id=c.group_id JOIN participants w ON w.id=c.participant_id WHERE c.group_id=$1 AND c.rev >= $2 ORDER BY c.rev`, [group, rev])).rows;
    if (!rows.length) return;
    const byReader = new Map<string, Row[]>();
    for (const c of rows) {
      for (const to of c.readers as string[]) {
        if (!streams.has(to)) continue;
        let list = byReader.get(to);
        if (!list) byReader.set(to, list = []);
        list.push(c);
      }
    }
    /* One shared v2 buffer for all looking non-writers who see the whole batch; v1 caches per row as before. */
    let sharedV2: Buffer | null = null;
    const v1Others = new Map<Row, Buffer>();
    const makeV1 = (c: Row, mine: boolean) => frame("chat", { group, rev: Number(c.rev), message: shape({ ...c, mine }) } satisfies ChatEvent);
    const makeV2 = (list: Row[], to: string) => frame("chat", { g: group, r: Number(list.at(-1)!.rev), m: list.map((c) => packMsg(shape({ ...c, mine: to === c.writer }))) } satisfies ChatBatchEvent);
    for (const [to, list] of byReader) {
      const sameAsAll = list.length === rows.length && !list.some((c) => c.writer === to);
      let ownV2: Buffer | null = null, briefComputed = false, add = 0, first: number | null = null, deleted = false;
      let last: ChatBrief["last"] = null;
      streams.deliver(to, (o) => {
        if (o.v === 1) {
          for (const c of list) o.write(to === c.writer ? makeV1(c, true) : (v1Others.get(c) ?? (v1Others.set(c, makeV1(c, false)), v1Others.get(c)!)));
        } else if (o.at === group) {
          o.write(sameAsAll ? (sharedV2 ??= makeV2(rows, "")) : (ownV2 ??= makeV2(list, to)));
        } else {
          if (!briefComputed) {
            briefComputed = true;
            for (const c of list) {
              if (c.deleted_at) { deleted = true; continue; }
              if (to !== c.writer) { add++; if (first === null || c.n < first) first = c.n; }
              if (!last || c.n > last.n) last = { n: c.n, name: c.name, mine: to === c.writer, text: c.body.slice(0, 120), at: +c.at };
            }
          }
          o.brief(group, add, first, last, deleted);
        }
      });
    }
    return Number(rows.at(-1)!.rev);
  }

  /* One notice, then silence until the person opens the chat (or three hours pass). A tribe is quiet at night; a room may need to wake somebody. */
  async function tell(m: Awaited<ReturnType<typeof member>>, body: string, now: number) {
    if (m.kind !== "room" && quietUntil(now) !== null) return;
    const others = (await db.query(`SELECT o.id FROM group_members x JOIN groups g ON g.id=x.group_id JOIN participants o ON o.id=x.participant_id JOIN participants me ON me.id=$2
      WHERE x.group_id=$1 AND o.id <> me.id AND o.state <> 'WITHDRAWN' AND ${meets("me", "o")}`, [m.group, m.me])).rows.map((o) => o.id as string)
      .filter((id) => !streams.looks(id, m.group) && now - (open.get(`${m.group}:${id}`) ?? 0) > OPEN_FOR);
    if (!others.length) return;
    const told = (await db.query(`INSERT INTO chat_seen (group_id, participant_id, told_at) SELECT $1, unnest($2::uuid[]), $3
      ON CONFLICT (group_id, participant_id) DO UPDATE SET told_at=$3 WHERE NOT chat_seen.muted AND (chat_seen.told_at IS NULL OR chat_seen.told_at < $4) RETURNING participant_id`,
      [m.group, others, new Date(now), new Date(now - 3 * HOUR)])).rows;
    if (told.length) push.send({ title: m.kind === "dm" ? m.myName : m.name, body: `${m.kind === "dm" ? "" : `${m.myName}: `}${body.length > 120 ? `${body.slice(0, 117)}...` : body}`, audience: told.map((t) => `person:${t.participant_id}`), link: `/chat/${encodeURIComponent(m.group)}` });
  }

  /* True when either person of this direct chat blocked the other. */
  const blocked = async (group: string) => !!(await db.query(`SELECT 1 FROM blocks b JOIN group_members x ON x.participant_id=b.blocker JOIN group_members y ON y.participant_id=b.blocked
    WHERE x.group_id=$1 AND y.group_id=$1 LIMIT 1`, [group])).rows.length;
  const finding = limiter(30, 60_000), opening = limiter(60, 10 * 60_000);

  return [
    /* The picker of direct chats: name or committee, never e-mail or phone. People who blocked each other do not see each other. */
    route("GET", "/people/find", async (r) => {
      const me = await auth.participant(r), q = (r.query.get("q") ?? "").trim().toLowerCase();
      if (q.length < FIND_MIN || q.length > 40) return { body: [] as Peer[] };
      finding(me);
      const like = `${q.replace(/[\\%_]/g, "\\$&")}%`, any = `% ${like}`;
      const rows = (await db.query(`SELECT p.id, p.name, p.committee FROM participants p WHERE p.id <> $1 AND p.state <> 'WITHDRAWN' AND p.kind <> 'oc'
        AND (lower(p.name) LIKE $2 OR lower(p.name) LIKE $3 OR lower(p.committee) LIKE $2)
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=$1 AND b.blocked=p.id) OR (b.blocker=p.id AND b.blocked=$1))
        ORDER BY p.name LIMIT $4`, [me, like, any, FIND_MAX])).rows;
      return { body: rows as Peer[] };
    }),
    /* Opens the direct chat with a person, and makes it the first time. The same two people always get the same group. */
    route("POST", "/chats/with/:person", async (r) => {
      const me = await auth.participant(r), other = uuid(r.params[0], "person");
      if (other === me) throw bad("You cannot chat with yourself.");
      opening(me);
      const p = (await db.query("SELECT name FROM participants WHERE id=$1 AND state <> 'WITHDRAWN' AND kind <> 'oc'", [other])).rows[0];
      if (!p) throw new HttpError(404, "This person is not in the conference.", "not_found");
      const group = dmId(me, other);
      if ((await db.query("SELECT 1 FROM blocks WHERE (blocker=$1 AND blocked=$2) OR (blocker=$2 AND blocked=$1)", [me, other])).rows.length) throw new HttpError(403, "You cannot chat with this person.", "blocked");
      await db.tx(async (q) => {
        await q.query("INSERT INTO groups (id, kind, name) VALUES ($1,'dm','')  ON CONFLICT (id) DO NOTHING", [group]);
        await q.query("INSERT INTO group_members (group_id, participant_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING", [group, [me, other]]);
      });
      return { body: { group } };
    }),
    route("GET", "/blocks", async (r) => {
      const me = await auth.participant(r);
      return { body: (await db.query("SELECT p.id, p.name, p.committee FROM blocks b JOIN participants p ON p.id=b.blocked WHERE b.blocker=$1 ORDER BY p.name", [me])).rows as Peer[] };
    }),
    route("PUT", "/blocks/:person", async (r) => {
      const me = await auth.participant(r), other = uuid(r.params[0], "person");
      if (other === me) throw bad("You cannot block yourself.");
      await db.query("INSERT INTO blocks (blocker, blocked) SELECT $1, id FROM participants WHERE id=$2 ON CONFLICT DO NOTHING", [me, other]);
      /* A block also ends a Locket friendship. */
      await db.query("DELETE FROM locket_friends WHERE a=LEAST($1::uuid,$2::uuid) AND b=GREATEST($1::uuid,$2::uuid)", [me, other]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/blocks/:person", async (r) => {
      const me = await auth.participant(r);
      await db.query("DELETE FROM blocks WHERE blocker=$1 AND blocked=$2", [me, uuid(r.params[0], "person")]);
      return { body: { ok: true } };
    }),
    route("GET", "/stream", async (r) => {
      const me = await auth.participant(r), at = r.query.get("at"), v = r.query.get("v") === "2" ? 2 : 1;
      await hear();
      return streams.open(me, sha(r.cookie!), at === null ? null : text(at, "at", 80), v);
    }),
    /* Which chat is on the screen of this line now. */
    route("PUT", "/stream/at", async (r) => {
      const me = await auth.participant(r), at = r.body.at;
      const n = r.body.n === undefined ? undefined : int(r.body.n, "n", 0, Number.MAX_SAFE_INTEGER);
      streams.look(me, uuid(r.body.line, "line"), at === null ? null : text(at, "at", 80), n);
      return { body: { ok: true } };
    }),
    route("GET", "/chats/:group", async (r) => {
      /* top is read before the messages: one that arrives in between comes again with the next question, it is never missed. */
      const { me, group, top, muted } = await member(r), after = r.query.get("after"), before = r.query.get("before");
      if (after !== null && before !== null) throw bad("Ask for one direction.");
      const number = (v: string, name: string) => int(Number(v), name, 0, Number.MAX_SAFE_INTEGER);
      looking(group, me, r.now);
      if (after !== null) {
        if (number(after, "after") >= top) return { body: { messages: [], rev: top, more: false, muted } satisfies ChatPage };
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
      /* A block does not show itself: the writer gets the same answer, and nothing is stored or told. */
      if (m.kind === "dm" && await blocked(m.group)) return { body: { ok: true } };
      const done = (await db.query("SELECT chat_say($1,$2,$3,$4,$5) AS done", [id, m.group, m.me, body, new Date(r.now)])).rows[0].done;
      if (done === "other") throw bad("Use another id.");
      /* The writer does not wait for the notices of the others. */
      return { body: { ok: true }, after: done === "new" ? () => tell(m, body, r.now) : undefined };
    }),
    route("POST", "/chats/:group/:id/report", async (r) => {
      const m = await member(r), id = uuid(r.params[1], "id");
      const c = (await db.query(`SELECT c.body, w.name FROM ${FROM} WHERE c.id=$3 AND c.group_id=$2 AND c.deleted_at IS NULL AND w.id <> me.id AND ${meets("me", "w")}`, [m.me, m.group, id])).rows[0];
      if (!c) throw new HttpError(404, "This message is not in the chat any more.", "not_found");
      const added = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:chat:' || $1))", [m.group]);
        return (await q.query(`INSERT INTO help_requests (id, participant_id, category, body, at, chat_message) SELECT gen_random_uuid(),$1,'report',$2,$3,$4
          WHERE NOT EXISTS (SELECT 1 FROM help_requests WHERE participant_id=$1 AND chat_message=$4)`, [m.me, `${c.name} wrote in the chat of ${m.name}: "${c.body}"`, new Date(r.now), id])).rowCount;
      });
      if (added) await careAlert(db, push, "report");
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
