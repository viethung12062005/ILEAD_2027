import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/* Writes into sw.js every built file, lazy screens included, and a name that changes with any of them. */
function precache(): Plugin {
  let out = "";
  return {
    name: "il27-precache", apply: "build",
    configResolved(c) { out = resolve(c.root, c.build.outDir); },
    closeBundle() {
      const sw = join(out, "sw.js"), source = readFileSync(sw, "utf8"), marker = 'const BUILD = { id: "dev", files: [] };';
      if (!source.includes(marker)) throw new Error("sw.js has no BUILD line");
      const names = (readdirSync(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
        .map((f) => relative(out, join(f.parentPath, f.name)).replaceAll("\\", "/")).filter((f) => f !== "sw.js" && f !== "index.html" && !f.endsWith(".map")).sort();
      const hash = createHash("sha256").update(source);
      for (const f of [...names, "index.html"]) hash.update(f).update(readFileSync(join(out, f)));
      const build = { id: `${process.env.VITE_APP_VERSION || "dev"}-${hash.digest("hex").slice(0, 10)}`, files: names.map((f) => `/${f}`) };
      writeFileSync(sw, source.replace(marker, () => `const BUILD = ${JSON.stringify(build)};`));
    }
  };
}

const api = process.env.APP_API_URL || "http://127.0.0.1:8090";
const proxy = { "/api/app": { target: api, changeOrigin: false } };
export default defineConfig({ plugins: [react(), precache()], server: { port: 5190, host: true, proxy }, preview: { port: 5191, host: true, proxy }, build: { target: "es2022" } });
