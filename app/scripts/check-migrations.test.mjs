import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkMigrationSql, checkImmutableMigrations, checkMigrationsDir } from "./check-migrations.mjs";

test("allows add-only CREATE TABLE and ADD COLUMN with DEFAULT", () => {
  const sql = `
CREATE TABLE notes (
  id uuid PRIMARY KEY,
  body text NOT NULL CHECK (length(body) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE notes ADD COLUMN pinned boolean NOT NULL DEFAULT false;
ALTER TABLE notes ADD COLUMN tag text;
`;
  assert.deepEqual(checkMigrationSql("005_notes.sql", sql), []);
});

test("rejects DROP, RENAME, TYPE change, SET NOT NULL, ADD CONSTRAINT, required column without DEFAULT", () => {
  const cases = [
    ["DROP TABLE old_tbl;", "DROP statement"],
    ["ALTER TABLE t DROP COLUMN old_col;", "DROP statement"],
    ["ALTER TABLE t RENAME COLUMN a TO b;", "RENAME operation"],
    ["ALTER TABLE t RENAME TO t2;", "RENAME operation"],
    ["ALTER TABLE t ALTER COLUMN c TYPE bigint;", "column type change"],
    ["ALTER TABLE t ALTER COLUMN c SET DATA TYPE text;", "column type change"],
    ["ALTER TABLE t ALTER COLUMN c SET NOT NULL;", "SET NOT NULL"],
    ["ALTER TABLE t ADD CONSTRAINT t_chk CHECK (x > 0);", "new constraint on existing table"],
    ["ALTER TABLE t ADD COLUMN req text NOT NULL;", "required column without DEFAULT"]
  ];
  for (const [sql, expectedRule] of cases) {
    const v = checkMigrationSql("006_bad.sql", sql);
    assert.equal(v.length, 1, `expected 1 violation for: ${sql}`);
    assert.equal(v[0].rule, expectedRule);
  }
});

test("allows contract DDL when preceded by -- contract: <reason>", () => {
  const sql = `
-- contract: old build retired in release 2027.02
ALTER TABLE t DROP COLUMN legacy_col;
-- contract: backfill completed in release 2027.01
ALTER TABLE t ALTER COLUMN c SET NOT NULL;
`;
  assert.deepEqual(checkMigrationSql("007_contract.sql", sql), []);
});

test("rejects empty -- contract: comment", () => {
  const sql = `
-- contract:
DROP TABLE legacy_tbl;
`;
  const v = checkMigrationSql("008_empty_reason.sql", sql);
  assert.equal(v.length, 1);
});

test("exempts baseline migrations 001-003", () => {
  for (const name of ["001_init.sql", "002_live.sql", "003_foundation.sql"]) {
    assert.deepEqual(checkMigrationSql(name, "DROP TABLE x;"), []);
  }
});

test("ignores forbidden keywords inside block and line comments", () => {
  const sql = `
/* DROP TABLE fake; ALTER TABLE x RENAME TO y; */
-- DROP COLUMN also_fake
CREATE TABLE ok (id int PRIMARY KEY);
`;
  assert.deepEqual(checkMigrationSql("009_comments.sql", sql), []);
});

test("detects edits to existing migrations against --base ref", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mig-check-"));
  try {
    const runGit = (args) =>
      execFileSync("git", args, {
        cwd: tmp,
        stdio: "ignore",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com"
        }
      });

    runGit(["init", "-b", "main"]);
    const migDir = path.join(tmp, "migrations");
    fs.mkdirSync(migDir);
    fs.writeFileSync(path.join(migDir, "004_release.sql"), "CREATE TABLE a (id int);\n");
    runGit(["add", "."]);
    runGit(["commit", "-m", "base"]);

    runGit(["checkout", "-b", "feat"]);
    fs.writeFileSync(path.join(migDir, "004_release.sql"), "CREATE TABLE a (id int, x int);\n");
    fs.writeFileSync(path.join(migDir, "005_new.sql"), "CREATE TABLE b (id int);\n");
    runGit(["add", "."]);
    runGit(["commit", "-m", "edit existing"]);

    const v = checkImmutableMigrations(migDir, "main", tmp);
    assert.equal(v.length, 1);
    assert.equal(v[0].file, "004_release.sql");
    assert.match(v[0].rule, /edited/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("passes on current app/api/migrations directory", () => {
  const v = checkMigrationsDir("app/api/migrations");
  assert.deepEqual(v, []);
});
