-- National ID card photos, front and back (design/REGISTRATION.md). Same private storage and order-token upload as the other kinds.
ALTER TABLE order_files DROP CONSTRAINT IF EXISTS order_files_kind_check;
ALTER TABLE order_files ADD CONSTRAINT order_files_kind_check CHECK (kind IN ('id_photo', 'payment_proof', 'id_front', 'id_back'));
