-- "Ingredients" on the customer's dish page can follow the recipe: each recipe line says whether the diner may see that ingredient
-- (oil and salt usually should not be listed). The dish decides whether to use the recipe or its own typed list (details.ingredientsMode).
ALTER TABLE inventory.recipe_lines ADD COLUMN show_to_customer boolean NOT NULL DEFAULT true;

-- public (no tenant), like the menu itself: for each dish, the names of the ingredients the owner chose to show, in the order of the recipe's quantities
CREATE FUNCTION inventory.public_ingredients(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = inventory, identity, public AS
$$ WITH br AS (SELECT b.tenant_id FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id AND t.status = 'active' WHERE b.qr_token = p_token)
   SELECT coalesce(jsonb_object_agg(x.menu_item_id::text, x.names), '{}'::jsonb) FROM (
     SELECT r.menu_item_id, coalesce(jsonb_agg(i.name ORDER BY r.qty DESC, i.name) FILTER (WHERE r.show_to_customer AND i.active), '[]'::jsonb) AS names
     FROM inventory.recipe_lines r JOIN inventory.ingredients i ON i.id = r.ingredient_id AND i.tenant_id = r.tenant_id JOIN br ON br.tenant_id = r.tenant_id
     GROUP BY r.menu_item_id) x $$;
REVOKE EXECUTE ON FUNCTION inventory.public_ingredients FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory.public_ingredients TO app_user;
