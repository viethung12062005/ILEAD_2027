-- Rename registration tables while preserving their data and references.

ALTER TABLE registrations RENAME TO registration_forms;
ALTER TABLE registration_forms RENAME COLUMN order_code TO registration_code;
ALTER TABLE registration_forms RENAME CONSTRAINT registrations_pkey TO registration_forms_pkey;
ALTER TABLE registration_forms RENAME CONSTRAINT registrations_order_code_fkey TO registration_forms_registration_code_fkey;

ALTER TABLE orders RENAME TO registrations;
ALTER TABLE order_files RENAME TO registration_files;
ALTER TABLE order_adjustments RENAME TO registration_adjustments;
ALTER TABLE order_members RENAME TO registration_members;
ALTER TABLE order_edits RENAME TO registration_edits;

ALTER TABLE registration_files RENAME COLUMN order_code TO registration_code;
ALTER TABLE registration_adjustments RENAME COLUMN order_code TO registration_code;
ALTER TABLE registration_members RENAME COLUMN order_code TO registration_code;
ALTER TABLE registration_edits RENAME COLUMN order_code TO registration_code;
ALTER TABLE payments RENAME COLUMN order_code TO registration_code;

DO $$
DECLARE
  target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['registration_forms', 'registrations', 'registration_files',
    'registration_adjustments', 'registration_members', 'registration_edits', 'payments']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = current_schema() AND c.table_name = target_table AND c.column_name = 'order_id') THEN
      EXECUTE format('ALTER TABLE %I RENAME COLUMN order_id TO registration_id', target_table);
    END IF;
  END LOOP;
END;
$$;

ALTER INDEX IF EXISTS orders_email RENAME TO registrations_email;
ALTER INDEX IF EXISTS orders_provider_ref_uniq RENAME TO registrations_provider_ref_uniq;
ALTER INDEX IF EXISTS orders_status_exp RENAME TO registrations_status_exp;
ALTER INDEX IF EXISTS orders_cancel_pending_idx RENAME TO registrations_cancel_pending_idx;
ALTER INDEX IF EXISTS orders_idg_early_slot_uq RENAME TO registrations_idg_early_slot_uq;
ALTER INDEX IF EXISTS order_files_order RENAME TO registration_files_order;
ALTER INDEX IF EXISTS order_adjustments_kind_status_idx RENAME TO registration_adjustments_kind_status_idx;
ALTER INDEX IF EXISTS order_adjustments_one_cancellation RENAME TO registration_adjustments_one_cancellation;
ALTER INDEX IF EXISTS order_adjustments_order_idx RENAME TO registration_adjustments_order_idx;
ALTER INDEX IF EXISTS order_members_email RENAME TO registration_members_email;
ALTER INDEX IF EXISTS order_members_id RENAME TO registration_members_id;
ALTER INDEX IF EXISTS order_edits_order_idx RENAME TO registration_edits_order_idx;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('registration_files', 'order_files_kind_check', 'registration_files_kind_check'),
    ('registration_adjustments', 'order_adjustments_kind_check', 'registration_adjustments_kind_check'),
    ('registration_edits', 'order_edits_kind_check', 'registration_edits_kind_check')
  ) AS names(table_name, old_name, new_name)
  LOOP
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(item.table_name) AND conname = item.old_name) THEN
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', item.table_name, item.old_name, item.new_name);
    END IF;
  END LOOP;
END;
$$;

-- The migration runner wraps each file in one transaction and records it in schema_migrations.
-- Migration 022 stores roles, not permission strings; sync tables store no table-name values.
