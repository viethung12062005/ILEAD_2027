-- Voucher type "amount": a fixed amount in VND taken off the package price (field amount_off).
ALTER TABLE vouchers DROP CONSTRAINT IF EXISTS vouchers_type_check;
ALTER TABLE vouchers ADD CONSTRAINT vouchers_type_check CHECK (type IS NULL OR type IN ('unlock', 'percent', 'price', 'amount'));
ALTER TABLE vouchers ADD COLUMN amount_off bigint CHECK (amount_off IS NULL OR amount_off > 0);
