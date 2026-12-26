/* Locket: a small picture sent to accepted friends. One stored picture serves all recipients. */
CREATE TABLE locket_friends (
  a uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  b uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('asked','friends')),
  asked_by uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b), CHECK (a < b), CHECK (asked_by IN (a, b))
);
CREATE INDEX locket_friends_b ON locket_friends (b);
CREATE TABLE lockets (
  id uuid PRIMARY KEY,
  sender uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  caption text NOT NULL DEFAULT '',
  image bytea NOT NULL,
  thumb bytea NOT NULL,
  at timestamptz NOT NULL
);
CREATE INDEX lockets_sender ON lockets (sender, at DESC);
CREATE TABLE locket_to (
  locket_id uuid NOT NULL REFERENCES lockets(id) ON DELETE CASCADE,
  person uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  seen_at timestamptz,
  told_at timestamptz,
  PRIMARY KEY (locket_id, person)
);
CREATE INDEX locket_to_person ON locket_to (person);
