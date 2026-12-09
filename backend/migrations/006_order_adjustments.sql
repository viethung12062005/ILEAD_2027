-- Late fines and cancellations are handled by hand by the OC. Every case is kept for good: rows are never deleted,
-- voiding is a status change with a reason.
CREATE TABLE order_adjustments (
  id text PRIMARY KEY,
  seq bigserial NOT NULL,
  order_code text NOT NULL REFERENCES orders(code),
  kind text NOT NULL CHECK (kind IN ('late_fine', 'cancellation', 'other')),
  amount bigint NOT NULL CHECK (amount >= 0),
  suggested_amount bigint CHECK (suggested_amount IS NULL OR suggested_amount >= 0),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'collected', 'refunded', 'waived', 'voided')),
  release_slot boolean NOT NULL DEFAULT false,   -- what the admin asked for (cancellation: default true)
  slot_released boolean NOT NULL DEFAULT false,  -- what really happened
  slot_release_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  notified_at timestamptz,
  void_reason text
);
CREATE INDEX order_adjustments_order_idx ON order_adjustments (order_code, created_at);
CREATE INDEX order_adjustments_kind_status_idx ON order_adjustments (kind, status);
-- At most one active (not voided) cancellation per order, enforced by the database too.
CREATE UNIQUE INDEX order_adjustments_one_cancellation ON order_adjustments (order_code) WHERE kind = 'cancellation' AND status <> 'voided';

ALTER TABLE orders ADD COLUMN cancelled_at timestamptz, ADD COLUMN cancelled_by text, ADD COLUMN slots_released_at timestamptz;
