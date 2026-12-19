-- How a registrant found the conference. Filled only when the registrant ticked the optional box on the form; NULL otherwise.
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS attribution jsonb;

-- Anonymous form drop-off: one counter per form step reached, in the same daily counters as visits.
ALTER TABLE track_daily DROP CONSTRAINT IF EXISTS track_daily_kind_check;
ALTER TABLE track_daily ADD CONSTRAINT track_daily_kind_check CHECK (kind IN ('view', 'click', 'order', 'step'));
