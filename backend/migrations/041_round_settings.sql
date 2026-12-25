/* Admin-controlled registration rounds. Additive and idempotent: an old backend ignores the new table and column, and the new backend
   works with an empty table (every round then follows the defaults in site-config.js).
   registration_rounds: one row per round that the OC changed. A round without a row follows the code defaults.
     mode      auto (follow the dates), open (open now whatever the dates), closed (closed whatever the dates)
     date_from, date_to   optional Vietnam-time days (YYYY-MM-DD) that replace the default window; NULL keeps the default
     packages  optional JSON array of package base ids on sale in this round; NULL keeps the default list
   registration_round_log: append-only history of every change (old and new value as JSON text).
   registrations.round_id: the round that made the package on sale when the registration was created; NULL for older rows. */
CREATE TABLE IF NOT EXISTS registration_rounds (
  round_id text PRIMARY KEY,
  mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'open', 'closed')),
  date_from text CHECK (date_from IS NULL OR date_from ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  date_to text CHECK (date_to IS NULL OR date_to ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  packages text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
CREATE TABLE IF NOT EXISTS registration_round_log (
  id bigserial PRIMARY KEY,
  round_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  by_user text NOT NULL,
  action text NOT NULL DEFAULT 'update',
  old_value text,
  new_value text,
  note text
);
CREATE INDEX IF NOT EXISTS registration_round_log_at ON registration_round_log (at DESC, id DESC);
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS round_id text;
