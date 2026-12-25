#!/usr/bin/env node
/**
 * Enforces design/app/RELEASE.md section 5.2 migration rules:
 *  - Refuses DROP, RENAME, type changes, SET NOT NULL, new constraints on existing tables,
 *    and ADD COLUMN ... NOT NULL without DEFAULT, unless the line above says:
 *      -- contract: <reason>
 *  - Baseline migrations 001-003 are exempt from destructive DDL checks.
 *  - Any migration file already present on --base <ref> cannot be edited, renamed, or deleted.
 *
 * Usage:
 *   node app/scripts/check-migrations.mjs [--base origin/main] [--dir app/api/migrations]
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CONTRACT_RE = /^\s*--\s*contract:\s*\S+/i;
const BASELINE_RE = /^00[1-3]_/;

/**
 * Strip /* ... *\/ block comments while keeping line breaks so line numbers stay exact.
 */
function stripBlockComments(sql) {
  let out = "";
  let inBlock = false;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i++;
        out += "  ";
      } else {
        out += ch === "\n" ? "\n" : " ";
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
    } else if (ch === "/" && next === "*") {
      inBlock = true;
      i++;
      out += "  ";
    } else {
      out += ch;
    }
  }
  return out;
}

function stripLineComment(line) {
  let inSingle = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === "-" && next === "-") {
      return line.slice(0, i);
    }
  }
  return line;
}

const LINE_RULES = [
  {
    name: "DROP statement",
    test: (code) => /\bDROP\s+(?:TABLE|COLUMN|INDEX|CONSTRAINT|VIEW|SCHEMA|TYPE|FUNCTION|TRIGGER)\b/i.test(code)
  },
  {
    name: "RENAME operation",
    test: (code) => /\bRENAME\s+(?:TO|COLUMN|CONSTRAINT|VALUE)\b/i.test(code)
  },
  {
    name: "column type change",
    test: (code) => /\bALTER\s+(?:COLUMN\s+)?[a-zA-Z0-9_".]+\s+(?:SET\s+DATA\s+)?TYPE\b/i.test(code)
  },
  {
    name: "SET NOT NULL",
    test: (code) => /\bSET\s+NOT\s+NULL\b/i.test(code)
  },
  {
    name: "new constraint on existing table",
    test: (code, inAlter) =>
      /\bADD\s+CONSTRAINT\b/i.test(code) ||
      (inAlter && /\bADD\s+(?:UNIQUE|CHECK|FOREIGN\s+KEY|PRIMARY\s+KEY)\b/i.test(code))
  },
  {
    name: "required column without DEFAULT",
    test: (code, inAlter) =>
      (inAlter || /\bADD\s+COLUMN\b/i.test(code)) &&
      /\bADD\s+(?:COLUMN\s+)?(?!CONSTRAINT\b|UNIQUE\b|CHECK\b|FOREIGN\b|PRIMARY\b)[a-zA-Z0-9_".]+/i.test(code) &&
      /\bNOT\s+NULL\b/i.test(code) &&
      !/\bDEFAULT\b/i.test(code)
  }
];

/**
 * Inspect a single migration SQL text and return a list of violations.
 */
export function checkMigrationSql(filename, sql) {
  const base = path.basename(filename);
  if (BASELINE_RE.test(base)) return [];

  const rawLines = sql.split(/\r?\n/);
  const cleanLines = stripBlockComments(sql).split(/\r?\n/);
  const violations = [];
  let inAlter = false;

  for (let i = 0; i < cleanLines.length; i++) {
    const code = stripLineComment(cleanLines[i]).trim();
    if (!code) continue;

    if (/\bALTER\s+TABLE\b/i.test(code)) inAlter = true;

    const prevRaw = i > 0 ? rawLines[i - 1] : "";
    const hasContract = CONTRACT_RE.test(prevRaw);

    if (!hasContract) {
      for (const rule of LINE_RULES) {
        if (rule.test(code, inAlter)) {
          violations.push({
            file: base,
            line: i + 1,
            rule: rule.name,
            text: code.slice(0, 120)
          });
          break;
        }
      }
    }

    if (code.includes(";")) inAlter = false;
  }

  return violations;
}

/**
 * Check that no migration file already present on `baseRef` was modified, renamed, or deleted.
 */
export function checkImmutableMigrations(dir, baseRef, cwd = process.cwd()) {
  if (!baseRef) return [];
  try {
    execFileSync("git", ["rev-parse", "--verify", baseRef], { cwd, stdio: "ignore" });
  } catch {
    return [];
  }
  const relDir = path.relative(cwd, path.resolve(cwd, dir));
  const out = execFileSync(
    "git",
    ["diff", "--name-status", "--diff-filter=MDR", `${baseRef}...HEAD`, "--", relDir],
    { cwd, encoding: "utf8" }
  ).trim();

  if (!out) return [];
  const violations = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [status, ...files] = line.split("\t");
    const target = files[0] || "";
    if (!target.endsWith(".sql")) continue;
    violations.push({
      file: path.basename(target),
      line: 0,
      rule: `existing migration on ${baseRef} was ${status === "D" ? "deleted" : status.startsWith("R") ? "renamed" : "edited"}`,
      text: target
    });
  }
  return violations;
}

export function checkMigrationsDir(dir, { baseRef = "", cwd = process.cwd() } = {}) {
  const absDir = path.resolve(cwd, dir);
  const violations = [...checkImmutableMigrations(absDir, baseRef, cwd)];
  const files = fs.readdirSync(absDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const content = fs.readFileSync(path.join(absDir, file), "utf8");
    violations.push(...checkMigrationSql(file, content));
  }
  return violations;
}

function parseArgs(argv) {
  let baseRef = "";
  let dir = "app/api/migrations";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--base" && argv[i + 1]) {
      baseRef = argv[++i];
    } else if (argv[i] === "--dir" && argv[i + 1]) {
      dir = argv[++i];
    }
  }
  return { baseRef, dir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { baseRef, dir } = parseArgs(process.argv.slice(2));
  const violations = checkMigrationsDir(dir, { baseRef });
  if (violations.length > 0) {
    console.error("Migration check failed (design/app/RELEASE.md section 5.2):");
    for (const v of violations) {
      const loc = v.line > 0 ? `${v.file}:${v.line}` : v.file;
      console.error(`  - ${loc}: ${v.rule} (${v.text})`);
    }
    console.error("Add `-- contract: <reason>` on the line directly above intentional contract DDL.");
    process.exit(1);
  }
  console.log(`Migration check passed (${dir}${baseRef ? `, base=${baseRef}` : ""}).`);
}
