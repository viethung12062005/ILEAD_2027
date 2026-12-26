-- Shared merch voucher codes with a fixed quantity per campaign.
-- Keep merch_vouchers table and old columns readable for history.

ALTER TABLE merch_voucher_campaigns ADD COLUMN code text;

-- Backfill any existing campaigns with a deterministic unique 8-char A-Z0-9 code.
UPDATE merch_voucher_campaigns
SET code = upper('VC' || substring(md5(id) from 1 for 6))
WHERE code IS NULL;

ALTER TABLE merch_voucher_campaigns ALTER COLUMN code SET NOT NULL;
ALTER TABLE merch_voucher_campaigns
  ADD CONSTRAINT merch_voucher_campaigns_code_format
  CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z0-9]{4,20}$');

CREATE UNIQUE INDEX merch_voucher_campaigns_code_upper
  ON merch_voucher_campaigns (upper(code));

-- voucher_valid_until is no longer meaningful for shared codes; relax NOT NULL without breaking old rows.
ALTER TABLE merch_voucher_campaigns ALTER COLUMN voucher_valid_until DROP NOT NULL;

-- Shared codes live on merch_voucher_campaigns, not merch_vouchers: drop the old FK on merch_orders.voucher_code
-- and reference the campaign directly, plus track idempotent release.
ALTER TABLE merch_orders DROP CONSTRAINT IF EXISTS merch_orders_voucher_code_fkey;
ALTER TABLE merch_orders ADD COLUMN voucher_campaign_id text REFERENCES merch_voucher_campaigns(id);
ALTER TABLE merch_orders ADD COLUMN voucher_released_at timestamptz;
CREATE INDEX merch_orders_voucher_campaign ON merch_orders(voucher_campaign_id) WHERE voucher_campaign_id IS NOT NULL;
