-- Personal accounts for the admin page. The shared ADMIN_TOKEN keeps working as a break-glass owner credential.
-- email is stored lower-case and trimmed; the unique index on lower(email) backs that up.
CREATE TABLE admin_users (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'oc')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  last_login_at timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX admin_users_email_idx ON admin_users (lower(email));
