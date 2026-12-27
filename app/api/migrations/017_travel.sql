-- How people arrive and fly home, who looks after an international guest, and the headcount of each track.
CREATE TABLE travel (
  participant_id uuid PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  arrives_at timestamptz, arrives_how text, flight_in text, leaves_at timestamptz, flight_out text,
  whatsapp text, -- only when the person typed it to share it
  updated_at timestamptz NOT NULL
);
CREATE TABLE buddies (
  guest_id uuid PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  buddy_id uuid REFERENCES participants(id) ON DELETE SET NULL,
  backup_id uuid REFERENCES participants(id) ON DELETE SET NULL,
  CHECK (buddy_id <> guest_id AND backup_id <> guest_id AND buddy_id <> backup_id)
);
CREATE INDEX buddies_buddy ON buddies (buddy_id);
CREATE INDEX buddies_backup ON buddies (backup_id);
CREATE TABLE track_counts (
  item_id text NOT NULL REFERENCES agenda_items(id) ON DELETE CASCADE,
  group_id text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  count int NOT NULL, by text NOT NULL, at timestamptz NOT NULL,
  PRIMARY KEY (item_id, group_id)
);
