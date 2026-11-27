-- Customer-facing menu presentation: owner-controlled branding (template, accent colour, logo), product photos
-- and per-item detail pages. Images are stored per tenant (bytea, size/type-limited) and served through a
-- SECURITY DEFINER function that only returns media currently used by the public menu.

CREATE TABLE catalog.media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  kind text NOT NULL CHECK (kind IN ('item','logo')),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),  -- no SVG on purpose (script injection)
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 2097152),
  bytes bytea NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

ALTER TABLE catalog.menu_items
  ADD COLUMN image_id uuid,
  ADD COLUMN show_details boolean NOT NULL DEFAULT false,   -- when true the customer can open a detail page for this item
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}';           -- long text, ingredients, allergens, calories, prep time, portion, tags (validated in the API)
ALTER TABLE catalog.menu_items
  ADD FOREIGN KEY (tenant_id, image_id) REFERENCES catalog.media(tenant_id, id) ON DELETE SET NULL (image_id);

CREATE TABLE catalog.menu_branding (
  tenant_id uuid PRIMARY KEY REFERENCES identity.tenants(id),
  template text NOT NULL DEFAULT 'noir' CHECK (template IN ('noir','ivory')),
  accent_color text NOT NULL DEFAULT '#c9a15a' CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_id uuid,
  tagline text NOT NULL DEFAULT '' CHECK (char_length(tagline) <= 80),
  show_images boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, logo_id) REFERENCES catalog.media(tenant_id, id) ON DELETE SET NULL (logo_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalog.media','catalog.menu_branding'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON catalog.menu_branding FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
GRANT SELECT, INSERT, DELETE ON catalog.media TO app_user;
GRANT SELECT, INSERT, UPDATE ON catalog.menu_branding TO app_user;

INSERT INTO identity.permissions (code, module, description) VALUES ('menu.branding', 'منو', 'تنظیم ظاهر منوی مشتری (قالب، رنگ، لوگو، عکس و جزئیات)');
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'menu.branding' FROM identity.roles r WHERE r.key = 'owner' AND r.is_system ON CONFLICT DO NOTHING;

-- Public menu read-model, now with branding, photos and (only for opted-in items) details.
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
                'price', coalesce(bi.price_toman, m.price_toman), 'available', coalesce(bi.available, true),
                'image', m.image_id, 'showDetails', m.show_details,
                'details', CASE WHEN m.show_details THEN m.details ELSE NULL END)
                ORDER BY m.sort, m.name)
         FROM catalog.menu_items m LEFT JOIN catalog.branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = b.id
         WHERE m.category_id = c.id AND m.tenant_id = c.tenant_id AND m.active), '[]'::jsonb))
         ORDER BY c.sort, c.name)
       FROM catalog.categories c WHERE c.tenant_id = b.tenant_id), '[]'::jsonb))
   FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id
   LEFT JOIN catalog.menu_branding br ON br.tenant_id = b.tenant_id
   WHERE b.qr_token = p_token AND t.status = 'active' $$;

-- Public image bytes: only media that the public menu actually references (an unreferenced upload is never served).
CREATE FUNCTION catalog.public_media(p_id uuid) RETURNS TABLE (content_type text, bytes bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ SELECT m.content_type, m.bytes FROM catalog.media m
   JOIN identity.tenants t ON t.id = m.tenant_id AND t.status = 'active'
   WHERE m.id = p_id AND (EXISTS (SELECT 1 FROM catalog.menu_items i WHERE i.image_id = m.id AND i.active)
                       OR EXISTS (SELECT 1 FROM catalog.menu_branding b WHERE b.logo_id = m.id)) $$;
REVOKE EXECUTE ON FUNCTION catalog.public_media FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog.public_media TO app_user;
