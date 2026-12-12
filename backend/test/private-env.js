/* Loaded by `node --import` (npm test) before any test file imports the catalog: tests always run on the FAKE fixture amounts,
   never on a real private-config.json that may exist on the developer machine. */
import fs from "node:fs";
if (!process.env.PRIVATE_CONFIG_JSON) process.env.PRIVATE_CONFIG_JSON = fs.readFileSync(new URL("./private-config.fixture.json", import.meta.url), "utf8");
