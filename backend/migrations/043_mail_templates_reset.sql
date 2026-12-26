-- The new default mail templates apply to every order: the saved copies of result_pass and payment_confirmed are removed
-- (same effect as the admin Reset). Unsaved OC text is first copied to the history table, which is never otherwise touched.
INSERT INTO mail_template_history (key, subject, body_html, saved_at, saved_by)
SELECT t.key, t.subject, t.body_html, t.updated_at, t.updated_by
FROM mail_templates t
WHERE t.key IN ('result_pass', 'payment_confirmed')
  AND NOT EXISTS (
    SELECT 1 FROM mail_template_history h
    WHERE h.key = t.key AND h.subject = t.subject AND h.body_html = t.body_html
  );

DELETE FROM mail_templates WHERE key IN ('result_pass', 'payment_confirmed');
