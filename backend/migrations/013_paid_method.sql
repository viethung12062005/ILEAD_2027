-- How an order was paid: pay2s (settled by the Pay2S webhook) or manual (the OC marked it paid by hand).
-- NULL on orders paid before this migration, and on orders that are not paid yet.
ALTER TABLE orders
  ADD COLUMN paid_method text CHECK (paid_method IN ('pay2s', 'manual')),
  ADD COLUMN paid_reference text,
  ADD COLUMN paid_note text;
