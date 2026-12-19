import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { parseServiceAccountKey, serviceAccountTokenProvider, SheetsError } from "../src/sheets.js";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

test("parseServiceAccountKey parses raw JSON and base64 JSON", () => {
  const payload = JSON.stringify({
    client_email: "ilead-sheets@example.iam.gserviceaccount.com",
    private_key: privateKey
  });
  const a = parseServiceAccountKey(payload);
  assert.equal(a.clientEmail, "ilead-sheets@example.iam.gserviceaccount.com");
  assert.equal(a.privateKey, privateKey.trim());
  assert.equal(a.tokenUri, "https://oauth2.googleapis.com/token");

  const b = parseServiceAccountKey(Buffer.from(payload, "utf8").toString("base64"));
  assert.equal(b.clientEmail, a.clientEmail);
  assert.equal(b.privateKey, a.privateKey);
});

test("serviceAccountTokenProvider signs valid RS256 JWT and caches token until expiry", async () => {
  let calls = 0;
  let clock = 1_700_000_000_000;
  const fetchImpl = async (url, init) => {
    calls += 1;
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(init.method, "POST");
    const params = new URLSearchParams(init.body);
    assert.equal(params.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    const jwt = params.get("assertion");
    const [h, p, s] = jwt.split(".");
    const verified = crypto.createVerify("RSA-SHA256").update(`${h}.${p}`).end().verify(publicKey, Buffer.from(s, "base64url"));
    assert.equal(verified, true);
    const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    assert.equal(claims.iss, "ilead-sheets@example.iam.gserviceaccount.com");
    assert.equal(claims.scope, "https://www.googleapis.com/auth/spreadsheets");
    return {
      ok: true,
      status: 200,
      json: async () => ({ access_token: `tok-${calls}`, expires_in: 3600 })
    };
  };

  const getToken = serviceAccountTokenProvider({
    clientEmail: "ilead-sheets@example.iam.gserviceaccount.com",
    privateKey,
    fetchImpl,
    now: () => clock
  });

  assert.equal(await getToken(), "tok-1");
  clock += 1000 * 60 * 30;
  assert.equal(await getToken(), "tok-1");
  assert.equal(calls, 1);

  clock += 1000 * 60 * 30; // past expiry - 60s
  assert.equal(await getToken(), "tok-2");
  assert.equal(calls, 2);
});

test("serviceAccountTokenProvider maps HTTP errors to SheetsError without leaking details", async () => {
  const getToken = serviceAccountTokenProvider({
    clientEmail: "ilead-sheets@example.iam.gserviceaccount.com",
    privateKey,
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: "secret" }) })
  });
  await assert.rejects(
    () => getToken(),
    (err) => err instanceof SheetsError && err.code === "sheets_token_http_503" && err.retryable === true
  );
});
