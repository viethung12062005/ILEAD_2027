-- IDG discount tiers (disc25, disc15). registrations.idg_early_slot stays the slot number; the new idg_discount_tier says which tier counter
-- the slot belongs to. A row that holds a slot and has no tier is the old single Early Bird, i.e. disc25 (queries read COALESCE(tier, 'disc25')).
-- Additive: the old unique index on the slot alone is replaced by one per tier, because two tiers each count their slots from 1.
ALTER TABLE registrations ADD COLUMN IF NOT EXISTS idg_discount_tier text;
UPDATE registrations SET idg_discount_tier = 'disc25' WHERE idg_early_slot IS NOT NULL AND idg_discount_tier IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS registrations_idg_discount_slot_uq ON registrations ((COALESCE(idg_discount_tier, 'disc25')), idg_early_slot) WHERE idg_early_slot IS NOT NULL;
DROP INDEX IF EXISTS registrations_idg_early_slot_uq;
