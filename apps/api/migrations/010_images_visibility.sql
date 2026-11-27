-- "Show photos" off must really hide photos: the public menu stops listing image ids and the media endpoint stops serving item photos.
-- (The logo is branding, not a product photo, so it stays available.)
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
                'image', CASE WHEN coalesce(br.show_images, true) THEN m.image_id ELSE NULL END,
                'showDetails', m.show_details,
                'details', CASE WHEN m.show_details THEN m.details ELSE NULL END)
                ORDER BY m.sort, m.name)
         FROM catalog.menu_items m LEFT JOIN catalog.branch_items bi ON bi.menu_item_id = m.id AND bi.branch_id = b.id
         WHERE m.category_id = c.id AND m.tenant_id = c.tenant_id AND m.active), '[]'::jsonb))
         ORDER BY c.sort, c.name)
       FROM catalog.categories c WHERE c.tenant_id = b.tenant_id), '[]'::jsonb))
   FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id
   LEFT JOIN catalog.menu_branding br ON br.tenant_id = b.tenant_id
   WHERE b.qr_token = p_token AND t.status = 'active' $$;

CREATE OR REPLACE FUNCTION catalog.public_media(p_id uuid) RETURNS TABLE (content_type text, bytes bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ SELECT m.content_type, m.bytes FROM catalog.media m
   JOIN identity.tenants t ON t.id = m.tenant_id AND t.status = 'active'
   WHERE m.id = p_id AND (
     EXISTS (SELECT 1 FROM catalog.menu_items i LEFT JOIN catalog.menu_branding b ON b.tenant_id = i.tenant_id
             WHERE i.image_id = m.id AND i.active AND coalesce(b.show_images, true))
     OR EXISTS (SELECT 1 FROM catalog.menu_branding b WHERE b.logo_id = m.id)) $$;
