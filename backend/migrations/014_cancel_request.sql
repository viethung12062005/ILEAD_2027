-- Cancellation request: a delegate cannot cancel by themselves. They send a request and the OC decides.
-- The money side (fee, refund) stays manual and is tracked through order_adjustments (kind cancellation), not here.
ALTER TABLE orders
  ADD COLUMN cancel_requested_at timestamptz,
  ADD COLUMN cancel_request_reason text,
  ADD COLUMN cancel_request_decided_at timestamptz,
  ADD COLUMN cancel_request_decision text CHECK (cancel_request_decision IN ('approved', 'declined')),
  ADD COLUMN cancel_request_decided_by text,
  ADD COLUMN cancel_request_note text;
CREATE INDEX orders_cancel_pending_idx ON orders (cancel_requested_at) WHERE cancel_requested_at IS NOT NULL AND cancel_request_decision IS NULL;
