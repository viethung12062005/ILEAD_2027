ALTER TABLE orders ADD COLUMN payment_mail_count integer NOT NULL DEFAULT 0;
UPDATE orders SET payment_mail_count = 1 WHERE payment_mail_at IS NOT NULL;
