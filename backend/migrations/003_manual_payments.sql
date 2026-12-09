-- Manual payments: the admin confirms a transfer (confirmed_by) and later marks the order as registered on the host platform.

ALTER TABLE orders ADD COLUMN host_submitted_at timestamptz, ADD COLUMN confirmed_by text;
