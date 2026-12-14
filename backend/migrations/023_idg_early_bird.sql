-- IDG Early Bird: the first N international registrations pay the Early Bird price. A slot number (1..N) is held by an order in
-- orders.idg_early_slot and set back to NULL when the order expires or is cancelled, so the number is free for the next registrant.
-- The partial unique index makes it impossible for two live orders to hold the same slot, whatever the application does.
-- Idempotent and additive: safe on a live database (nullable column, no rewrite, no default).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS idg_early_slot smallint;
CREATE UNIQUE INDEX IF NOT EXISTS orders_idg_early_slot_uq ON orders (idg_early_slot) WHERE idg_early_slot IS NOT NULL;
