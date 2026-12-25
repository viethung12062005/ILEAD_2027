CREATE TABLE participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_code text, source_position int,
  name text NOT NULL, email text NOT NULL, committee text NOT NULL DEFAULT '', country text,
  kind text NOT NULL CHECK (kind IN ('delegate','idg','night','faci','oc')),
  half text CHECK (half IN ('half1','half2')),
  diet text, duties text[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'READY' CHECK (state IN ('READY','INVITED','ACTIVE','ARRIVED','DEPARTED','WITHDRAWN')),
  pass_token text NOT NULL UNIQUE, hello_token text NOT NULL UNIQUE,
  read_messages_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_code, source_position)
);
CREATE INDEX participants_email ON participants (lower(email));

CREATE TABLE login_codes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('email','activation')),
  code_hash text NOT NULL, attempts int NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE INDEX login_codes_person ON login_codes (participant_id);
CREATE INDEX login_codes_hash ON login_codes (code_hash);

/* A session belongs to a participant, or to an OC member who signed in with the website admin account. */
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  participant_id uuid REFERENCES participants ON DELETE CASCADE,
  oc_name text, duties text[] NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  CHECK ((participant_id IS NULL) <> (oc_name IS NULL))
);

CREATE TABLE groups (
  id text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('room','bus','tribe','track')),
  name text NOT NULL, meta jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE group_members (
  group_id text NOT NULL REFERENCES groups ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  leader boolean NOT NULL DEFAULT false,
  PRIMARY KEY (group_id, participant_id)
);
CREATE INDEX group_members_person ON group_members (participant_id);

/* audience: any of all, idg, faci, oc, night, half1, half2, or a group id. */
CREATE TABLE agenda_items (
  id text PRIMARY KEY, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  title text NOT NULL, about text, place text NOT NULL, kind text NOT NULL,
  audience text[] NOT NULL CHECK (cardinality(audience) > 0),
  wear text, bring text, late_after_min int,
  old_starts_at timestamptz, old_place text, change_reason text, changed_at timestamptz,
  CHECK (ends_at > starts_at)
);
CREATE TABLE agenda_versions (
  version int PRIMARY KEY, author text NOT NULL, reason text NOT NULL, at timestamptz NOT NULL, snapshot jsonb NOT NULL
);

CREATE TABLE breakfast_days (
  day date PRIMARY KEY, opens_at timestamptz NOT NULL, closes_at timestamptz NOT NULL, options text[] NOT NULL
);
CREATE TABLE breakfast_orders (
  day date NOT NULL REFERENCES breakfast_days, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  choice text NOT NULL, updated_at timestamptz NOT NULL, PRIMARY KEY (day, participant_id)
);

/* scans keeps every record as sent; checkins keeps the earliest one per person and checkpoint. */
CREATE TABLE scans (
  id uuid PRIMARY KEY, checkpoint text NOT NULL, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  at timestamptz NOT NULL, verdict text NOT NULL, conflict boolean NOT NULL DEFAULT false,
  device text NOT NULL, operator text NOT NULL, reason text, received_at timestamptz NOT NULL
);
CREATE TABLE checkins (
  checkpoint text NOT NULL, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  at timestamptz NOT NULL, late boolean NOT NULL, device text NOT NULL, PRIMARY KEY (checkpoint, participant_id)
);

CREATE TABLE messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, title text NOT NULL, body text NOT NULL,
  audience text[] NOT NULL, urgent boolean NOT NULL DEFAULT false, link text, at timestamptz NOT NULL, author text NOT NULL
);
CREATE TABLE feedback (
  day date NOT NULL, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  energy int NOT NULL CHECK (energy BETWEEN 1 AND 5), clarity int NOT NULL CHECK (clarity BETWEEN 1 AND 5),
  value int NOT NULL CHECK (value BETWEEN 1 AND 5), change text, at timestamptz NOT NULL, PRIMARY KEY (day, participant_id)
);
CREATE TABLE feedback_replies (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, said text NOT NULL, did text NOT NULL, at timestamptz NOT NULL);
CREATE TABLE notes (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reflection','commitment')), body text NOT NULL, at timestamptz NOT NULL
);
CREATE TABLE meetings (
  a uuid NOT NULL REFERENCES participants ON DELETE CASCADE, b uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  at timestamptz NOT NULL, PRIMARY KEY (a, b), CHECK (a < b)
);
CREATE TABLE help_requests (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  category text NOT NULL, body text NOT NULL, answer text, answered_by text, at timestamptz NOT NULL
);
CREATE TABLE contacts (position int PRIMARY KEY, name text NOT NULL, role text NOT NULL, phone text NOT NULL);
CREATE TABLE audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor text NOT NULL, action text NOT NULL, target text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}', at timestamptz NOT NULL
);
