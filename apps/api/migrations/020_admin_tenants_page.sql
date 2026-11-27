-- The operator's tenant list must work at 10,000+ tenants: search, status filter and paging happen in the database,
-- not in the browser. Metadata only, same as admin_tenants().
CREATE FUNCTION platform.admin_tenants_page(p_q text, p_status text, p_limit int, p_offset int)
RETURNS TABLE (id uuid, slug text, name text, status text, created_at timestamptz, branch_count bigint, user_count bigint, active_user_count bigint, total bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = platform, identity, public AS
$$ SELECT t.id, t.slug, t.name, t.status, t.created_at,
          (SELECT count(*) FROM identity.branches b WHERE b.tenant_id = t.id),
          (SELECT count(*) FROM identity.users u WHERE u.tenant_id = t.id),
          (SELECT count(*) FROM identity.users u WHERE u.tenant_id = t.id AND u.active),
          count(*) OVER ()
   FROM identity.tenants t
   WHERE (p_status IS NULL OR t.status = p_status)
     AND (p_q IS NULL OR t.name ILIKE '%' || replace(replace(p_q, '%', '\%'), '_', '\_') || '%' OR t.slug ILIKE '%' || replace(replace(p_q, '%', '\%'), '_', '\_') || '%')
   ORDER BY t.created_at DESC, t.name
   LIMIT least(greatest(p_limit, 1), 100) OFFSET greatest(p_offset, 0) $$;
REVOKE EXECUTE ON FUNCTION platform.admin_tenants_page FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.admin_tenants_page TO app_user;
