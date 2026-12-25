/* Chat of a room or a tribe. Only text; only its members read it. */
CREATE SEQUENCE chat_rev;
CREATE TABLE chat_messages (
  id uuid PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  /* n: the order in the chat. rev: grows with every change, so a phone asks only for what changed since. Both are given under a lock per group. */
  n bigint NOT NULL, rev bigint NOT NULL,
  body text NOT NULL, at timestamptz NOT NULL, deleted_at timestamptz
);
CREATE UNIQUE INDEX chat_order ON chat_messages (group_id, n DESC);
CREATE INDEX chat_changes ON chat_messages (group_id, rev);
/* told_at: a notice went out and the person has not opened the chat since. */
CREATE TABLE chat_seen (
  group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE, participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  seen_n bigint NOT NULL DEFAULT 0, told_at timestamptz, muted boolean NOT NULL DEFAULT false, PRIMARY KEY (group_id, participant_id)
);
/* A member showed one message to the OC. Only such a message can be read or removed by the OC. */
ALTER TABLE help_requests ADD COLUMN chat_message uuid;
