-- Vouchers become database-managed (admin API). site-config.js only seeds codes that do not exist yet.
-- quota and used keep their meaning; the atomic claim/release statements are unchanged.
-- type stays nullable so rows created before this migration can be told apart (the seed fills them in once).

ALTER TABLE vouchers
  ADD COLUMN label          text,
  ADD COLUMN type           text CHECK (type IN ('unlock', 'percent', 'price')),
  ADD COLUMN percent        integer CHECK (percent IS NULL OR (percent BETWEEN 1 AND 100)),
  ADD COLUMN price_json     text,
  ADD COLUMN applies_to     text NOT NULL DEFAULT '[]',
  ADD COLUMN delegate_types text NOT NULL DEFAULT '[]',
  ADD COLUMN regions        text,
  ADD COLUMN entities       text,
  ADD COLUMN valid_from     date,
  ADD COLUMN valid_until    date,
  ADD COLUMN active         boolean NOT NULL DEFAULT true,
  ADD COLUMN updated_at     timestamptz,
  ADD COLUMN updated_by     text;
