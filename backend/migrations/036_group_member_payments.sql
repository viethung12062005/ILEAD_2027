-- Combo 3: one registration, one review, but each of the three members pays and is mailed separately. One row per member; additive only.
CREATE TABLE IF NOT EXISTS registration_member_payments (
  registration_code text NOT NULL REFERENCES registrations(code),
  position int NOT NULL CHECK (position IN (1, 2, 3)),   -- 1 = the person who registered, 2 and 3 = registration_members
  amount bigint NOT NULL CHECK (amount > 0),
  transfer_content text NOT NULL,
  confirmed_at timestamptz,
  confirmed_by text,
  paid_reference text,
  paid_note text,
  result_mail_kind text,
  result_mail_sent_at timestamptz,
  payment_mail_at timestamptz,
  reminder_mail_at timestamptz,
  paid_mail_at timestamptz,
  PRIMARY KEY (registration_code, position)
);

DROP TRIGGER IF EXISTS registration_member_payments_sync_dirty ON registration_member_payments;
CREATE TRIGGER registration_member_payments_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON registration_member_payments
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();

/* Existing Combo 3 registrations (the ones with member rows): equal shares, the remainder to member 1. A confirmed one has all three paid. Member 1
   keeps the registration's transfer content; 2 and 3 get the registration code and their number. A "payment confirmed" or "fail" mail already sent
   went to member 1 only. A "pass" mail already sent carried the total, so it is not marked: every member can be mailed their own share. */
INSERT INTO registration_member_payments
  (registration_code, position, amount, transfer_content, confirmed_at, confirmed_by, result_mail_kind, result_mail_sent_at, paid_mail_at)
SELECT o.code, g.p,
  o.amount / 3 + CASE WHEN g.p = 1 THEN o.amount % 3 ELSE 0 END,
  CASE WHEN g.p = 1 THEN COALESCE(o.transfer_content, o.code) ELSE o.code || ' M' || g.p END,
  COALESCE(o.paid_at, CASE WHEN o.status = 'PAID' THEN o.created_at END),
  CASE WHEN o.paid_at IS NOT NULL OR o.status = 'PAID' THEN o.confirmed_by END,
  CASE WHEN g.p = 1 AND o.status = 'REJECTED' AND o.result_mail_sent_at IS NOT NULL THEN 'result_fail' END,
  CASE WHEN g.p = 1 AND o.status = 'REJECTED' THEN o.result_mail_sent_at END,
  CASE WHEN g.p = 1 THEN o.paid_mail_at END
FROM registrations o CROSS JOIN generate_series(1, 3) AS g(p)
WHERE EXISTS (SELECT 1 FROM registration_members m WHERE m.registration_code = o.code)
ON CONFLICT DO NOTHING;
