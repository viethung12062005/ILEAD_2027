-- Grading PIC and the Official Delegates (OD) group tick. Additive and idempotent: an old backend ignores both tables.
-- The automatic PIC is computed (backend/src/grading.js); a row in registration_pics is a choice made by hand that replaces it.
CREATE TABLE IF NOT EXISTS registration_pics (
  registration_code text PRIMARY KEY REFERENCES registrations(code) ON DELETE CASCADE,
  pic text NOT NULL,
  set_at timestamptz NOT NULL,
  set_by text NOT NULL
);

-- One row per person who has joined the OD group. position 1 = the registrant, 2 and 3 = the other members of a Combo 3.
CREATE TABLE IF NOT EXISTS registration_od_group (
  registration_code text NOT NULL REFERENCES registrations(code) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 3),
  joined_at timestamptz NOT NULL,
  by_user text NOT NULL,
  PRIMARY KEY (registration_code, position)
);

-- Both are shown in the Google Sheet, so a change must start a sync.
DROP TRIGGER IF EXISTS registration_pics_sync_dirty ON registration_pics;
CREATE TRIGGER registration_pics_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON registration_pics
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();
DROP TRIGGER IF EXISTS registration_od_group_sync_dirty ON registration_od_group;
CREATE TRIGGER registration_od_group_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON registration_od_group
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();

ALTER TABLE registration_edits DROP CONSTRAINT IF EXISTS registration_edits_kind_check;
ALTER TABLE registration_edits ADD CONSTRAINT registration_edits_kind_check
  CHECK (kind IN ('fields', 'package', 'file', 'payment_mail', 'paid_mail', 'result_mail', 'mail_marked', 'pic', 'od_group'));
