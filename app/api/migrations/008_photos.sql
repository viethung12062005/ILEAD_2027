/* Moments: photos every signed-in person can see, at once and without review. The pictures are small (960 px) and stay in the database: one backup, one place to erase. */
CREATE TABLE photos (
  id uuid PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  caption text NOT NULL DEFAULT '', image bytea NOT NULL, thumb bytea NOT NULL,
  /* day: the venue day the photo was taken. at: when it reached the server; the feed is in this order. told_at: its owner was told about reactions, once. */
  day date NOT NULL, taken_at timestamptz NOT NULL, at timestamptz NOT NULL, told_at timestamptz
);
CREATE INDEX photos_feed ON photos (at DESC, id DESC);
CREATE INDEX photos_owner ON photos (participant_id, at DESC);
CREATE TABLE photo_reactions (
  photo_id uuid NOT NULL REFERENCES photos(id) ON DELETE CASCADE, participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('heart', 'smile', 'star')), at timestamptz NOT NULL, PRIMARY KEY (photo_id, participant_id)
);
/* A deleted photo does not come back when a phone sends it again. */
CREATE TABLE photo_gone (id uuid PRIMARY KEY, at timestamptz NOT NULL);
CREATE TABLE photo_seen (participant_id uuid PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE, seen_at timestamptz NOT NULL);
/* The link to the media team's album of each day. */
CREATE TABLE day_albums (day date PRIMARY KEY, url text NOT NULL, updated_by text NOT NULL, updated_at timestamptz NOT NULL);
/* The photo a room leader adds to a problem. Only the OC sees it. */
CREATE TABLE room_photos (group_id text PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE, image bytea NOT NULL, at timestamptz NOT NULL);
