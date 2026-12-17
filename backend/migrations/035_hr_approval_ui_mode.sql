-- HR Approval letter upload kinds, the public registration page mode and its change log. Additive only.
ALTER TABLE registration_files DROP CONSTRAINT IF EXISTS registration_files_kind_check;
ALTER TABLE registration_files ADD CONSTRAINT registration_files_kind_check CHECK (kind IN
  ('id_photo', 'payment_proof', 'id_front', 'id_back', 'id_front_2', 'id_back_2', 'id_front_3', 'id_back_3', 'passport', 'portrait', 'newbie_letter', 'portrait_2', 'portrait_3',
   'hr_approval', 'hr_approval_2', 'hr_approval_3'));

-- Production starts in preview (first page only, no Continue); an admin switches it to open at launch. No row means open.
INSERT INTO app_settings (key, value) VALUES ('registration_ui_mode', 'preview') ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS app_settings_log (
  id bigserial PRIMARY KEY,
  key text NOT NULL,
  old_value text,
  new_value text NOT NULL,
  by_user text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
