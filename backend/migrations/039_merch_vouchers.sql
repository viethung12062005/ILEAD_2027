-- Merchandise voucher campaigns ("megalive"), claimed vouchers, campaign audit log, and voucher fields on merch_orders.
CREATE TABLE merch_voucher_campaigns (
  id text PRIMARY KEY,
  name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('amount', 'percent')),
  value bigint NOT NULL CHECK (value > 0),
  max_discount bigint CHECK (max_discount IS NULL OR max_discount > 0),
  min_amount bigint NOT NULL DEFAULT 0 CHECK (min_amount >= 0),
  total integer NOT NULL CHECK (total > 0),
  claimed integer NOT NULL DEFAULT 0 CHECK (claimed >= 0 AND claimed <= total),
  product_ids text[] CHECK (product_ids IS NULL OR cardinality(product_ids) > 0),
  voucher_valid_until timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'open', 'stopped')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (voucher_valid_until >= ends_at),
  CHECK (kind <> 'percent' OR (value >= 1 AND value <= 100))
);
CREATE INDEX merch_voucher_campaigns_state_time ON merch_voucher_campaigns(state, starts_at, ends_at);

CREATE TABLE merch_vouchers (
  code text PRIMARY KEY,
  campaign_id text NOT NULL REFERENCES merch_voucher_campaigns(id),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email <> ''),
  claimed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_order text REFERENCES merch_orders(code),
  UNIQUE (campaign_id, email)
);
CREATE INDEX merch_vouchers_campaign ON merch_vouchers(campaign_id);
CREATE INDEX merch_vouchers_email ON merch_vouchers(email);
CREATE INDEX merch_vouchers_used_order ON merch_vouchers(used_order) WHERE used_order IS NOT NULL;

CREATE TABLE merch_voucher_campaign_log (
  id bigserial PRIMARY KEY,
  campaign_id text NOT NULL REFERENCES merch_voucher_campaigns(id),
  action text NOT NULL,
  actor text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX merch_voucher_campaign_log_campaign ON merch_voucher_campaign_log(campaign_id, id DESC);

ALTER TABLE merch_orders ADD COLUMN voucher_code text REFERENCES merch_vouchers(code);
ALTER TABLE merch_orders ADD COLUMN discount bigint NOT NULL DEFAULT 0 CHECK (discount >= 0);
