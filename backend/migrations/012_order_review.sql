-- OC review step: the OC approves a registration form before the delegate is asked to pay.
-- reviewed_at NULL = still in review (every order created before this migration is shown as in_review).
ALTER TABLE orders ADD COLUMN reviewed_at timestamptz, ADD COLUMN reviewed_by text;
