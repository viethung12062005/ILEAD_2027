# Down: 037_registration_attribution

Not applied automatically. The previous backend ignores the new column, so rolling back the code needs no schema change.
To remove the data and the schema (this deletes what registrants chose to share):

```sql
ALTER TABLE registrations DROP COLUMN IF EXISTS attribution;
DELETE FROM track_daily WHERE kind = 'step';
ALTER TABLE track_daily DROP CONSTRAINT IF EXISTS track_daily_kind_check;
ALTER TABLE track_daily ADD CONSTRAINT track_daily_kind_check CHECK (kind IN ('view', 'click', 'order'));
DELETE FROM schema_migrations WHERE name = '037_registration_attribution.sql';
```
