/* Direct chat: a group of kind dm with two members, id "dm:<smaller person id>:<larger person id>". */
-- contract: the check only gains the kind dm, so every kind the previous release writes is still accepted
ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_kind_check;
-- contract: same check, widened by dm
ALTER TABLE groups ADD CONSTRAINT groups_kind_check CHECK (kind IN ('room','tribe','track','commission','bus_out','bus_return','bus_visit','dm'));
/* blocker does not want to hear from blocked. One row stops both directions of the pair in search, new messages and notices. */
CREATE TABLE blocks (
  blocker uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  blocked uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (blocker, blocked), CHECK (blocker <> blocked)
);
CREATE INDEX blocks_blocked ON blocks (blocked);
/* Search by name for the person picker. */
CREATE INDEX participants_name_search ON participants (lower(name) text_pattern_ops);
