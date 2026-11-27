-- Per-size stock adjustments. A size rarely scales the whole recipe by one ratio (a large latte needs more milk, not more cup
-- sleeves; a jug of doogh needs a jug). So each size can carry ingredient-level ADJUSTMENTS on top of the base recipe:
--   consumed(ingredient) = base_qty * recipe_factor + sum(qty_delta of the chosen size)        (never below 0)
-- qty_delta is signed: positive = more than the base recipe, negative = less. recipe_factor stays (default 1) for the case
-- where everything really does scale together. Inventory owns the table; variant_id is a soft reference validated through CatalogPort.
CREATE TABLE inventory.variant_recipe_lines (
  tenant_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  qty_delta numeric(14,3) NOT NULL CHECK (qty_delta <> 0),
  PRIMARY KEY (variant_id, ingredient_id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES inventory.ingredients(tenant_id, id)
);
ALTER TABLE inventory.variant_recipe_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory.variant_recipe_lines USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT, DELETE ON inventory.variant_recipe_lines TO app_user;
