ALTER TABLE order_edits DROP CONSTRAINT order_edits_kind_check;
ALTER TABLE order_edits ADD CONSTRAINT order_edits_kind_check
  CHECK (kind IN ('fields', 'package', 'file', 'payment_mail'));
