import { test } from "node:test";
import assert from "node:assert/strict";
import { createMail } from "../src/platform/mail.ts";

test("mail: off without settings, refused when set up by half", () => {
  assert.equal(createMail({}), null);
  assert.throws(() => createMail({ MAIL_FROM: "app@example.com" }), /Mail needs/);
  assert.throws(() => createMail({ RESEND_API_KEY: "k" }), /Mail needs/);
  assert.throws(() => createMail({ MAIL_FROM: "app@example.com", SMTP_USER: "app@example.com" }), /Mail needs/);
});

test("mail: the code goes to one address, and a refusal is an error without the server's words", async () => {
  const seen: any[] = [];
  const answer = (status: number) => (async (url: string, o: any) => { seen.push([url, JSON.parse(o.body)]); return new Response("secret detail", { status }); }) as unknown as typeof fetch;
  await createMail({ MAIL_FROM: "app@example.com", RESEND_API_KEY: "k" }, { fetch: answer(200) })!("ann@example.com", "123456");
  assert.deepEqual(seen[0][1].to, ["ann@example.com"]);
  assert.match(seen[0][1].text, /123456/);
  await assert.rejects(createMail({ MAIL_FROM: "app@example.com", RESEND_API_KEY: "k" }, { fetch: answer(500) })!("ann@example.com", "1"), (e: Error) => /500/.test(e.message) && !/secret/.test(e.message));

  const smtp = { MAIL_FROM: "app@example.com", SMTP_USER: "app@example.com", SMTP_PASS: "aa bb" };
  await assert.rejects(createMail(smtp, { transport: { sendMail: async () => { throw Object.assign(new Error("login app@example.com aabb"), { code: "EAUTH" }); } } })!("ann@example.com", "1"),
    (e: Error) => /EAUTH/.test(e.message) && !/aabb/.test(e.message));
});
