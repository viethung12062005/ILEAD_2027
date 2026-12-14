import test from "node:test";
import assert from "node:assert/strict";
import { createMailer, buildRawMessage } from "../src/mail.js";

const GMAIL = { clientId: "cid", clientSecret: "csecret", refreshToken: "rtoken" };

function fakeGoogle({ tokenStatus = 200, sendStatuses = [200] } = {}) {
  const calls = [];
  let sends = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
      return { ok: tokenStatus === 200, status: tokenStatus, json: async () => ({ access_token: `at${calls.length}`, expires_in: 3599 }) };
    }
    const status = sendStatuses[Math.min(sends++, sendStatuses.length - 1)];
    return { ok: status === 200, status, json: async () => ({}) };
  };
  return { calls, fetchImpl };
}

test("Gmail: exchanges the refresh token, then sends the message with the access token", async () => {
  const g = fakeGoogle();
  const mailer = createMailer({ gmail: GMAIL, from: "ILEAD 2027 <ocilead2027@gmail.com>", fetchImpl: g.fetchImpl });
  await mailer.send({ to: "dele@example.com", subject: "We received your ILEAD 2027 registration", text: "Order ILD123" });
  assert.equal(g.calls.length, 2);
  const [tok, send] = g.calls;
  assert.equal(tok.url, "https://oauth2.googleapis.com/token");
  const form = new URLSearchParams(tok.init.body);
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("refresh_token"), "rtoken");
  assert.equal(send.url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  assert.equal(send.init.headers.Authorization, "Bearer at1");
  const raw = Buffer.from(JSON.parse(send.init.body).raw, "base64url").toString("utf8");
  assert.match(raw, /^From: ILEAD 2027 <ocilead2027@gmail\.com>\r\nTo: dele@example\.com\r\nSubject: We received your ILEAD 2027 registration\r\n/);
  const body = raw.split("\r\n\r\n")[1];
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), "Order ILD123");
});

test("Gmail: the access token is reused until shortly before it expires", async () => {
  const g = fakeGoogle();
  let t = 1_000_000;
  const mailer = createMailer({ gmail: GMAIL, from: "a@b.c", fetchImpl: g.fetchImpl, now: () => t });
  await mailer.send({ to: "x@example.com", subject: "s", text: "1" });
  t += 60_000;
  await mailer.send({ to: "x@example.com", subject: "s", text: "2" });
  assert.equal(g.calls.filter((c) => c.url.includes("oauth2")).length, 1);
  t += 3_600_000;
  await mailer.send({ to: "x@example.com", subject: "s", text: "3" });
  assert.equal(g.calls.filter((c) => c.url.includes("oauth2")).length, 2);
});

test("Gmail: a 401 from the send call drops the cached token and the error never contains a secret", async () => {
  const g = fakeGoogle({ sendStatuses: [401, 200] });
  const mailer = createMailer({ gmail: GMAIL, from: "a@b.c", fetchImpl: g.fetchImpl });
  await assert.rejects(mailer.send({ to: "x@example.com", subject: "s", text: "1" }), (e) => {
    assert.match(e.message, /Mailer provider failed \(401\)/);
    assert.ok(!/csecret|rtoken|at1/.test(e.message));
    return true;
  });
  await mailer.send({ to: "x@example.com", subject: "s", text: "2" });
  assert.equal(g.calls.filter((c) => c.url.includes("oauth2")).length, 2);
});

test("Gmail: a failed token exchange is reported without the credentials", async () => {
  const g = fakeGoogle({ tokenStatus: 400 });
  const mailer = createMailer({ gmail: GMAIL, from: "a@b.c", fetchImpl: g.fetchImpl });
  await assert.rejects(mailer.send({ to: "x@example.com", subject: "s", text: "1" }), /Mailer token request failed \(400\)/);
});

test("Gmail: incomplete credentials fall back to the outbox, and disabled mode sends nothing", async () => {
  const g = fakeGoogle();
  const half = createMailer({ gmail: { clientId: "cid" }, from: "a@b.c", fetchImpl: g.fetchImpl });
  await half.send({ to: "x@example.com", subject: "s", text: "1" });
  assert.equal(g.calls.length, 0);
  assert.equal(half.sent.length, 1);
  const off = createMailer({ gmail: GMAIL, from: "a@b.c", fetchImpl: g.fetchImpl, disabled: true });
  await off.send({ to: "x@example.com", subject: "s", text: "1" });
  assert.equal(g.calls.length, 0);
});

test("message builder: no header injection, Vietnamese subject and body survive", () => {
  const raw = buildRawMessage({ from: "a@b.c", to: "x@example.com\r\nBcc: evil@example.com", subject: "Xác nhận đăng ký\r\nX-Evil: 1", text: "Mã đơn" });
  const head = raw.split("\r\n\r\n")[0].split("\r\n");
  assert.ok(head.every((l) => !/^(Bcc|X-Evil):/i.test(l)));
  const subj = head.find((l) => l.startsWith("Subject: "));
  const m = /^Subject: =\?UTF-8\?B\?(.+)\?=$/.exec(subj);
  assert.ok(m);
  assert.match(Buffer.from(m[1], "base64").toString("utf8"), /^Xác nhận đăng ký/);
  assert.equal(Buffer.from(raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8"), "Mã đơn");
});
