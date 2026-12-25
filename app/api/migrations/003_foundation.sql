/* Foundation fixes: manual withdrawal, pending sync decisions, new group kinds & capacity, OC participant identity. */

ALTER TABLE participants ADD COLUMN IF NOT EXISTS manual_withdrawal boolean NOT NULL DEFAULT false;
ALTER TABLE participants DROP CONSTRAINT IF EXISTS participants_state_check;
ALTER TABLE participants ADD CONSTRAINT participants_state_check
  CHECK (state IN ('READY','INVITED','ACTIVE','ARRIVED','DEPARTED','LEFT','WITHDRAWN'));

CREATE TABLE pending_sync_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  source_code text NOT NULL,
  source_position int NOT NULL,
  old_name text NOT NULL,
  old_email text NOT NULL,
  new_name text NOT NULL,
  new_email text NOT NULL,
  new_committee text NOT NULL DEFAULT '',
  new_country text,
  new_kind text NOT NULL,
  new_half text,
  new_diet text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','same_person','substitute')),
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pending_sync_decisions_open
  ON pending_sync_decisions (source_code, source_position) WHERE status = 'pending';

UPDATE groups
  SET kind = CASE WHEN id LIKE '%back%' OR id LIKE '%return%' THEN 'bus_return' ELSE 'bus_out' END
  WHERE kind = 'bus';
ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_kind_check;
ALTER TABLE groups ADD CONSTRAINT groups_kind_check
  CHECK (kind IN ('room','tribe','track','commission','bus_out','bus_return','bus_visit'));
ALTER TABLE groups ADD COLUMN IF NOT EXISTS capacity int CHECK (capacity IS NULL OR capacity > 0);

CREATE TABLE oc_accounts (
  oc_name text PRIMARY KEY,
  participant_id uuid NOT NULL UNIQUE REFERENCES participants ON DELETE CASCADE,
  duties text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_check
  CHECK (participant_id IS NOT NULL OR oc_name IS NOT NULL);
