/* Push topics a person has switched off, and the reminders already sent for an agenda item at a given start time (a moved item reminds again). */
ALTER TABLE participants ADD COLUMN notify_off text[] NOT NULL DEFAULT '{}';
CREATE TABLE agenda_reminders (
  item_id text NOT NULL REFERENCES agenda_items ON DELETE CASCADE, starts_at timestamptz NOT NULL, sent_at timestamptz NOT NULL,
  PRIMARY KEY (item_id, starts_at)
);
