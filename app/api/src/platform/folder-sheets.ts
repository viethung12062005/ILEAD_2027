/* Development only: a folder of CSV files in place of a Google spreadsheet, so that the exchange can be tried without an account. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SheetsClient } from "./google-sheets.ts";

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]]; let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") { rows.at(-1)!.push(cell); cell = ""; if (c === "\n") rows.push([]); }
    else if (c !== "\r" && c !== "\uFEFF") cell += c;
  }
  rows.at(-1)!.push(cell);
  while (rows.length && rows.at(-1)!.every((v) => !v)) rows.pop();
  return rows;
}
export function createFolderSheets(dir: string): SheetsClient {
  const file = (tab: string) => join(dir, `${tab}.csv`);
  const load = async (tab: string) => { try { return parseCsv(await readFile(file(tab), "utf8")); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; } };
  return {
    url: `file://${dir}`,
    ensure: async () => { await mkdir(dir, { recursive: true }); },
    read: (names) => Promise.all(names.map(load)),
    async write(blocks) {
      for (const tab of new Set(blocks.map((b) => b.tab))) {
        const grid = await load(tab);
        for (const b of blocks) if (b.tab === tab) for (const [i, line] of b.values.entries()) for (const [j, v] of line.entries()) {
          while (grid.length <= b.row + i) grid.push([]);
          const row = grid[b.row + i];
          while (row.length <= b.col + j) row.push("");
          row[b.col + j] = v;
        }
        await writeFile(file(tab), "\uFEFF" + grid.map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\n") + "\n");
      }
    }
  };
}
