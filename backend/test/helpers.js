import crypto from "node:crypto";
import pg from "pg";
import { createDb } from "../src/db.js";

/* Tests run against a real Postgres (npm run db:up). Every app gets its own schema, so each test file / app starts clean and
   nothing leaks between them. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@localhost:5433/ilead_test";

const opened = [];

/* A database handle without connecting yet (the pool is lazy). */
export function makeDbForTest() {
  const schema = `t_${crypto.randomBytes(8).toString("hex")}`;
  const db = createDb({ connectionString: TEST_DATABASE_URL, schema, max: 20 });
  opened.push(db);
  return db;
}

/* Migrated and seeded, ready to hand to createApp({ db }). */
export async function openDbForTest() {
  const db = makeDbForTest();
  await db.init();
  return db;
}

/* Closes every pool opened above and drops its schema. */
export async function closeTestDbs() {
  const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await c.connect();
  try {
    for (const db of opened.splice(0)) {
      await db.close().catch(() => {});
      await c.query(`DROP SCHEMA IF EXISTS ${db.schema} CASCADE`);
    }
  } finally {
    await c.end();
  }
}
