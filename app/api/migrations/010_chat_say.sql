/* Writes one chat message in one round trip. The lock of the group is taken first, so n and rev are given in the order of the commits,
   and it is held only while the database works, not while the server thinks. Returns new, same (sent before) or other (the id is taken). */
CREATE FUNCTION chat_say(message uuid, chat text, writer uuid, words text, moment timestamptz) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v bigint; had record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app:chat:' || chat));
  SELECT m.participant_id, m.group_id INTO had FROM chat_messages m WHERE m.id = message;
  IF FOUND THEN
    RETURN CASE WHEN had.participant_id = writer AND had.group_id = chat THEN 'same' ELSE 'other' END;
  END IF;
  v := nextval('chat_rev');
  INSERT INTO chat_messages (id, group_id, participant_id, n, rev, body, at) VALUES (message, chat, writer, v, v, words, moment) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN 'other'; END IF;
  PERFORM pg_notify(current_schema() || '_chat', chat || ' ' || v);
  RETURN 'new';
END $$;
