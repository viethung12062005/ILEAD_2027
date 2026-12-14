-- E-mail templates the OC edits in the admin (body pasted from Google Docs), with a history of every save.
-- Pay2S: the memo, QR text and e-mail time of an approved registration.
CREATE TABLE IF NOT EXISTS mail_templates (
  key        text PRIMARY KEY,
  subject    text NOT NULL,
  body_html  text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE TABLE IF NOT EXISTS mail_template_history (
  id         bigserial PRIMARY KEY,
  key        text NOT NULL,
  subject    text NOT NULL,
  body_html  text NOT NULL,
  saved_at   timestamptz NOT NULL DEFAULT now(),
  saved_by   text
);
CREATE INDEX IF NOT EXISTS mail_template_history_key_idx ON mail_template_history (key, id DESC);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_mail_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_qr text;
