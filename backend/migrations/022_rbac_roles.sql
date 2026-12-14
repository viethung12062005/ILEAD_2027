-- Role based access: owner (Admin), promo (OC Promo), dele (OC Dele), fl (OC F&L).
-- The old generic 'oc' role becomes 'dele' (the delegate desk); an owner can move people to promo or fl in the Team tab.
ALTER TABLE admin_users DROP CONSTRAINT IF EXISTS admin_users_role_check;
UPDATE admin_users SET role = 'dele' WHERE role = 'oc';
ALTER TABLE admin_users ADD CONSTRAINT admin_users_role_check CHECK (role IN ('owner', 'promo', 'dele', 'fl'));
