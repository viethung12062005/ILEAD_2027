import { readConfig } from "../src/platform/config.ts";
import { createDb } from "../src/platform/db.ts";
import { syncParticipants } from "../src/modules/participants.ts";

const cfg = readConfig(), db = createDb(cfg.databaseUrl, "app", cfg.sourceSchema);
console.log(await syncParticipants(db));
await db.close();
