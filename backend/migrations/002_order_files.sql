-- Metadata for private uploads (ID photo, payment proof). The bytes live in object storage under object_key; never served publicly.

CREATE TABLE order_files (
  id           text PRIMARY KEY,
  order_code   text NOT NULL REFERENCES orders (code),
  kind         text NOT NULL CHECK (kind IN ('id_photo', 'payment_proof')),
  object_key   text NOT NULL UNIQUE,
  content_type text NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  created_at   timestamptz NOT NULL
);
CREATE INDEX order_files_order ON order_files (order_code, kind);
