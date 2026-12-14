ALTER TABLE order_adjustments DROP CONSTRAINT order_adjustments_kind_check;
ALTER TABLE order_adjustments ADD CONSTRAINT order_adjustments_kind_check
  CHECK (kind IN ('late_fine', 'cancellation', 'other', 'package_refund', 'package_topup', 'package_change'));
ALTER TABLE order_adjustments ADD COLUMN change_details jsonb;
