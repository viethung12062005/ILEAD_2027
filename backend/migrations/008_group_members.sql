-- Group of 3 as one order: the two other members (positions 2 and 3; the person who registers is member 1) are kept here so duplicate
-- e-mail and ID checks can see them, and their ID card photos use the member kinds below. The full answers stay in registrations.data_json.
CREATE TABLE order_members (
  order_code text NOT NULL REFERENCES orders (code),
  position   integer NOT NULL CHECK (position IN (2, 3)),
  email      text NOT NULL,
  id_key     text NOT NULL,
  PRIMARY KEY (order_code, position)
);
CREATE INDEX order_members_email ON order_members (lower(email));
CREATE INDEX order_members_id ON order_members (id_key);

ALTER TABLE order_files DROP CONSTRAINT IF EXISTS order_files_kind_check;
ALTER TABLE order_files ADD CONSTRAINT order_files_kind_check CHECK (kind IN
  ('id_photo', 'payment_proof', 'id_front', 'id_back', 'id_front_2', 'id_back_2', 'id_front_3', 'id_back_3'));
