import test from "node:test";
import assert from "node:assert/strict";
import { expandAppSecrets } from "../src/secrets-env.js";

test("expands keys into the env", () => {
  const env = { APP_SECRETS_JSON: JSON.stringify({ A: "1", B: "two" }) };
  assert.deepEqual(expandAppSecrets(env).sort(), ["A", "B"]);
  assert.equal(env.A, "1");
  assert.equal(env.B, "two");
});

test("does not override keys that are already set", () => {
  const env = { A: "keep", APP_SECRETS_JSON: JSON.stringify({ A: "new", B: "x" }) };
  expandAppSecrets(env);
  assert.equal(env.A, "keep");
  assert.equal(env.B, "x");
});

test("ignores an absent or empty variable", () => {
  const env = { X: "1" };
  assert.deepEqual(expandAppSecrets(env), []);
  assert.deepEqual(expandAppSecrets({ APP_SECRETS_JSON: "" }), []);
  assert.deepEqual(env, { X: "1" });
});

test("rejects bad JSON, non-objects and non-string values without leaking values", () => {
  assert.throws(() => expandAppSecrets({ APP_SECRETS_JSON: "{oops" }), /not valid JSON/);
  assert.throws(() => expandAppSecrets({ APP_SECRETS_JSON: "[1]" }), /must be a JSON object/);
  assert.throws(() => expandAppSecrets({ APP_SECRETS_JSON: "null" }), /must be a JSON object/);
  const env = { APP_SECRETS_JSON: JSON.stringify({ A: "ok", B: 5 }) };
  assert.throws(() => expandAppSecrets(env), /value for B must be a string/);
  assert.equal(env.A, undefined);
});
