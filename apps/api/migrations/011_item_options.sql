-- Item options: SIZES (variants) and ADD-ONS (extras), both owner-defined per item.
--   * variant: one required choice when an item has variants (e.g. small / medium / large). The price is relative to the item's
--     effective branch price (price_delta), so a branch price change shifts every size consistently. recipe_factor scales the
--     item's stock recipe (large = 1.4x of the base quantities).
--   * add-on: optional extra with its own price and its own stock recipe (e.g. "special sauce" uses 30 ml of sauce).
-- Orders snapshot everything they used (variant name, add-ons, factor, final unit price), so later menu edits never rewrite history.

CREATE TABLE catalog.item_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  menu_item_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 30),
  price_delta int NOT NULL DEFAULT 0 CHECK (price_delta BETWEEN -100000000 AND 100000000),
  recipe_factor numeric(6,3) NOT NULL DEFAULT 1 CHECK (recipe_factor > 0 AND recipe_factor <= 20),
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, menu_item_id) REFERENCES catalog.menu_items(tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX item_variants_one_default ON catalog.item_variants (menu_item_id) WHERE is_default AND active;
CREATE INDEX item_variants_item ON catalog.item_variants (tenant_id, menu_item_id, sort);

CREATE TABLE catalog.item_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  menu_item_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  price_toman int NOT NULL DEFAULT 0 CHECK (price_toman BETWEEN 0 AND 100000000),
  max_qty int NOT NULL DEFAULT 1 CHECK (max_qty BETWEEN 1 AND 10),
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, menu_item_id) REFERENCES catalog.menu_items(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX item_addons_item ON catalog.item_addons (tenant_id, menu_item_id, sort);

-- Stock recipe of an add-on (inventory owns it; addon_id is a soft reference validated through CatalogPort).
CREATE TABLE inventory.addon_recipe_lines (
  tenant_id uuid NOT NULL,
  addon_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (addon_id, ingredient_id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES inventory.ingredients(tenant_id, id)
);

ALTER TABLE ordering.order_items
  ADD COLUMN variant_id uuid,
  ADD COLUMN variant_name text NOT NULL DEFAULT '',
  ADD COLUMN addons jsonb NOT NULL DEFAULT '[]',          -- [{id,name,price,qty}] snapshot
  ADD COLUMN recipe_factor numeric(6,3) NOT NULL DEFAULT 1;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalog.item_variants','catalog.item_addons','inventory.addon_recipe_lines'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog.item_variants, catalog.item_addons TO app_user;
GRANT SELECT, INSERT, DELETE ON inventory.addon_recipe_lines TO app_user;

-- Public menu: sizes (absolute prices) and add-ons; the listed price is the default size's price.
CREATE OR REPLACE FUNCTION catalog.public_menu(p_token text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ SELECT jsonb_build_object(
     'restaurant', t.name, 'branch', b.name,
     'branding', jsonb_build_object(
        'template', coalesce(br.template, 'noir'), 'accent', coalesce(br.accent_color, '#c9a15a'),
        'logo', br.logo_id, 'tagline', coalesce(br.tagline, ''), 'showImages', coalesce(br.show_images, true)),
     'categories', coalesce((
       SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'items', coalesce((
         SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'description', m.description,
                'price', coalesce(bi.price_toman, m.price_toman) + coalesce((SELECT v.price_delta FROM catalog.item_variants v WHERE v.menu_item_id = m.id AND v.active AND v.is_default LIMIT 1), 0),
                'available', coalesce(bi.available, true),
                'image', CASE WHEN coalesce(br.show_images, true) THEN m.image_id ELSE NULL END,
                'showDetails', m.show_details,
                'details', CASE WHEN m.show_details THEN m.details ELSE NULL END,
                'variants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'price', coalesce(bi.price_toman, m.price_toman) + v.price_delta, 'isDefault', v.is_default) ORDER BY v.sort, v.name)
                                      FROM catalog.item_variants v WHERE v.menu_item_id = m.id AND v.active), '[]'::jsonb),
                'addons', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price', a.price_toman) ORDER BY a.sort, a.name)
                                    FROM catalog.item_addons a WHERE a.menu_item_id = m.id AND a.active), '[]'::jsonb))
                ORDER BY m.sort, m.name)
         FROM catalog.menu_items m LEFT JOIN catalog.branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = b.id
         WHERE m.category_id = c.id AND m.tenant_id = c.tenant_id AND m.active), '[]'::jsonb))
         ORDER BY c.sort, c.name)
       FROM catalog.categories c WHERE c.tenant_id = b.tenant_id), '[]'::jsonb))
   FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id
   LEFT JOIN catalog.menu_branding br ON br.tenant_id = b.tenant_id
   WHERE b.qr_token = p_token AND t.status = 'active' $$;
