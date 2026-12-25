-- Mails sent by hand (outside the system). A mark only records who and when; it never touches the system's own sent counters,
-- so a later real send stays possible. position 0 = the whole registration, 1 to 3 = one Combo 3 member.
CREATE TABLE IF NOT EXISTS registration_mail_marks (
  registration_code text NOT NULL REFERENCES registrations(code) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('result_pass', 'result_fail', 'payment_confirmed', 'payment_request')),
  position integer NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 3),
  via text NOT NULL DEFAULT 'manual',
  marks integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL,
  first_by text NOT NULL,
  last_at timestamptz NOT NULL,
  last_by text NOT NULL,
  last_note text,
  PRIMARY KEY (registration_code, kind, position)
);

ALTER TABLE registration_edits DROP CONSTRAINT IF EXISTS registration_edits_kind_check;
ALTER TABLE registration_edits ADD CONSTRAINT registration_edits_kind_check
  CHECK (kind IN ('fields', 'package', 'file', 'payment_mail', 'paid_mail', 'result_mail', 'mail_marked'));
