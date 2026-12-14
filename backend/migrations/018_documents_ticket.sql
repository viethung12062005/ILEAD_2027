-- "Add documents": a delegate who lost the browser tab proves the order with its code and the registration e-mail and gets a one-hour
-- upload ticket. Only the hash of the ticket is stored; it is separate from the poll token, so the delegate's own device keeps working.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS docs_token_hash text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS docs_token_expires_at timestamptz;
