/* Operations for the onsite OC screens. Additive only: the previous release keeps working on this schema. */
/* edited: website fields the OC corrected by hand, which the sync then leaves alone. */
ALTER TABLE participants ADD COLUMN away_reason text, ADD COLUMN left_at timestamptz, ADD COLUMN erased boolean NOT NULL DEFAULT false, ADD COLUMN edited text[] NOT NULL DEFAULT '{}';

/* Per-person overrides of presence on one day (kind stay) or of breakfast eligibility (kind breakfast). Removal is soft. */
CREATE TABLE stay_exceptions (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('stay','breakfast')), day date NOT NULL, allow boolean NOT NULL,
  reason text NOT NULL, by text NOT NULL, at timestamptz NOT NULL, removed_at timestamptz
);
CREATE UNIQUE INDEX stay_exceptions_live ON stay_exceptions (participant_id, kind, day) WHERE removed_at IS NULL;

ALTER TABLE scans ADD COLUMN undone_at timestamptz, ADD COLUMN undone_by text, ADD COLUMN undo_reason text;

CREATE TABLE room_state (
  group_id text PRIMARY KEY REFERENCES groups ON DELETE CASCADE,
  ready boolean NOT NULL DEFAULT false, next_update_at timestamptz, luggage text, floor text,
  key_state text NOT NULL DEFAULT 'desk' CHECK (key_state IN ('desk','out','back')),
  key_person uuid REFERENCES participants ON DELETE SET NULL, key_at timestamptz,
  check_status text NOT NULL DEFAULT 'none' CHECK (check_status IN ('none','fine','problem')),
  check_note text, check_at timestamptz, help_id uuid
);
CREATE TABLE devices (device text PRIMARY KEY, operator text NOT NULL, checkpoint text NOT NULL, unsent int NOT NULL, seen_at timestamptz NOT NULL);
CREATE TABLE unlisted (
  id uuid PRIMARY KEY, checkpoint text NOT NULL, name text NOT NULL, committee text NOT NULL, note text,
  at timestamptz NOT NULL, operator text NOT NULL, outcome text
);
CREATE TABLE bus_state (
  group_id text PRIMARY KEY REFERENCES groups ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','boarding','departed','arrived','cancelled')),
  departs_at timestamptz, place text, plate text, note text,
  report_count int, report_note text, report_by text, report_at timestamptz
);
CREATE TABLE shifts (
  id uuid PRIMARY KEY, station text NOT NULL, place text NOT NULL, role text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at), brief text NOT NULL DEFAULT '',
  person_id uuid REFERENCES participants ON DELETE SET NULL, backup_id uuid REFERENCES participants ON DELETE SET NULL,
  reminded_at timestamptz
);
CREATE INDEX shifts_person ON shifts (person_id);
CREATE INDEX shifts_start ON shifts (starts_at);

/* A scheduled message has at = 'infinity' until it is sent, so a release that only knows "at <= now" never shows it early. */
ALTER TABLE messages
  ADD COLUMN exclude text[] NOT NULL DEFAULT '{}', ADD COLUMN ack boolean NOT NULL DEFAULT false, ADD COLUMN send_at timestamptz,
  ADD COLUMN state text NOT NULL DEFAULT 'sent' CHECK (state IN ('scheduled','sent','cancelled')),
  ADD COLUMN recipients int, ADD COLUMN asked text[], ADD COLUMN asked_exclude text[];
CREATE INDEX messages_due ON messages (send_at) WHERE state = 'scheduled';
CREATE TABLE message_seen (
  message_id bigint NOT NULL REFERENCES messages ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE, at timestamptz NOT NULL,
  PRIMARY KEY (message_id, participant_id)
);

ALTER TABLE help_requests
  ADD COLUMN team text, ADD COLUMN taken_by text, ADD COLUMN taken_at timestamptz,
  ADD COLUMN reopened int NOT NULL DEFAULT 0, ADD COLUMN answered_at timestamptz, ADD COLUMN history jsonb NOT NULL DEFAULT '[]';

CREATE TABLE incidents (
  id uuid PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('health','safety','missing','conduct','venue','other')),
  severity text NOT NULL CHECK (severity IN ('low','high')), title text NOT NULL, place text NOT NULL,
  person_id uuid REFERENCES participants ON DELETE SET NULL, state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  opened_at timestamptz NOT NULL, opened_by text NOT NULL
);
CREATE TABLE incident_notes (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, incident_id uuid NOT NULL REFERENCES incidents ON DELETE CASCADE,
  text text NOT NULL, by text NOT NULL, at timestamptz NOT NULL
);

CREATE TABLE meal_counts (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, item_id text NOT NULL, count int NOT NULL CHECK (count >= 0),
  note text, by text NOT NULL, at timestamptz NOT NULL
);
ALTER TABLE breakfast_days ADD COLUMN reminded_at timestamptz;

CREATE TABLE job_runs (name text PRIMARY KEY, last_run_at timestamptz NOT NULL, last_error text);

ALTER TABLE live_moments ADD COLUMN ballot text, ADD COLUMN closes_at timestamptz;
