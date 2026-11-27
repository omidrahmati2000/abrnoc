-- Bounded context: inventory. Owns ingredients, recipes and the stock ledger.
-- References to menu items and to the thing that caused a movement are SOFT (uuid + type), validated through ports.
CREATE TABLE inventory.ingredients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  name text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('g','ml','pcs')),
  par_level numeric(14,3) NOT NULL DEFAULT 0,    -- below this we show "low stock"
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE inventory.recipe_lines (
  tenant_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,                    -- soft reference to catalog.menu_items
  ingredient_id uuid NOT NULL,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (menu_item_id, ingredient_id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES inventory.ingredients(tenant_id, id)
);
CREATE INDEX recipe_tenant_item ON inventory.recipe_lines (tenant_id, menu_item_id);

-- Append-only ledger. Balance = SUM(qty_delta). Corrections are new rows, never edits.
CREATE TABLE inventory.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  qty_delta numeric(14,3) NOT NULL,
  kind text NOT NULL CHECK (kind IN ('receipt','consumption','waste','adjustment','reversal')),
  source_type text,                              -- e.g. 'order_item' (soft reference, no FK)
  source_id uuid,
  reason text NOT NULL DEFAULT '',               -- human label, e.g. "سفارش ۱۲۳" so history needs no cross-context join
  client_key text,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES inventory.ingredients(tenant_id, id),
  CHECK ((kind = 'receipt') = (qty_delta > 0) OR kind IN ('adjustment','reversal')),
  CHECK ((source_id IS NULL) = (source_type IS NULL))
);
-- Exactly-once guarantees enforced by the database, not by application discipline:
CREATE UNIQUE INDEX stock_once_per_source ON inventory.stock_movements (source_id, ingredient_id, kind)
  WHERE kind IN ('consumption','reversal');
CREATE UNIQUE INDEX stock_client_key ON inventory.stock_movements (tenant_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX stock_balance ON inventory.stock_movements (tenant_id, branch_id, ingredient_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory.ingredients','inventory.recipe_lines','inventory.stock_movements'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON inventory.ingredients FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

GRANT SELECT, INSERT, UPDATE ON inventory.ingredients TO app_user;
GRANT SELECT, INSERT, DELETE ON inventory.recipe_lines TO app_user;
GRANT SELECT, INSERT ON inventory.stock_movements TO app_user;               -- append-only for the app role
