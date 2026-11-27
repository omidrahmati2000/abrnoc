-- Price history: every price is a RECORD, never an overwrite. catalog.price_history is append-only (the app role has no UPDATE or DELETE on it).
-- The columns menu_items.price_toman, branch_items.price_toman, item_variants.price_delta and item_addons.price_toman stay as the CURRENT value
-- (the menu and ordering hot paths read them unchanged); a trigger appends a history row in the SAME statement whenever one of them is
-- inserted or changed, so no code path, present or future, can change a price without leaving a record.
CREATE TABLE catalog.price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  menu_item_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('item','branch','size','addon')),   -- base price | branch price | size price difference | add-on price
  ref_id uuid,                                                              -- branch / size / add-on id (no FK: sizes and add-ons can be deleted, the record stays)
  label text NOT NULL DEFAULT '',                                           -- size or add-on name at that moment
  old_price int,                                                            -- NULL: first record (or no branch price before)
  new_price int,                                                            -- NULL: the branch price was removed (back to the base price)
  changed_by uuid,                                                          -- NULL: system (seed, migration backfill)
  changed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, menu_item_id) REFERENCES catalog.menu_items(tenant_id, id)
);
CREATE INDEX price_history_item ON catalog.price_history (tenant_id, menu_item_id, changed_at DESC, id DESC);
ALTER TABLE catalog.price_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON catalog.price_history USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT ON catalog.price_history TO app_user;

CREATE FUNCTION catalog.record_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE who uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF TG_TABLE_NAME = 'menu_items' THEN
    IF TG_OP = 'INSERT' OR NEW.price_toman IS DISTINCT FROM OLD.price_toman THEN
      INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, old_price, new_price, changed_by)
      VALUES (NEW.tenant_id, NEW.id, 'item', CASE WHEN TG_OP = 'UPDATE' THEN OLD.price_toman END, NEW.price_toman, who);
    END IF;
  ELSIF TG_TABLE_NAME = 'branch_items' THEN
    IF (TG_OP = 'INSERT' AND NEW.price_toman IS NOT NULL) OR (TG_OP = 'UPDATE' AND NEW.price_toman IS DISTINCT FROM OLD.price_toman) THEN
      INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, old_price, new_price, changed_by)
      VALUES (NEW.tenant_id, NEW.menu_item_id, 'branch', NEW.branch_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.price_toman END, NEW.price_toman, who);
    END IF;
  ELSIF TG_TABLE_NAME = 'item_variants' THEN
    IF TG_OP = 'INSERT' OR NEW.price_delta IS DISTINCT FROM OLD.price_delta THEN
      INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, label, old_price, new_price, changed_by)
      VALUES (NEW.tenant_id, NEW.menu_item_id, 'size', NEW.id, NEW.name, CASE WHEN TG_OP = 'UPDATE' THEN OLD.price_delta END, NEW.price_delta, who);
    END IF;
  ELSIF TG_TABLE_NAME = 'item_addons' THEN
    IF TG_OP = 'INSERT' OR NEW.price_toman IS DISTINCT FROM OLD.price_toman THEN
      INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, label, old_price, new_price, changed_by)
      VALUES (NEW.tenant_id, NEW.menu_item_id, 'addon', NEW.id, NEW.name, CASE WHEN TG_OP = 'UPDATE' THEN OLD.price_toman END, NEW.price_toman, who);
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER price_history_items    AFTER INSERT OR UPDATE OF price_toman ON catalog.menu_items    FOR EACH ROW EXECUTE FUNCTION catalog.record_price();
CREATE TRIGGER price_history_branch   AFTER INSERT OR UPDATE OF price_toman ON catalog.branch_items  FOR EACH ROW EXECUTE FUNCTION catalog.record_price();
CREATE TRIGGER price_history_variants AFTER INSERT OR UPDATE OF price_delta ON catalog.item_variants FOR EACH ROW EXECUTE FUNCTION catalog.record_price();
CREATE TRIGGER price_history_addons   AFTER INSERT OR UPDATE OF price_toman ON catalog.item_addons   FOR EACH ROW EXECUTE FUNCTION catalog.record_price();

-- Existing data: one starting record per current price, dated when the row was created.
INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, new_price, changed_at)
  SELECT tenant_id, id, 'item', price_toman, created_at FROM catalog.menu_items;
INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, new_price, changed_at)
  SELECT tenant_id, menu_item_id, 'branch', branch_id, price_toman, updated_at FROM catalog.branch_items WHERE price_toman IS NOT NULL;
INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, label, new_price)       -- sizes and add-ons have no creation time: dated by this migration
  SELECT tenant_id, menu_item_id, 'size', id, name, price_delta FROM catalog.item_variants;
INSERT INTO catalog.price_history (tenant_id, menu_item_id, scope, ref_id, label, new_price)
  SELECT tenant_id, menu_item_id, 'addon', id, name, price_toman FROM catalog.item_addons;
