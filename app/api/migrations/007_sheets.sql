/* Google Sheets next to the app. sheet_rows.base holds, per cell, the last value both sides agreed on. */
CREATE TABLE sheet_rows (
  tab text NOT NULL, row_id text NOT NULL, base jsonb NOT NULL DEFAULT '{}',
  /* Agenda only: cells changed in the sheet that wait for "Publish". is_new: the app does not know the row yet. */
  draft jsonb, is_new boolean NOT NULL DEFAULT false, PRIMARY KEY (tab, row_id)
);
CREATE TABLE sheet_conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tab text NOT NULL, row_id text NOT NULL, label text NOT NULL, field text NOT NULL,
  app text NOT NULL, sheet text NOT NULL, at timestamptz NOT NULL, UNIQUE (tab, row_id, field)
);
/* paused: { reason, people, kind, hash, cells }. accepted: the hash of the big change a person allowed. written: hash of the last content of a live tab. */
CREATE TABLE sheet_tabs (tab text PRIMARY KEY, rows int NOT NULL DEFAULT 0, last_at timestamptz, paused jsonb, accepted text, written text);
CREATE TABLE sheet_state (id int PRIMARY KEY CHECK (id = 1), last_at timestamptz, last_error text);
