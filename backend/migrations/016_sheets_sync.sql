-- One-way copy of registrations to Google Sheets (design/SHEETS_SYNC.md).
-- sync_dirty is an append-only change log: every row written in orders or registrations adds one row (a statement that matches no rows adds nothing) inside the same
-- transaction, so a change is never lost if the process dies. Appending (never updating one shared row) means concurrent
-- order transactions do not lock each other. The worker rewrites the Sheet tabs from the database, then deletes the rows
-- it has covered. sync_status holds the last result for the admin page (one row, written only by the worker).

CREATE TABLE sync_dirty (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_status (
  id              integer PRIMARY KEY CHECK (id = 1),
  last_ok_at      timestamptz,
  last_attempt_at timestamptz,
  last_error      text,      -- a short code such as sheets_http_403, never row values
  failures        integer NOT NULL DEFAULT 0,
  orders_rows     integer,
  answers_rows    integer
);
INSERT INTO sync_status (id) VALUES (1);

CREATE FUNCTION sync_mark_dirty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO sync_dirty DEFAULT VALUES;
  RETURN NULL;
END;
$$;

CREATE TRIGGER orders_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON orders
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();
CREATE TRIGGER registrations_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON registrations
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();
