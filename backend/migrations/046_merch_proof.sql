-- Transfer proof uploaded by the buyer, and the admin's final "completed" mark.
ALTER TABLE merch_orders ADD COLUMN proof_key text;
ALTER TABLE merch_orders ADD COLUMN proof_type text;
ALTER TABLE merch_orders ADD COLUMN proof_at timestamptz;
ALTER TABLE merch_orders ADD COLUMN completed_at timestamptz;
ALTER TABLE merch_orders ADD COLUMN completed_by text;
