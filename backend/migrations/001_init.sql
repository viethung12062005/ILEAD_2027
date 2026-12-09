-- Initial schema, translated from the previous SQLite schema.
-- Timestamps are timestamptz; money stays in integer minor units (VND dong or USD cents), as before.

CREATE TABLE users (
  email      text PRIMARY KEY,
  created_at timestamptz NOT NULL
);

CREATE TABLE magic_links (
  token_hash text PRIMARY KEY,
  email      text NOT NULL,
  expires_at timestamptz NOT NULL,
  used       boolean NOT NULL DEFAULT false
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  email      text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE orders (
  code              text PRIMARY KEY,
  kind              text NOT NULL CHECK (kind IN ('merch', 'registration')),
  email             text NOT NULL,
  name              text NOT NULL,
  phone             text,
  items_json        text NOT NULL,
  amount            bigint NOT NULL CHECK (amount > 0),
  status            text NOT NULL CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'REVIEW')),
  note              text,
  created_at        timestamptz NOT NULL,
  expires_at        timestamptz NOT NULL,
  paid_at           timestamptz,
  payment_method    text NOT NULL DEFAULT 'vietqr',
  provider          text,
  provider_ref      text,
  provider_currency text NOT NULL DEFAULT 'vnd',
  provider_amount   bigint,
  checkin_token     text,
  poll_token_hash   text,
  package_id        text,
  voucher_code      text,
  half_choice       text,
  transfer_content  text,
  match_keys        text
);
CREATE INDEX orders_email ON orders (email);
CREATE INDEX orders_status_exp ON orders (status, expires_at);
CREATE UNIQUE INDEX orders_provider_ref_uniq ON orders (provider, provider_ref) WHERE provider_ref IS NOT NULL;

CREATE TABLE registrations (
  order_code text PRIMARY KEY REFERENCES orders (code),
  email      text NOT NULL,
  data_json  text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE payments (
  provider    text NOT NULL,
  txn_id      text NOT NULL,
  order_code  text,
  amount      bigint NOT NULL,
  content     text,
  result      text NOT NULL,
  raw_json    text NOT NULL,
  received_at timestamptz NOT NULL,
  PRIMARY KEY (provider, txn_id)
);

CREATE TABLE deal_slots (
  deal_id text PRIMARY KEY,
  total   integer NOT NULL,
  sold    integer NOT NULL DEFAULT 0
);

CREATE TABLE vouchers (
  code  text PRIMARY KEY,
  quota integer,
  used  integer NOT NULL DEFAULT 0
);
