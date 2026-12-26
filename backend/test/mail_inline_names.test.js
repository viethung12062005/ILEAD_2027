import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { DEFAULTS, renderMail } from "../src/mail_template.js";
import { INLINE_ASSET_NAMES } from "../src/mail_result.js";
import { buildRawMessage, createMailer, mailTransportConfig } from "../src/mail.js";

const QR_BUF = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "binary");
const CUSTOM_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const CUSTOM_JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

const SAMPLE_VARS = {
  name: "Nguyen Minh",
  code: "ILD-001",
  amount: "1,500,000 VND",
  memo: "ILD001 NGUYEN MINH",
  bank: "TCB",
  account: "19001234567890",
  holder: "AIESEC IN VIETNAM",
  due_date: "2027-01-15",
  package_name: "Early Bird",
  round_name: "Early Bird"
};

const SMTP_ENV = {
  MAIL_TRANSPORT: "smtp",
  SMTP_USER: "ocilead2027@gmail.com",
  SMTP_PASS: "abcd efgh ijkl mnop",
  MAIL_FROM: "ILEAD 2027 <ocilead2027@gmail.com>"
};

function cidsInHtml(html) {
  return [...new Set([...html.matchAll(/src="cid:([^"]+)"/g)].map((m) => m[1]))];
}

test("renderMail names all bundled inline images and QR code and keeps every cid resolvable", () => {
  const mail = renderMail(DEFAULTS.result_pass, SAMPLE_VARS, { qr: QR_BUF, templateKey: "result_pass" });
  const byName = new Map(mail.images.map((i) => [i.filename, i]));
  assert.deepEqual([...byName.keys()].sort(), [
    "AIESEC.png",
    "Our National Partners.gif",
    "PAVE THE WAY.jpg",
    "Payment QR.gif"
  ]);
  assert.equal(byName.get("PAVE THE WAY.jpg").type, "image/jpeg");
  assert.equal(byName.get("Payment QR.gif").type, "image/gif");
  assert.equal(byName.get("AIESEC.png").type, "image/png");
  assert.equal(byName.get("Our National Partners.gif").type, "image/gif");

  const htmlCids = cidsInHtml(mail.html);
  const imageCids = mail.images.map((i) => i.cid);
  assert.deepEqual([...htmlCids].sort(), [...imageCids].sort());
});

test("inline image names are matched by asset content, not position, and other images get sensible English names", () => {
  const assets = [...INLINE_ASSET_NAMES.entries()];
  const headerUri = assets.find(([, name]) => name === "PAVE THE WAY.jpg")[0];
  const partnersUri = assets.find(([, name]) => name === "Our National Partners.gif")[0];
  const body_html = [
    `<p><img src="${CUSTOM_PNG}" alt="custom"></p>`,
    `<p><img src="${partnersUri}" alt="partners"></p>`,
    `<p><img src="${headerUri}" alt="banner"></p>`,
    `<p><img src="${CUSTOM_JPG}" alt="photo"></p>`
  ].join("\n");

  const mail = renderMail({ subject: "Test", body_html }, SAMPLE_VARS, { templateKey: "result_fail" });
  assert.deepEqual(
    mail.images.map((i) => [i.filename, i.type]),
    [
      ["Image 1.png", "image/png"],
      ["Our National Partners.gif", "image/gif"],
      ["PAVE THE WAY.jpg", "image/jpeg"],
      ["Image 2.jpg", "image/jpeg"]
    ]
  );
  assert.deepEqual(cidsInHtml(mail.html).sort(), mail.images.map((i) => i.cid).sort());
});

test("SMTP/nodemailer MIME output carries quoted inline filenames and matching Content-ID headers", async () => {
  const mail = renderMail(DEFAULTS.result_pass, SAMPLE_VARS, { qr: QR_BUF, templateKey: "result_pass" });
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  let rawMime = "";
  const wrapped = {
    sendMail: async (opts) => {
      const info = await transport.sendMail(opts);
      rawMime = info.message.toString("utf8");
      return info;
    }
  };
  const mailer = createMailer({ smtp: mailTransportConfig(SMTP_ENV), smtpTransport: wrapped, from: SMTP_ENV.MAIL_FROM });
  await mailer.send({ to: "dele@example.com", ...mail });

  for (const img of mail.images) {
    const escaped = img.filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const quoted = img.filename.includes(" ") ? `"${escaped}"` : `"?${escaped}"?`;
    assert.match(rawMime, new RegExp(`Content-Disposition:\\s*inline;\\s*filename=${quoted}`));
    assert.match(rawMime, new RegExp(`Content-ID:\\s*<${img.cid}>`));
  }
});

test("Gmail raw MIME builder and Resend transport preserve inline filenames and sanitize header values", async () => {
  const mail = renderMail(DEFAULTS.result_pass, SAMPLE_VARS, { qr: QR_BUF, templateKey: "result_pass" });
  const raw = buildRawMessage({ from: SMTP_ENV.MAIL_FROM, to: "dele@example.com", ...mail });
  for (const img of mail.images) {
    assert.ok(raw.includes(`Content-Type: ${img.type}; name="${img.filename}"`), `missing Content-Type name for ${img.filename}`);
    assert.ok(raw.includes(`Content-Disposition: inline; filename="${img.filename}"`), `missing Content-Disposition filename for ${img.filename}`);
    assert.ok(raw.includes(`Content-ID: <${img.cid}>`), `missing Content-ID for ${img.cid}`);
  }

  const injected = buildRawMessage({
    from: "a@b.c",
    to: "x@example.com",
    subject: "s",
    text: "t",
    html: '<img src="cid:pic1">',
    images: [{ cid: "pic1", filename: 'bad"\r\nX-Evil: 1.jpg', type: "image/jpeg", data: Buffer.from([1, 2, 3]) }]
  });
  assert.ok(!/\r\nX-Evil:/i.test(injected));

  const resendCalls = [];
  const mailer = createMailer({
    resendApiKey: "re_test",
    from: SMTP_ENV.MAIL_FROM,
    fetchImpl: async (url, init) => {
      resendCalls.push({ url: String(url), body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ id: "1" }) };
    }
  });
  await mailer.send({ to: "dele@example.com", ...mail });
  assert.equal(resendCalls.length, 1);
  assert.deepEqual(
    resendCalls[0].body.attachments.map((a) => [a.filename, a.content_type, a.content_id]).sort(),
    mail.images.map((i) => [i.filename, i.type, i.cid]).sort()
  );
});

test("renderMail links the banner and partners via https siteUrl and keeps QR and logo attached", () => {
  const mail = renderMail(DEFAULTS.result_pass, SAMPLE_VARS, {
    qr: QR_BUF,
    siteUrl: "https://ilead.example/nested/path/",
    templateKey: "result_pass"
  });
  assert.ok(mail.html.includes('src="https://ilead.example/mail/pave-the-way.jpg"'));
  assert.match(mail.html, /<img src="https:\/\/ilead\.example\/mail\/pave-the-way\.jpg" alt="ILEAD 2027: Pave the Way" width="586"/);
  assert.deepEqual(
    mail.images.map((i) => i.filename).sort(),
    ["AIESEC.png", "Payment QR.gif"]
  );
  assert.match(mail.html, /<img src="https:\/\/ilead\.example\/mail\/our-national-partners\.gif" alt="Our National Partners" width="420"/);
  assert.ok(!mail.images.some((i) => i.filename === "Our National Partners.gif"));
  assert.ok(!mail.images.some((i) => i.filename === "PAVE THE WAY.jpg"));
  assert.deepEqual(cidsInHtml(mail.html).sort(), mail.images.map((i) => i.cid).sort());

  const localMail = renderMail(DEFAULTS.result_pass, SAMPLE_VARS, {
    qr: QR_BUF,
    siteUrl: "http://localhost:5170",
    templateKey: "result_pass"
  });
  assert.ok(!localMail.html.includes("/mail/pave-the-way.jpg"));
  assert.ok(!localMail.html.includes("/mail/our-national-partners.gif"));
  assert.deepEqual(
    localMail.images.map((i) => i.filename).sort(),
    ["AIESEC.png", "Our National Partners.gif", "PAVE THE WAY.jpg", "Payment QR.gif"]
  );
  assert.deepEqual(cidsInHtml(localMail.html).sort(), localMail.images.map((i) => i.cid).sort());
});

test("saved banner and partner data URIs link to https siteUrl and keep custom images attached", () => {
  const assets = [...INLINE_ASSET_NAMES.entries()];
  const headerUri = assets.find(([, name]) => name === "PAVE THE WAY.jpg")[0];
  const partnersUri = assets.find(([, name]) => name === "Our National Partners.gif")[0];
  const body_html = [
    `<p><img src="${headerUri}" alt="Saved Banner" width="586"></p>`,
    `<p><img src="${CUSTOM_PNG}" alt="custom"></p>`,
    `<p><img src="${partnersUri}" alt="partners"></p>`
  ].join("\n");

  const mail = renderMail({ subject: "Saved", body_html }, SAMPLE_VARS, {
    siteUrl: "https://ilead.example",
    templateKey: "result_fail"
  });
  assert.match(mail.html, /<img src="https:\/\/ilead\.example\/mail\/pave-the-way\.jpg" alt="Saved Banner" width="586"/);
  assert.match(mail.html, /<img src="https:\/\/ilead\.example\/mail\/our-national-partners\.gif" alt="partners"/);
  assert.ok(!mail.images.some((i) => i.filename === "Our National Partners.gif"));
  assert.deepEqual(
    mail.images.map((i) => [i.filename, i.type]),
    [["Image 1.png", "image/png"]]
  );
  assert.ok(!mail.images.some((i) => i.filename === "PAVE THE WAY.jpg"));
  assert.deepEqual(cidsInHtml(mail.html).sort(), mail.images.map((i) => i.cid).sort());
});

test("web/public/mail/pave-the-way.jpg matches the bundled banner data URI byte-for-byte", () => {
  const headerUri = [...INLINE_ASSET_NAMES.entries()].find(([, name]) => name === "PAVE THE WAY.jpg")?.[0];
  assert.ok(headerUri, "banner data URI should exist in INLINE_ASSET_NAMES");
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(headerUri);
  assert.ok(m, "banner data URI should be a base64 JPEG");
  const uriBytes = Buffer.from(m[1], "base64");
  const fileBytes = fs.readFileSync(new URL("../../web/public/mail/pave-the-way.jpg", import.meta.url));
  assert.equal(fileBytes[0], 0xff);
  assert.equal(fileBytes[1], 0xd8);
  assert.equal(fileBytes.equals(uriBytes), true);
  assert.equal(fileBytes.toString("base64"), m[1]);
});

test("the public partner GIF preserves the bundled data URI bytes and animation frames", () => {
  const partnersUri = [...INLINE_ASSET_NAMES].find(([, name]) => name === "Our National Partners.gif")?.[0];
  assert.ok(partnersUri, "partner data URI should exist in INLINE_ASSET_NAMES");
  const match = /^data:image\/gif;base64,([A-Za-z0-9+/=]+)$/.exec(partnersUri);
  assert.ok(match, "partner data URI should be a base64 GIF");
  const uriBytes = Buffer.from(match[1], "base64");
  const fileBytes = fs.readFileSync(new URL("../../web/public/mail/our-national-partners.gif", import.meta.url));
  assert.match(fileBytes.toString("ascii", 0, 6), /^GIF8[79]a$/);
  assert.equal(fileBytes.equals(uriBytes), true);
  assert.equal(fileBytes.toString("base64"), match[1]);

  // Include the four-byte block length to exclude a stray 0x21 0xF9 in the compressed pixels.
  const marker = Buffer.from([0x21, 0xf9, 0x04]);
  const countFrames = (bytes) => {
    let count = 0;
    for (let at = bytes.indexOf(marker); at !== -1; at = bytes.indexOf(marker, at + 1)) count++;
    return count;
  };
  const frames = countFrames(fileBytes);
  assert.ok(frames > 1);
  assert.equal(frames, countFrames(uriBytes));
});
