-- Merch lives in merch_orders (migration 027). A registration is the only thing left in registrations, so the kind column goes.
DO $$
DECLARE
  missing int;
  dependants int;
BEGIN
  SELECT count(*) INTO missing FROM registrations r
    WHERE r.kind = 'merch' AND NOT EXISTS (SELECT 1 FROM merch_orders m WHERE m.code = r.code);
  IF missing > 0 THEN
    RAISE EXCEPTION 'migration 029: % merch row(s) in registrations are not in merch_orders; copy them first', missing;
  END IF;
  SELECT (SELECT count(*) FROM registration_forms f JOIN registrations r ON r.code = f.registration_code WHERE r.kind = 'merch')
       + (SELECT count(*) FROM registration_files f JOIN registrations r ON r.code = f.registration_code WHERE r.kind = 'merch')
       + (SELECT count(*) FROM registration_adjustments f JOIN registrations r ON r.code = f.registration_code WHERE r.kind = 'merch')
       + (SELECT count(*) FROM registration_members f JOIN registrations r ON r.code = f.registration_code WHERE r.kind = 'merch')
       + (SELECT count(*) FROM registration_edits f JOIN registrations r ON r.code = f.registration_code WHERE r.kind = 'merch')
    INTO dependants;
  IF dependants > 0 THEN
    RAISE EXCEPTION 'migration 029: merch rows still have % dependent row(s)', dependants;
  END IF;
END;
$$;

DELETE FROM registrations WHERE kind = 'merch';
ALTER TABLE registrations DROP COLUMN kind;
