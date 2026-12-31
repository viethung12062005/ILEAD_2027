-- Merch orders and combos are shown in the Google Sheet ("Merch Tracking", "Merch No Proof"), so a change must start a sync.
DROP TRIGGER IF EXISTS merch_orders_sync_dirty ON merch_orders;
CREATE TRIGGER merch_orders_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON merch_orders
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();
DROP TRIGGER IF EXISTS merch_combos_sync_dirty ON merch_combos;
CREATE TRIGGER merch_combos_sync_dirty AFTER INSERT OR UPDATE OR DELETE ON merch_combos
  FOR EACH ROW EXECUTE FUNCTION sync_mark_dirty();
