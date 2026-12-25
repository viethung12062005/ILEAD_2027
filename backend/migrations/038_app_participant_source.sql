/* Read-only contract for the onsite app (design/app/ARCHITECTURE.md): one row per attending person, and only the columns the app needs.
   Never add phone, ID number, medical, emergency contact or money here. Combo 3 members are positions 2 and 3. */
CREATE VIEW app_participant_source AS
WITH person AS (
  SELECT r.code, 1 AS position, r.email, r.name AS fallback_name, f.data_json::jsonb AS d
  FROM registrations r JOIN registration_forms f ON f.registration_code = r.code
  UNION ALL
  SELECT m.registration_code, m.position, m.email, NULL, f.data_json::jsonb -> 'members' -> (m.position - 2)
  FROM registration_members m JOIN registration_forms f ON f.registration_code = m.registration_code
)
SELECT p.code AS registration_code, p.position, lower(p.email) AS email,
  COALESCE(NULLIF(p.d ->> 'full_name', ''), p.fallback_name) AS name,
  r.package_id, r.half_choice,
  p.d ->> 'entity' AS committee, COALESCE(p.d ->> 'aiesec_country', p.d ->> 'nation') AS country,
  p.d ->> 'food_preference' AS diet, p.d ->> 'arrive_date' AS arrive_date, p.d ->> 'arrive_time' AS arrive_time,
  (r.status NOT IN ('REJECTED', 'CANCELLED', 'EXPIRED')
    AND CASE WHEN mp.registration_code IS NULL THEN r.status = 'PAID' ELSE mp.confirmed_at IS NOT NULL END) AS paid
FROM person p
JOIN registrations r ON r.code = p.code
LEFT JOIN registration_member_payments mp ON mp.registration_code = p.code AND mp.position = p.position;
