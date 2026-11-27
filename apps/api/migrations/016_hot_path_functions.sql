-- Hot-path functions as PL/pgSQL.
-- Found by the k6 load test (docs/CAPACITY.md): LANGUAGE sql functions are re-planned on EVERY call, PL/pgSQL caches the plan.
--   auth_session (runs on every authenticated request): 1.15 ms -> ~0.1 ms per call, it was 61% of all database time under load.
--   public_menu  (customer QR menu): same body, plan cached.
-- Behaviour and result shape are unchanged.

CREATE OR REPLACE FUNCTION identity.auth_session(p_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid, role text, role_name text, branch_id uuid, display_name text, username text, tenant_name text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$
BEGIN
  RETURN QUERY
  SELECT u.id, u.tenant_id, r.key, r.name, u.branch_id, u.display_name, u.username, t.name,
          CASE WHEN r.key = 'owner' AND r.is_system THEN ARRAY(SELECT code FROM identity.permissions ORDER BY code)
               ELSE ARRAY(SELECT rp.permission_code FROM identity.role_permissions rp WHERE rp.role_id = r.id ORDER BY 1) END
   FROM identity.sessions s
   JOIN identity.users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
   JOIN identity.roles r ON r.id = u.role_id AND r.tenant_id = u.tenant_id
   JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active AND t.status = 'active';
END $$;

CREATE OR REPLACE FUNCTION catalog.public_menu(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = catalog, identity, public AS
$$
BEGIN
  RETURN (
  SELECT jsonb_build_object(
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
   WHERE b.qr_token = p_token AND t.status = 'active'
  );
END $$;
