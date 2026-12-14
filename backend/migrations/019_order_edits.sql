-- Admin edits of a registration: every change is logged (who, when, what), and a package change that moves money
-- lands in the adjustments backlog as a refund or an extra payment for the OC to settle by hand.
ALTER TABLE order_adjustments DROP CONSTRAINT order_adjustments_kind_check;
ALTER TABLE order_adjustments ADD CONSTRAINT order_adjustments_kind_check
  CHECK (kind IN ('late_fine', 'cancellation', 'other', 'package_refund', 'package_topup'));

CREATE TABLE order_edits (
  id bigserial PRIMARY KEY,
  order_code text NOT NULL REFERENCES orders(code),
  at timestamptz NOT NULL DEFAULT now(),
  by_user text,
  kind text NOT NULL CHECK (kind IN ('fields', 'package', 'file')),
  changes text NOT NULL,   -- JSON; sensitive values (ID number, birth date, medical, emergency contact) hold the key name only
  note text
);
CREATE INDEX order_edits_order_idx ON order_edits (order_code, at);
