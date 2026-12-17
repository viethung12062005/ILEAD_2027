# Down note for 030_status_model.sql

Migrations here are forward-only (the runner applies `*.sql` files in order, so this file is never run). To go back by hand, run the SQL
below in one transaction on a database that was backed up first. It is lossy: rejected and cancelled information has no old equivalent.

```sql
BEGIN;
ALTER TABLE registrations DROP CONSTRAINT registrations_status_check;
-- PENDING + reviewed_at NULL was "in review"; PENDING + reviewed_at was "approved". REJECTED and CANCELLED become EXPIRED (cancelled_at, rejected_at stay).
UPDATE registrations SET status = CASE
  WHEN status IN ('IN_REVIEW', 'AWAITING_PAYMENT') THEN 'PENDING'
  WHEN status IN ('REJECTED', 'CANCELLED') THEN 'EXPIRED'
  ELSE status END;
ALTER TABLE registrations ADD CONSTRAINT orders_status_check CHECK (status IN ('PENDING', 'REVIEW', 'PAID', 'EXPIRED'));
DROP TABLE registration_status_log;
DROP INDEX IF EXISTS registrations_status_idx;
ALTER TABLE registrations DROP COLUMN rejected_at, DROP COLUMN rejected_by, DROP COLUMN reject_reason,
  DROP COLUMN paid_mail_at, DROP COLUMN paid_mail_by, DROP COLUMN paid_mail_count;
-- The dropped cancel-request columns, the cancellation adjustment kind and its release_slot columns are not restored (they held no data on
-- production: 22 rows, all PENDING, none cancelled, no adjustments). Restore them from the backup if they are ever needed.
COMMIT;
```

Also revert 029_drop_registration_kind.sql the same way (add `kind text NOT NULL DEFAULT 'registration'` back) if you go below 029.
