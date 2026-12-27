-- Breakfast portions nobody collected, help requests that wait too long, and the state of push delivery.
ALTER TABLE breakfast_orders ADD COLUMN released_at timestamptz, ADD COLUMN released_by text;
ALTER TABLE help_requests ADD COLUMN escalated_at timestamptz;
CREATE TABLE push_health (id int PRIMARY KEY CHECK (id = 1), last_ok_at timestamptz, last_failed_at timestamptz, last_error text, failed_since_ok int NOT NULL DEFAULT 0);
