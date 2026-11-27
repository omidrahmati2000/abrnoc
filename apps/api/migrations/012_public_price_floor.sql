-- A size discount larger than the item price must never show a negative price to customers (the cashier path already floors at 0).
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
                'price', greatest(0, coalesce(bi.price_toman, m.price_toman) + coalesce((SELECT v.price_delta FROM catalog.item_variants v WHERE v.menu_item_id = m.id AND v.active AND v.is_default LIMIT 1), 0)),
                'available', coalesce(bi.available, true),
                'image', CASE WHEN coalesce(br.show_images, true) THEN m.image_id ELSE NULL END,
                'showDetails', m.show_details,
                'details', CASE WHEN m.show_details THEN m.details ELSE NULL END,
                'variants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'price', greatest(0, coalesce(bi.price_toman, m.price_toman) + v.price_delta), 'isDefault', v.is_default) ORDER BY v.sort, v.name)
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
