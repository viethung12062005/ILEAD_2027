-- Ledger vocabulary for registration_adjustments (design/LIFECYCLE_PLAN.md Q6).
-- Kinds:    package_refund -> refund (out), package_topup -> package_diff (in), a former cancellation row (kept by 030 as "other" with a
--           "Cancellation: " reason) that carries money and has no refund yet -> refund (out). late_fine, other, package_change stay.
--           New kind: cancellation_fee (in).
-- Statuses: recorded -> pending, collected and refunded -> done, waived and voided stay.
-- New columns: direction (in = the OC collects, out = the OC pays back), reference (bank reference), done_at / done_by, and the old
-- kind and status in legacy_kind / legacy_status so the mapping can be reversed (kept for one release). Safe on an empty table.
ALTER TABLE registration_adjustments
  ADD COLUMN legacy_kind text, ADD COLUMN legacy_status text,
  ADD COLUMN direction text, ADD COLUMN reference text,
  ADD COLUMN done_at timestamptz, ADD COLUMN done_by text;

UPDATE registration_adjustments SET legacy_kind = kind, legacy_status = status;

-- The old kind and status CHECKs have different names on different databases; drop whichever of them exist.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = to_regclass('registration_adjustments') AND contype = 'c' AND pg_get_constraintdef(oid) ~ '^CHECK \(+(kind|status) '
  LOOP
    EXECUTE format('ALTER TABLE registration_adjustments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END;
$$;

-- A cancellation that was recorded with money and has no refund row yet becomes a refund (its amount was the refund the OC gave back).
UPDATE registration_adjustments a SET kind = 'refund', legacy_kind = 'cancellation'
  WHERE a.kind = 'other' AND a.reason LIKE 'Cancellation: %' AND a.amount > 0 AND a.status <> 'voided'
    AND NOT EXISTS (SELECT 1 FROM registration_adjustments r WHERE r.registration_code = a.registration_code AND r.kind IN ('refund', 'package_refund') AND r.status <> 'voided');
UPDATE registration_adjustments SET kind = 'refund' WHERE kind = 'package_refund';
UPDATE registration_adjustments SET kind = 'package_diff' WHERE kind = 'package_topup';

UPDATE registration_adjustments SET status = CASE status WHEN 'recorded' THEN 'pending' WHEN 'collected' THEN 'done' WHEN 'refunded' THEN 'done' ELSE status END;
UPDATE registration_adjustments SET done_at = updated_at, done_by = updated_by WHERE status = 'done';
UPDATE registration_adjustments SET direction = CASE WHEN kind = 'refund' THEN 'out' ELSE 'in' END;

ALTER TABLE registration_adjustments ALTER COLUMN direction SET NOT NULL, ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE registration_adjustments
  ADD CONSTRAINT registration_adjustments_kind_check CHECK (kind IN ('late_fine', 'cancellation_fee', 'package_diff', 'refund', 'other', 'package_change')),
  ADD CONSTRAINT registration_adjustments_status_check CHECK (status IN ('pending', 'done', 'waived', 'voided')),
  ADD CONSTRAINT registration_adjustments_direction_check CHECK (direction IN ('in', 'out')),
  ADD CONSTRAINT registration_adjustments_reference_check CHECK (reference IS NULL OR length(reference) <= 120);

-- At most one active cancellation fee per registration. (The old one-cancellation index went with migration 030.)
CREATE UNIQUE INDEX registration_adjustments_one_cancellation_fee ON registration_adjustments (registration_code)
  WHERE kind = 'cancellation_fee' AND status <> 'voided';
