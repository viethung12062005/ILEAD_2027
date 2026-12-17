-- Registration status model: IN_REVIEW, REJECTED, AWAITING_PAYMENT, PAID, CANCELLED, EXPIRED.
-- Mapping: PENDING + reviewed_at NULL -> IN_REVIEW, PENDING + reviewed_at -> AWAITING_PAYMENT, REVIEW -> IN_REVIEW, PAID -> PAID,
-- EXPIRED + cancelled_at or a "Cancelled..." note -> CANCELLED, other EXPIRED -> EXPIRED. Safe on an empty table. Down note: 030_status_model.down.md.
-- Old values: PENDING (reviewed_at NULL = in review, set = awaiting payment), REVIEW, PAID, EXPIRED. A cancelled_at stamp means CANCELLED.
DO $$
DECLARE
  unknown int;
BEGIN
  SELECT count(*) INTO unknown FROM registrations WHERE status NOT IN ('PENDING', 'REVIEW', 'PAID', 'EXPIRED');
  IF unknown > 0 THEN
    RAISE EXCEPTION 'migration 030: % registration(s) have an unknown status', unknown;
  END IF;
END;
$$;

ALTER TABLE registrations DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE registrations DROP CONSTRAINT IF EXISTS registrations_status_check;

UPDATE registrations SET status = CASE
  WHEN cancelled_at IS NOT NULL THEN 'CANCELLED'
  WHEN status = 'EXPIRED' AND note ILIKE 'cancelled%' THEN 'CANCELLED'
  WHEN status = 'PAID' THEN 'PAID'
  WHEN status = 'EXPIRED' THEN 'EXPIRED'
  WHEN status = 'REVIEW' THEN 'IN_REVIEW'
  WHEN reviewed_at IS NULL THEN 'IN_REVIEW'
  ELSE 'AWAITING_PAYMENT' END;

ALTER TABLE registrations ADD CONSTRAINT registrations_status_check
  CHECK (status IN ('IN_REVIEW', 'REJECTED', 'AWAITING_PAYMENT', 'PAID', 'CANCELLED', 'EXPIRED'));
ALTER TABLE registrations ADD COLUMN rejected_at timestamptz, ADD COLUMN rejected_by text, ADD COLUMN reject_reason text;

-- A cancelled paid registration keeps its paid_at; the old self-service cancel-request flow is gone.
DROP INDEX IF EXISTS registrations_cancel_pending_idx;
ALTER TABLE registrations
  DROP COLUMN IF EXISTS cancel_requested_at, DROP COLUMN IF EXISTS cancel_request_reason,
  DROP COLUMN IF EXISTS cancel_request_decided_at, DROP COLUMN IF EXISTS cancel_request_decision,
  DROP COLUMN IF EXISTS cancel_request_decided_by, DROP COLUMN IF EXISTS cancel_request_note,
  DROP COLUMN IF EXISTS slots_released_at;

-- The "cancellation" adjustment kind is gone. Existing rows stay as free-form notes.
DROP INDEX IF EXISTS registration_adjustments_one_cancellation;
ALTER TABLE registration_adjustments DROP CONSTRAINT IF EXISTS registration_adjustments_kind_check;
UPDATE registration_adjustments SET kind = 'other', reason = left('Cancellation: ' || reason, 500) WHERE kind = 'cancellation';
ALTER TABLE registration_adjustments ADD CONSTRAINT registration_adjustments_kind_check
  CHECK (kind IN ('late_fine', 'other', 'package_refund', 'package_topup', 'package_change'));
ALTER TABLE registration_adjustments DROP COLUMN IF EXISTS release_slot, DROP COLUMN IF EXISTS slot_released, DROP COLUMN IF EXISTS slot_release_note;

-- Audit of the "paid" mail, next to payment_mail_at / payment_mail_count.
ALTER TABLE registrations ADD COLUMN paid_mail_at timestamptz, ADD COLUMN paid_mail_by text, ADD COLUMN paid_mail_count integer NOT NULL DEFAULT 0;
ALTER TABLE registration_edits DROP CONSTRAINT IF EXISTS registration_edits_kind_check;
ALTER TABLE registration_edits ADD CONSTRAINT registration_edits_kind_check
  CHECK (kind IN ('fields', 'package', 'file', 'payment_mail', 'paid_mail'));

-- Every status change is written here by the one transition() helper.
CREATE TABLE registration_status_log (
  id bigserial PRIMARY KEY,
  registration_code text NOT NULL REFERENCES registrations(code),
  from_status text,
  to_status text NOT NULL,
  by text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  note text
);
CREATE INDEX registration_status_log_code_idx ON registration_status_log (registration_code, at);
INSERT INTO registration_status_log (registration_code, from_status, to_status, by, at, note)
  SELECT code, NULL, status, 'migration', created_at, 'status model backfill' FROM registrations;

-- The slot, one live ID per delegate and the sync worker only look at live rows.
CREATE INDEX registrations_status_idx ON registrations (status);
