import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { createMailer, mailTransportConfig } from "../src/mail.js";

const SMTP_ENV = {
  MAIL_TRANSPORT: "smtp",
  SMTP_USER: "ocilead2027@gmail.com",
  SMTP_PASS: "abcd efgh ijkl mnop",
  MAIL_FROM: "ILEAD 2027 <ocilead2027@gmail.com>"
};

function recordingTransport() {
  const calls = [];
  return { calls, sendMail: async (opts) => { calls.push(opts); return { messageId: "m1" }; } };
}

test("transport selection: resend is the default and MAIL_DISABLED needs no mail settings", () => {
  assert.equal(mailTransportConfig({}), null);
  assert.equal(mailTransportConfig({ MAIL_TRANSPORT: "resend" }), null);
  assert.equal(mailTransportConfig({ MAIL_TRANSPORT: "smtp", MAIL_DISABLED: "true" }), null);
});

test("transport selection: an unknown MAIL_TRANSPORT is refused", () => {
  assert.throws(() => mailTransportConfig({ MAIL_TRANSPORT: "sendgrid" }), /MAIL_TRANSPORT must be "resend" or "smtp"/);
});

test("SMTP config: Gmail defaults, port 465 is implicit TLS, spaces in the App Password are dropped", () => {
  const cfg = mailTransportConfig(SMTP_ENV);
  assert.deepEqual(cfg, { host: "smtp.gmail.com", port: 465, secure: true, auth: { user: "ocilead2027@gmail.com", pass: "abcdefghijklmnop" } });
  assert.equal(mailTransportConfig({ ...SMTP_ENV, SMTP_PORT: "587" }).secure, false);
});

test("missing SMTP settings are refused at startup and the message names variables, never values", () => {
  for (const key of ["SMTP_USER", "SMTP_PASS", "MAIL_FROM"]) {
    const env = { ...SMTP_ENV, [key]: "" };
    assert.throws(() => mailTransportConfig(env), (e) => {
      assert.match(e.message, new RegExp(`needs .*${key}`));
      assert.ok(!e.message.includes("abcdefghijklmnop") && !e.message.includes("ocilead2027@gmail.com"));
      return true;
    });
  }
});

test("a bad port is refused", () => {
  assert.throws(() => mailTransportConfig({ ...SMTP_ENV, SMTP_PORT: "70000" }), /SMTP_PORT/);
});

test("Gmail From check: MAIL_FROM must be the SMTP_USER address, bare or with a display name", () => {
  assert.throws(() => mailTransportConfig({ ...SMTP_ENV, MAIL_FROM: "ILEAD <someone@else.org>" }), /MAIL_FROM must be the same address as SMTP_USER/);
  assert.doesNotThrow(() => mailTransportConfig({ ...SMTP_ENV, MAIL_FROM: "OCILEAD2027@gmail.com" }));
});

test("SMTP send: HTML with an inline image goes out as a cid attachment, through the SMTP transport only", async () => {
  const t = recordingTransport();
  let fetched = 0;
  const mailer = createMailer({
    smtp: mailTransportConfig(SMTP_ENV), smtpTransport: t, from: SMTP_ENV.MAIL_FROM,
    fetchImpl: async () => { fetched += 1; throw new Error("no HTTP in SMTP mode"); }
  });
  await mailer.send({
    to: "dele@example.com", subject: "Payment for ILEAD 2027", text: "plain", html: '<img src="cid:qr1">',
    images: [{ cid: "qr1", type: "image/png", data: Buffer.from([1, 2, 3]) }]
  });
  assert.equal(fetched, 0);
  assert.equal(t.calls.length, 1);
  const [opts] = t.calls;
  assert.equal(opts.from, "ILEAD 2027 <ocilead2027@gmail.com>");
  assert.equal(opts.to, "dele@example.com");
  assert.equal(opts.subject, "Payment for ILEAD 2027");
  assert.equal(opts.html, '<img src="cid:qr1">');
  assert.deepEqual(opts.attachments.map((a) => [a.cid, a.contentType, a.contentDisposition]), [["qr1", "image/png", "inline"]]);
  assert.deepEqual([...opts.attachments[0].content], [1, 2, 3]);
});

test("SMTP send through real nodemailer composition: the message carries the cid and the headers", async () => {
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const sent = [];
  const realSend = transport.sendMail.bind(transport);
  const wrapped = { sendMail: async (o) => { const info = await realSend(o); sent.push(JSON.parse(info.message)); return info; } };
  const mailer = createMailer({ smtp: mailTransportConfig(SMTP_ENV), smtpTransport: wrapped, from: SMTP_ENV.MAIL_FROM });
  await mailer.send({
    to: "dele@example.com", subject: "Tiêu đề tiếng Việt", text: "hi", html: '<img src="cid:qr1"><p>ok</p>',
    images: [{ cid: "qr1", type: "image/png", data: Buffer.from([9, 8, 7]) }]
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments[0].cid, "qr1");
  assert.equal(sent[0].attachments[0].contentType, "image/png");
  assert.equal(sent[0].html, '<img src="cid:qr1"><p>ok</p>');
  assert.equal(sent[0].from.address, "ocilead2027@gmail.com");
});

test("SMTP failure surfaces like a Resend failure and carries no credential", async () => {
  const mailer = createMailer({
    smtp: mailTransportConfig(SMTP_ENV),
    smtpTransport: { sendMail: async () => { const e = new Error(`535 Bad credentials for abcdefghijklmnop`); e.responseCode = 535; throw e; } },
    from: SMTP_ENV.MAIL_FROM
  });
  await assert.rejects(mailer.send({ to: "x@example.com", subject: "s", text: "t" }), (e) => {
    assert.equal(e.message, "Mailer provider failed (smtp 535).");
    assert.ok(!/abcdefghijklmnop|Bad credentials/.test(e.message));
    return true;
  });
});

test("secrets never reach the log: the log line has recipient and subject only", async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(" "));
  try {
    const mailer = createMailer({ smtp: mailTransportConfig(SMTP_ENV), smtpTransport: recordingTransport(), from: SMTP_ENV.MAIL_FROM, log: true, disabled: false });
    await mailer.send({ to: "x@example.com", subject: "s", text: "body text" });
  } finally {
    console.log = orig;
  }
  assert.ok(lines.every((l) => !/abcdefghijklmnop|body text/.test(l)));
});

test("Resend path is unchanged when MAIL_TRANSPORT is not smtp", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  const mailer = createMailer({ resendApiKey: "re_test", from: "ILEAD <noreply@example.com>", fetchImpl, smtp: mailTransportConfig({}), smtpTransport: recordingTransport() });
  await mailer.send({ to: "x@example.com", subject: "s", text: "t" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].init.headers.Authorization, "Bearer re_test");
});
