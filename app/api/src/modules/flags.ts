/* Who may use a function now. Names and defaults are in code (shared/flags.ts); the database keeps only changes. */
import type { Db } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, type Req, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import { FLAG_NAMES, FLAGS, isFlagLevel, isFlagName, type FlagLevel, type FlagName } from "../../../shared/flags.ts";
import type { FlagAdmin } from "../../../shared/types.ts";

export interface FlagPerson { kind: string; duties: string[]; groups: string[] }
/* The levels grow: the OC keeps a function while it is opened to chosen groups. */
const reaches = (level: FlagLevel, groups: string[], p: FlagPerson) => {
  const oc = p.kind === "oc" || p.duties.length > 0;
  return level === "on" || (level === "oc" && oc) || (level === "groups" && (oc || groups.some((g) => p.groups.includes(g))));
};
const overrides = (db: Db) => db.shared("flags", ["flags"], async () => new Map((await db.query("SELECT * FROM flags")).rows.map((r) => [r.name as string, r])));

export async function flagsFor(db: Db, p: FlagPerson): Promise<Record<FlagName, boolean>> {
  const rows = await overrides(db);
  return Object.fromEntries(FLAG_NAMES.map((n) => [n, reaches(rows.get(n)?.level ?? FLAGS[n].defaultLevel, rows.get(n)?.groups ?? [], p)])) as Record<FlagName, boolean>;
}

const setting = async (db: Db, name: FlagName): Promise<{ level: FlagLevel; groups: string[] }> => {
  const f = (await overrides(db)).get(name);
  return { level: f?.level ?? FLAGS[name].defaultLevel, groups: f?.groups ?? [] };
};
export async function flagOpen(db: Db, name: FlagName, participantId: string): Promise<boolean> {
  const { level, groups } = await setting(db, name);
  if (level === "on" || level === "off") return level === "on";
  const p = (await db.query("SELECT kind, duties, ARRAY(SELECT group_id FROM group_members WHERE participant_id=p.id) AS groups FROM participants p WHERE id=$1", [participantId])).rows[0];
  return !!p && reaches(level, groups, p as unknown as FlagPerson);
}

/* The delegate routes of each function. Lanterns has no route of its own: it is a kind of live moment (see live.ts). */
const GATES: [FlagName, RegExp][] = [
  ["weave", /^\/api\/app\/notes\//], ["hello", /^\/api\/app\/hello$/], ["live", /^\/api\/app\/live(\/|$)/],
  ["feedback", /^\/api\/app\/feedback\//], ["merch", /^\/api\/app\/me\/merch(\/|$)/],
  ["photos", /^\/api\/app\/photos(\/|$)/], ["chat", /^\/api\/app\/(chats\/|stream(\/|$))/],
  ["connect", /^\/api\/app\/cards(\/|$)/], ["play", /^\/api\/app\/play$/]
];
export const flagGuard = (db: Db, auth: Auth) => async (_method: string, pathname: string, r: Req) => {
  const gate = GATES.find(([, path]) => path.test(pathname));
  if (!gate || (await setting(db, gate[0])).level === "on") return;
  if (!(await flagOpen(db, gate[0], await auth.participant(r)))) throw new HttpError(404, "This is not open right now.", "closed");
};

export function flagRoutes(db: Db, auth: Auth): Route[] {
  return [
    route("GET", "/oc/flags", async (r) => {
      await auth.duty(r, "admin");
      const rows = await overrides(db);
      const flags = FLAG_NAMES.map((name): FlagAdmin => {
        const x = rows.get(name), def = FLAGS[name];
        return { name, level: x?.level ?? def.defaultLevel, defaultLevel: def.defaultLevel, groups: x?.groups ?? [], version: x?.version ?? 0,
          removeBy: def.removeBy, description: def.description, reason: x?.reason ?? "", updatedBy: x?.updated_by ?? "", updatedAt: x ? +x.updated_at : null };
      });
      return { body: { flags } };
    }),
    route("POST", "/oc/flags/:name", async (r) => {
      const who = await auth.duty(r, "admin"), name = r.params[0], level = r.body.level;
      if (!isFlagName(name)) throw new HttpError(404, "Not found.", "not_found");
      if (typeof level !== "string" || !isFlagLevel(level)) throw bad("Unknown level.");
      const seen = int(r.body.version, "version", 0, 1_000_000), reason = text(r.body.reason, "reason", 200, 3);
      let groups: string[] = [];
      if (level === "groups") {
        const list = r.body.groups;
        if (!Array.isArray(list) || !list.length || list.length > 100) throw bad("Choose 1 to 100 groups.");
        groups = [...new Set(list.map((g) => text(g, "group", 80)))];
        const found = (await db.query("SELECT count(*) AS n FROM groups WHERE id = ANY($1) AND kind IN ('room','tribe','track')", [groups])).rows[0].n;
        if (found !== groups.length) throw bad("Only existing rooms, tribes and tracks can be chosen.");
      }
      await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:flag:' || $1))", [name]);
        const cur = (await q.query("SELECT level, groups, version FROM flags WHERE name=$1", [name])).rows[0];
        if ((cur?.version ?? 0) !== seen) throw new HttpError(409, "Somebody changed this flag before you. Check it first.", "stale");
        await q.query(`INSERT INTO flags (name, level, groups, version, reason, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (name) DO UPDATE SET level=$2, groups=$3, version=$4, reason=$5, updated_by=$6, updated_at=$7`, [name, level, groups, seen + 1, reason, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "flag_set", name, r.now, { before: { level: cur?.level ?? FLAGS[name].defaultLevel, groups: cur?.groups ?? [] }, after: { level, groups }, reason });
      });
      return { body: { ok: true, version: seen + 1 } };
    })
  ];
}
