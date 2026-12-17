/* Expands APP_SECRETS_JSON (one Secret Manager secret holding a JSON object of string values) into process.env.
   Keys that are already set are kept, so the old one-secret-per-key setup keeps working during a rollout.
   Import this module before any other module that reads configuration. Values are never logged. */
export function expandAppSecrets(env = process.env) {
  const raw = env.APP_SECRETS_JSON;
  if (raw === undefined || raw === "") return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("APP_SECRETS_JSON is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("APP_SECRETS_JSON must be a JSON object");
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") throw new Error(`APP_SECRETS_JSON value for ${key} must be a string`);
  }
  const added = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined) {
      env[key] = value;
      added.push(key);
    }
  }
  return added;
}

try {
  expandAppSecrets();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
