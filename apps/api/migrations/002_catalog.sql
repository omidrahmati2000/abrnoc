-- Bounded context: catalog (what the restaurant sells). Owns categories, items and per-branch overrides.
CREATE TABLE catalog.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  name text NOT NULL,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE catalog.menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  category_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_toman int NOT NULL CHECK (price_toman >= 0),
  active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES catalog.categories(tenant_id, id)
);
CREATE INDEX menu_items_category ON catalog.menu_items (tenant_id, category_id, sort);

-- Per-branch price / availability override. Missing row = tenant default.
CREATE TABLE catalog.branch_items (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,
  price_toman int CHECK (price_toman >= 0),
  available boolean NOT NULL DEFAULT true,       -- "sold out" switch used by cashier/kitchen
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, menu_item_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, menu_item_id) REFERENCES catalog.menu_items(tenant_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalog.categories','catalog.menu_items','catalog.branch_items'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON catalog.menu_items FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON catalog.branch_items FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

GRANT SELECT, INSERT, UPDATE ON catalog.categories, catalog.menu_items, catalog.branch_items TO app_user;

-- Public QR menu read-model (unauthenticated => SECURITY DEFINER, returns only public fields, keyed by the QR token).
CREATE FUNCTION catalog.public_menu(p_token text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ SELECT jsonb_build_object(
     'restaurant', t.name, 'branch', b.name,
     'categories', coalesce((
       SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'items', coalesce((
         SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'description', m.description,
                'price', coalesce(bi.price_toman, m.price_toman), 'available', coalesce(bi.available, true))
                ORDER BY m.sort, m.name)
         FROM catalog.menu_items m LEFT JOIN catalog.branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = b.id
         WHERE m.category_id = c.id AND m.tenant_id = c.tenant_id AND m.active), '[]'::jsonb))
         ORDER BY c.sort, c.name)
       FROM catalog.categories c WHERE c.tenant_id = b.tenant_id), '[]'::jsonb))
   FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id
   WHERE b.qr_token = p_token AND t.status = 'active' $$;
REVOKE EXECUTE ON FUNCTION catalog.public_menu FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog.public_menu TO app_user;
