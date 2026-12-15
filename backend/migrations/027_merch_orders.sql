-- Keep legacy orders intact, including their codes and poll tokens.
CREATE TABLE merch_orders (
  code text PRIMARY KEY, email text NOT NULL, name text NOT NULL, phone text,
  items_json text NOT NULL, amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL CHECK (status IN ('PENDING','PAID','EXPIRED','REVIEW')),
  note text, created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  paid_at timestamptz, payment_method text NOT NULL DEFAULT 'bank', provider text,
  provider_ref text, provider_currency text NOT NULL DEFAULT 'vnd', provider_amount bigint,
  poll_token_hash text, transfer_content text, match_keys text,
  confirmed_by text, cancelled_at timestamptz, cancelled_by text,
  paid_method text, paid_reference text, paid_note text
);
CREATE INDEX merch_orders_status_exp ON merch_orders(status, expires_at);
CREATE INDEX merch_orders_email ON merch_orders(email);
INSERT INTO merch_orders (code,email,name,phone,items_json,amount,status,note,created_at,expires_at,paid_at,
  payment_method,provider,provider_ref,provider_currency,provider_amount,poll_token_hash,transfer_content,match_keys,
  confirmed_by,cancelled_at,cancelled_by,paid_method,paid_reference,paid_note)
SELECT code,email,name,phone,items_json,amount,status,note,created_at,expires_at,paid_at,
  payment_method,provider,provider_ref,provider_currency,provider_amount,poll_token_hash,transfer_content,match_keys,
  confirmed_by,cancelled_at,cancelled_by,paid_method,paid_reference,paid_note FROM orders WHERE kind='merch';
