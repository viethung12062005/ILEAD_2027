/* People to meet. A card is a choice: without one a person is never suggested, and an unlisted card is seen only by people they met. */
import crypto from "node:crypto";
import type { Db, Row } from "../platform/db.ts";
import { limiter, type Auth } from "../platform/auth.ts";
import { bad, route, type Route } from "../platform/http.ts";
import { ROLES, score, SUGGEST_MAX, TOPIC_MAX, TOPICS, type Card, type CardPerson, type MeetBoard, type Role, type Topic } from "../../../shared/cards.ts";

const topics = (v: unknown, name: string): Topic[] => {
  if (!Array.isArray(v) || v.length > TOPIC_MAX || !v.every((x) => typeof x === "string" && Object.hasOwn(TOPICS, x))) throw bad(`Choose up to ${TOPIC_MAX} topics for ${name}.`);
  return [...new Set(v as Topic[])];
};
export const cardOf = (r: Row): Card | null => (r.role ? { role: r.role, seeks: r.seeks, helps: r.helps } : null);
const toPerson = (r: Row): CardPerson => ({ id: r.id, name: r.name, committee: r.committee, card: cardOf(r) });

export function cardRoutes(db: Db, auth: Auth): Route[] {
  const reading = limiter(60, 60_000), saving = limiter(30, 10 * 60_000);
  return [
    route("GET", "/cards", async (r) => {
      const me = await auth.participant(r);
      reading(me);
      const [own, met] = await Promise.all([
        db.query("SELECT p.committee, c.role, c.seeks, c.helps, c.listed FROM participants p LEFT JOIN cards c ON c.participant_id=p.id WHERE p.id=$1", [me]),
        db.query(`SELECT o.id, o.name, o.committee, c.role, c.seeks, c.helps FROM meetings t JOIN participants o ON o.id = CASE WHEN t.a=$1 THEN t.b ELSE t.a END AND o.state <> 'WITHDRAWN'
          LEFT JOIN cards c ON c.participant_id=o.id WHERE $1 IN (t.a, t.b) AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=$1 AND b.blocked=o.id) OR (b.blocker=o.id AND b.blocked=$1))
          ORDER BY t.at DESC`, [me])
      ]);
      const x = own.rows[0], mine = cardOf(x);
      let suggested: CardPerson[] = [];
      if (mine) {
        const others = (await db.query(`SELECT p.id, p.name, p.committee, c.role, c.seeks, c.helps FROM cards c JOIN participants p ON p.id=c.participant_id
          WHERE c.listed AND p.id <> $1 AND p.state <> 'WITHDRAWN' AND p.kind <> 'oc'
          AND NOT EXISTS (SELECT 1 FROM meetings t WHERE t.a=least($1::uuid,p.id) AND t.b=greatest($1::uuid,p.id))
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=$1 AND b.blocked=p.id) OR (b.blocker=p.id AND b.blocked=$1))`, [me])).rows;
        /* Equal scores are mixed per reader, so the same few names are not sent to everybody. */
        const mix = (id: string) => crypto.createHash("md5").update(me + id).digest("hex");
        suggested = others.map((o) => ({ o, n: score(mine, cardOf(o)!, o.committee === x.committee), m: mix(o.id) })).filter((s) => s.n > 0)
          .sort((a, b) => b.n - a.n || a.m.localeCompare(b.m)).slice(0, SUGGEST_MAX).map((s) => toPerson(s.o));
      }
      return { body: { mine: mine ? { ...mine, listed: x.listed } : null, suggested, met: met.rows.map(toPerson) } satisfies MeetBoard };
    }),
    route("PUT", "/cards/mine", async (r) => {
      const me = await auth.participant(r), role = r.body.role;
      saving(me);
      if (typeof role !== "string" || !Object.hasOwn(ROLES, role)) throw bad("Choose your role.");
      const seeks = topics(r.body.seeks, "what you look for"), helps = topics(r.body.helps, "what you can help with");
      if (!seeks.length && !helps.length) throw bad("Choose at least one topic.");
      await db.query(`INSERT INTO cards (participant_id, role, seeks, helps, listed, at) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (participant_id) DO UPDATE SET role=$2, seeks=$3, helps=$4, listed=$5, at=$6`, [me, role as Role, seeks, helps, r.body.listed !== false, new Date(r.now)]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/cards/mine", async (r) => {
      await db.query("DELETE FROM cards WHERE participant_id=$1", [await auth.participant(r)]);
      return { body: { ok: true } };
    })
  ];
}
