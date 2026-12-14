-- Vietnam delegates upload a portrait for the namecard (kind `portrait`, already allowed for IDG); group members 2 and 3 get their own kinds.
ALTER TABLE order_files DROP CONSTRAINT IF EXISTS order_files_kind_check;
ALTER TABLE order_files ADD CONSTRAINT order_files_kind_check CHECK (kind IN
  ('id_photo', 'payment_proof', 'id_front', 'id_back', 'id_front_2', 'id_back_2', 'id_front_3', 'id_back_3', 'passport', 'portrait', 'newbie_letter', 'portrait_2', 'portrait_3'));
