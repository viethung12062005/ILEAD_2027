-- Maps of the venue with their places, and the photo of a lost item.
CREATE TABLE venue_maps (
  id uuid PRIMARY KEY, title text NOT NULL, note text, image bytea NOT NULL,
  version bigint NOT NULL, -- changes with the image, so a phone keeps a picture until there is a new one
  pins jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL
);
CREATE TABLE help_photos (request_id uuid PRIMARY KEY REFERENCES help_requests(id) ON DELETE CASCADE, image bytea NOT NULL, at timestamptz NOT NULL);
