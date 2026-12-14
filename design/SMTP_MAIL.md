# Gmail SMTP mail transport: spec

Goal: let the backend send e-mail through Gmail SMTP (nodemailer) as an alternative to Resend, because the project has no domain to verify on Resend.

Repo: /home/hung/ILEAD_2027, branch feat/smtp-mail (already checked out; infra/staging.tf already has an uncommitted change for a staging_mail_disabled variable and MAIL_FROM: keep it, extend it, do not revert it).

Requirements (backend/ only plus the infra variable wiring below):
1. backend/src/mail.js: keep the current Resend path unchanged and default. Add an SMTP transport chosen by env MAIL_TRANSPORT=smtp (default "resend"). SMTP env vars: SMTP_HOST (default smtp.gmail.com), SMTP_PORT (default 465, secure when 465), SMTP_USER, SMTP_PASS (a Google App Password). MAIL_FROM stays the From header; for Gmail it must equal SMTP_USER's address (refuse at startup, with a clear message, when MAIL_TRANSPORT=smtp and a required value is missing; MAIL_DISABLED=true still wins and needs none of them).
2. The existing mail features must work on both transports: HTML body, subject, inline images / the QR (look at how the payment mail passes inline images today and map them to nodemailer cid attachments), the admin "test mail" and "payment-mail" routes. No change to the public mail function signatures.
3. Add the nodemailer dependency to backend/package.json and package-lock.json (pin an exact version, check npm audit shows no new high/critical issue).
4. Never log SMTP_PASS or the full message body; errors logged must not include credentials. Add a connect/socket timeout (10 s) so a slow SMTP cannot hang a request; failures must surface the same way a Resend failure does today.
5. Tests in backend/test (node:test, no network): transport selection, missing-config refusal, From check, a message built for SMTP carries the inline image as cid and the right headers (use nodemailer's jsonTransport or a stub, not a real server), Resend path unchanged, secrets never in logged output. `cd backend && npm test` must stay green (currently 275 pass).
6. Docs: backend/README.md env table and a short "Gmail SMTP" section (2-step verification, App Password at myaccount.google.com/apppasswords, Gmail limit about 500 mails a day, From must be the Gmail address, mail can land in spam without SPF/DKIM of an own domain). backend/.env.example gets placeholders only.
7. infra: in infra/staging.tf (and infra/main.tf for production, same pattern) add a variable mail_transport (default "resend") and pass MAIL_TRANSPORT as a Cloud Run env var; SMTP_USER as a plain env var from a new variable smtp_user (default ""); SMTP_PASS is a secret: it is read from staging_secrets / the existing secrets map by key name like RESEND_API_KEY (update the variable description lists). Run `terraform fmt` and `terraform validate` if terraform is installed. Never run terraform apply.
Do not commit or push. Do not touch web/. Report: files changed, test counts, anything you could not verify.
