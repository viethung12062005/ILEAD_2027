# Down note for 031_ledger.sql and 032_attachments_vat.sql

Migrations here are forward-only (the runner applies `*.sql` files in order, so this file is never run). To go back by hand, run the SQL
below in one transaction on a database that was backed up first. 031 kept the old kind and status in `legacy_kind` and `legacy_status`, so the
old vocabulary is restored exactly; rows created after 031 (`cancellation_fee`, new `refund` rows) have no legacy value and are mapped best effort.

```sql
BEGIN;
DROP TABLE registration_attachments;                      -- 032 (files in storage stay; the keys are lost with the table)
ALTER TABLE registrations DROP COLUMN vat_document_at, DROP COLUMN vat_document_by;
DROP INDEX registration_adjustments_one_cancellation_fee; -- 031
ALTER TABLE registration_adjustments DROP CONSTRAINT IF EXISTS registration_adjustments_kind_check, DROP CONSTRAINT IF EXISTS registration_adjustments_status_check;
UPDATE registration_adjustments SET
  kind = COALESCE(legacy_kind, CASE kind WHEN 'refund' THEN 'package_refund' WHEN 'package_diff' THEN 'package_topup' ELSE 'other' END),
  status = COALESCE(legacy_status, CASE status WHEN 'done' THEN 'collected' WHEN 'pending' THEN 'recorded' ELSE status END);
ALTER TABLE registration_adjustments ADD CONSTRAINT registration_adjustments_kind_check CHECK (kind IN ('late_fine', 'cancellation', 'other', 'package_refund', 'package_topup', 'package_change'));
ALTER TABLE registration_adjustments ADD CONSTRAINT registration_adjustments_status_check CHECK (status IN ('recorded', 'collected', 'refunded', 'waived', 'voided'));
ALTER TABLE registration_adjustments DROP COLUMN legacy_kind, DROP COLUMN legacy_status, DROP COLUMN direction, DROP COLUMN reference, DROP COLUMN done_at, DROP COLUMN done_by;
COMMIT;
```
