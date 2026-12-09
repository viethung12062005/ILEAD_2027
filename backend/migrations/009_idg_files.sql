-- International delegates (IDG form): passport photo, namecard portrait and the Newbie confirmation letter.
ALTER TABLE order_files DROP CONSTRAINT IF EXISTS order_files_kind_check;
ALTER TABLE order_files ADD CONSTRAINT order_files_kind_check CHECK (kind IN
  ('id_photo', 'payment_proof', 'id_front', 'id_back', 'id_front_2', 'id_back_2', 'id_front_3', 'id_back_3', 'passport', 'portrait', 'newbie_letter'));
