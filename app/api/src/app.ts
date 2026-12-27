import type http from "node:http";
import type { Db } from "./platform/db.ts";
import { createAuth, type AuthDeps } from "./platform/auth.ts";
import { createServer } from "./platform/http.ts";
import type { StaticHandler } from "./platform/static.ts";
import { releaseRoutes } from "./modules/release.ts";
import { flagGuard, flagRoutes } from "./modules/flags.ts";
import { experimentRoutes } from "./modules/experiments.ts";
import { meRoutes } from "./modules/me.ts";
import { ocRoutes } from "./modules/oc.ts";
import { liveRoutes } from "./modules/live.ts";
import { teamRoutes } from "./modules/team.ts";
import { participantRoutes } from "./modules/participants.ts";
import { careRoutes } from "./modules/care.ts";
import { peopleRoutes } from "./modules/people.ts";
import { deskRoutes } from "./modules/desk.ts";
import { rosterRoutes } from "./modules/roster.ts";
import { mealRoutes } from "./modules/meals.ts";
import { recordRoutes } from "./modules/records.ts";
import { listRoutes } from "./modules/lists.ts";
import { messageRoutes } from "./modules/messages.ts";
import { merchRoutes } from "./modules/merch.ts";
import { sheetRoutes, type SheetSync } from "./modules/sheets.ts";
import { chatRoutes } from "./modules/chat.ts";
import { photoRoutes } from "./modules/photos.ts";
import { locketRoutes } from "./modules/locket.ts";
import { cardRoutes } from "./modules/cards.ts";
import { mapRoutes } from "./modules/maps.ts";
import { travelRoutes } from "./modules/travel.ts";
import { playRoutes } from "./modules/play.ts";
import { createPush, type VapidKeys } from "./platform/push.ts";

export function createApp(deps: AuthDeps & { db: Db; demoClock: boolean; vapid?: VapidKeys | null; web?: StaticHandler; appVersion?: string; minVersion?: string; sheets?: SheetSync | null }): http.Server {
  const auth = createAuth(deps), push = createPush(deps.db, deps.vapid ?? null), version = deps.appVersion || "dev";
  return createServer([
    ...releaseRoutes(deps.db, version), ...flagRoutes(deps.db, auth), ...experimentRoutes(deps.db, auth),
    ...auth.routes, ...meRoutes(deps.db, auth, push, deps.minVersion), ...liveRoutes(deps.db, auth, push), ...ocRoutes(deps.db, auth, push), ...teamRoutes(deps.db, auth), ...participantRoutes(deps.db, auth), ...sheetRoutes(deps.db, auth, deps.sheets ?? null), ...merchRoutes(deps.db, auth), ...messageRoutes(deps.db, auth, push), ...careRoutes(deps.db, auth), ...mapRoutes(deps.db, auth), ...peopleRoutes(deps.db, auth), ...deskRoutes(deps.db, auth, push), ...rosterRoutes(deps.db, auth, push), ...mealRoutes(deps.db, auth), ...recordRoutes(deps.db, auth), ...listRoutes(deps.db, auth), ...chatRoutes(deps.db, auth, push), ...locketRoutes(deps.db, auth, push), ...photoRoutes(deps.db, auth, push), ...cardRoutes(deps.db, auth), ...playRoutes(deps.db, auth), ...travelRoutes(deps.db, auth, push)
  ], { demoClock: deps.demoClock, trustProxy: deps.secureCookie, version, web: deps.web, guard: flagGuard(deps.db, auth) });
}
