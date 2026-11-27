-- Per-ingredient reporting: which orders moved this material, and by which part of the recipe.
--  * stock_movements.ref  - immutable snapshot of WHAT caused a consumption: order number, item, size, add-ons, units sold, and how the
--    quantity splits into base recipe / size adjustment / add-on. Written by inventory at send time (so reports need no cross-context join
--    and keep their meaning even after the menu is edited or renamed). Reversals copy it, so a cancelled line nets to zero in every report.
--  * ingredients.active   - archive instead of delete; a material still used by a recipe cannot be archived (enforced in the service).
ALTER TABLE inventory.stock_movements ADD COLUMN ref jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE inventory.ingredients ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE INDEX stock_ingredient_time ON inventory.stock_movements (tenant_id, branch_id, ingredient_id, created_at DESC);
