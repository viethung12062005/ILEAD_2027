-- Phase 5: result_pass and result_fail mails sent with explicit confirmation.
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS result_mail_sent_at timestamptz;

ALTER TABLE registration_edits DROP CONSTRAINT IF EXISTS registration_edits_kind_check;
ALTER TABLE registration_edits ADD CONSTRAINT registration_edits_kind_check
  CHECK (kind IN ('fields', 'package', 'file', 'payment_mail', 'paid_mail', 'result_mail'));
