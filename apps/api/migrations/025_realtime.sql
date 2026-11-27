-- Real-time: the database tells the API when something changed, the API tells the connected screens (WebSocket), and the screens re-read.
-- NOTIFY is transactional: it is delivered only when the transaction COMMITS (a rolled-back change never notifies), and it reaches every API
-- instance that LISTENs, so this keeps working with more than one API server. The payload is only a hint (tenant, branch, kind, id): no data.
-- Triggers fire for every code path (including manual SQL), so a screen cannot miss a change because a service forgot to announce it.
-- Seeding/bulk loads switch it off for their transaction:  SELECT set_config('narenj.quiet', 'on', true)
CREATE FUNCTION platform.rt_notify() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b uuid;
BEGIN
  IF current_setting('narenj.quiet', true) = 'on' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'orders' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'order', 'id', NEW.id)::text);
  ELSIF TG_TABLE_NAME = 'order_items' THEN
    SELECT o.branch_id INTO b FROM ordering.orders o WHERE o.id = NEW.order_id;
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', b, 'k', 'order', 'id', NEW.order_id)::text);
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', b, 'k', 'kitchen')::text);
  ELSIF TG_TABLE_NAME = 'stock_movements' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'stock')::text);
  ELSIF TG_TABLE_NAME = 'branch_items' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'menu')::text);
  ELSE  -- categories, menu_items, item_variants, item_addons: the menu changed for the whole restaurant
    PERFORM pg_notify('narenj_rt', json_build_object('t', CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END, 'b', NULL, 'k', 'menu')::text);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER rt_orders       AFTER INSERT OR UPDATE ON ordering.orders         FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_order_items  AFTER INSERT OR UPDATE ON ordering.order_items    FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_stock        AFTER INSERT ON inventory.stock_movements         FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_branch_items AFTER INSERT OR UPDATE ON catalog.branch_items    FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_menu_items   AFTER INSERT OR UPDATE ON catalog.menu_items      FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_categories   AFTER INSERT OR UPDATE ON catalog.categories      FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_variants     AFTER INSERT OR UPDATE OR DELETE ON catalog.item_variants FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
CREATE TRIGGER rt_addons       AFTER INSERT OR UPDATE OR DELETE ON catalog.item_addons   FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
