-- Buyer details asked by the finance merch form: LC, function, Facebook, registration status, VAT invoice, and a note.
ALTER TABLE merch_orders ADD COLUMN lc text;
ALTER TABLE merch_orders ADD COLUMN aiesec_function text;
ALTER TABLE merch_orders ADD COLUMN facebook text;
ALTER TABLE merch_orders ADD COLUMN registered boolean;
ALTER TABLE merch_orders ADD COLUMN vat_invoice boolean NOT NULL DEFAULT false;
ALTER TABLE merch_orders ADD COLUMN vat_address text;
ALTER TABLE merch_orders ADD COLUMN remark text;
ALTER TABLE merch_orders ADD COLUMN vat_company text;
ALTER TABLE merch_orders ADD COLUMN vat_tax_code text;
ALTER TABLE merch_orders ADD COLUMN vat_email text;
