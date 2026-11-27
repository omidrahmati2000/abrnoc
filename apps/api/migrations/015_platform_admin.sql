-- Platform admin ("operator" of the whole SaaS): a separate identity space from tenant staff.
--   * own accounts, roles, permissions and sessions (cookie `asid`); a tenant login never works here and vice versa;
--   * the tables are NOT granted to app_user: the API reaches them only through the SECURITY DEFINER functions below,
--     which expose tenant METADATA only (name, status, counts) - never orders, menus, customers or staff passwords;
--   * every mutation writes platform.admin_audit.
-- Phase 1 permissions: tenant.view, tenant.create, tenant.suspend, admin.manage.

CREATE TABLE platform.admin_permissions (code text PRIMARY KEY, description text NOT NULL);
INSERT INTO platform.admin_permissions VALUES
  ('tenant.view',    'دیدن فهرست مجموعه‌ها (فقط فراداده)'),
  ('tenant.create',  'ساخت مجموعهٔ جدید همراه با شعبهٔ اول و حساب مدیر'),
  ('tenant.suspend', 'تعلیق و فعال‌سازی مجموعه'),
  ('admin.manage',   'مدیریت حساب‌های ادمین پلتفرم');

CREATE TABLE platform.admin_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL
);
CREATE TABLE platform.admin_role_permissions (
  role_id uuid NOT NULL REFERENCES platform.admin_roles(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES platform.admin_permissions(code),
  PRIMARY KEY (role_id, permission_code)
);
INSERT INTO platform.admin_roles (key, name) VALUES ('platform_owner', 'مدیر پلتفرم'), ('support', 'پشتیبان');
INSERT INTO platform.admin_role_permissions
  SELECT r.id, p.code FROM platform.admin_roles r, platform.admin_permissions p WHERE r.key = 'platform_owner';
INSERT INTO platform.admin_role_permissions SELECT id, 'tenant.view' FROM platform.admin_roles WHERE key = 'support';

CREATE TABLE platform.admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9_.-]{2,40}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 60),
  password_hash text NOT NULL,
  role_id uuid NOT NULL REFERENCES platform.admin_roles(id),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform.admin_sessions (
  token_hash text PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES platform.admins(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform.admin_audit (
  id bigserial PRIMARY KEY,
  admin_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON platform.admin_permissions, platform.admin_roles, platform.admin_role_permissions, platform.admins, platform.admin_sessions, platform.admin_audit FROM PUBLIC, app_user;

-- ---- authentication ----
CREATE FUNCTION platform.admin_lookup(p_username text) RETURNS TABLE (id uuid, password_hash text)
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ SELECT a.id, a.password_hash FROM platform.admins a WHERE a.username = lower(p_username) AND a.active $$;

CREATE FUNCTION platform.admin_session_create(p_hash text, p_admin uuid, p_expires timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ WITH s AS (INSERT INTO platform.admin_sessions (token_hash, admin_id, expires_at) VALUES (p_hash, p_admin, p_expires))
   INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id) VALUES (p_admin, 'admin.login', 'admin', p_admin::text) $$;

CREATE FUNCTION platform.admin_session_delete(p_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ WITH d AS (DELETE FROM platform.admin_sessions WHERE token_hash = p_hash RETURNING admin_id)
   INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id) SELECT admin_id, 'admin.logout', 'admin', admin_id::text FROM d $$;

CREATE FUNCTION platform.admin_session(p_hash text)
RETURNS TABLE (admin_id uuid, username text, display_name text, role_key text, role_name text, permissions text[])
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ SELECT a.id, a.username, a.display_name, r.key, r.name,
          ARRAY(SELECT rp.permission_code FROM platform.admin_role_permissions rp WHERE rp.role_id = r.id ORDER BY 1)
   FROM platform.admin_sessions s JOIN platform.admins a ON a.id = s.admin_id JOIN platform.admin_roles r ON r.id = a.role_id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND a.active $$;

CREATE FUNCTION platform.admin_password_hash(p_admin uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ SELECT password_hash FROM platform.admins WHERE id = p_admin AND active $$;

-- own password change: the caller's current session survives, every other session of that admin is revoked
CREATE FUNCTION platform.admin_password_set(p_admin uuid, p_hash text, p_keep_session text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ WITH u AS (UPDATE platform.admins SET password_hash = p_hash WHERE id = p_admin AND active RETURNING id),
        d AS (DELETE FROM platform.admin_sessions WHERE admin_id = p_admin AND token_hash <> p_keep_session)
   INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id) SELECT id, 'admin.password', 'admin', id::text FROM u $$;

-- ---- tenants (metadata only) ----
CREATE FUNCTION platform.admin_tenants()
RETURNS TABLE (id uuid, slug text, name text, status text, created_at timestamptz, branch_count bigint, user_count bigint, active_user_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = platform, identity, public AS
$$ SELECT t.id, t.slug, t.name, t.status, t.created_at,
          (SELECT count(*) FROM identity.branches b WHERE b.tenant_id = t.id),
          (SELECT count(*) FROM identity.users u WHERE u.tenant_id = t.id),
          (SELECT count(*) FROM identity.users u WHERE u.tenant_id = t.id AND u.active)
   FROM identity.tenants t ORDER BY t.created_at DESC, t.name $$;

CREATE FUNCTION platform.admin_tenant_create(p_admin uuid, p_slug text, p_name text, p_branch text, p_qr text,
                                             p_owner_username text, p_owner_name text, p_owner_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, identity, public AS $$
DECLARE tid uuid; bid uuid;
BEGIN
  INSERT INTO identity.tenants (slug, name) VALUES (p_slug, p_name) RETURNING id INTO tid;
  INSERT INTO identity.tenant_settings (tenant_id) VALUES (tid);
  INSERT INTO identity.branches (tenant_id, name, qr_token) VALUES (tid, p_branch, p_qr) RETURNING id INTO bid;
  PERFORM identity.provision_system_roles(tid);
  INSERT INTO identity.users (tenant_id, branch_id, username, display_name, password_hash, role_id)
  SELECT tid, NULL, lower(p_owner_username), p_owner_name, p_owner_hash, r.id FROM identity.roles r WHERE r.tenant_id = tid AND r.key = 'owner';
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_admin, 'tenant.create', 'tenant', tid::text, jsonb_build_object('slug', p_slug, 'name', p_name, 'owner', lower(p_owner_username)));
  RETURN tid;
END $$;

CREATE FUNCTION platform.admin_tenant_set_status(p_admin uuid, p_tenant uuid, p_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, identity, public AS $$
DECLARE n int;
BEGIN
  IF p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'bad_status'; END IF;
  UPDATE identity.tenants SET status = p_status WHERE id = p_tenant;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  IF p_status = 'suspended' THEN DELETE FROM identity.sessions WHERE tenant_id = p_tenant; END IF;   -- everyone is signed out at once
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_admin, 'tenant.' || p_status, 'tenant', p_tenant::text, '{}');
  RETURN true;
END $$;

-- ---- admin accounts ----
CREATE FUNCTION platform.admin_roles_list() RETURNS TABLE (key text, name text, permissions text[])
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ SELECT r.key, r.name, ARRAY(SELECT rp.permission_code FROM platform.admin_role_permissions rp WHERE rp.role_id = r.id ORDER BY 1)
   FROM platform.admin_roles r ORDER BY r.name $$;

CREATE FUNCTION platform.admin_admins() RETURNS TABLE (id uuid, username text, display_name text, role_key text, role_name text, active boolean, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = platform, public AS
$$ SELECT a.id, a.username, a.display_name, r.key, r.name, a.active, a.created_at
   FROM platform.admins a JOIN platform.admin_roles r ON r.id = a.role_id ORDER BY a.active DESC, a.created_at $$;

CREATE FUNCTION platform.admin_admin_create(p_actor uuid, p_username text, p_name text, p_hash text, p_role text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, public AS $$
DECLARE aid uuid;
BEGIN
  INSERT INTO platform.admins (username, display_name, password_hash, role_id)
  SELECT lower(p_username), p_name, p_hash, r.id FROM platform.admin_roles r WHERE r.key = p_role RETURNING id INTO aid;
  IF aid IS NULL THEN RAISE EXCEPTION 'bad_role'; END IF;
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_actor, 'admin.create', 'admin', aid::text, jsonb_build_object('username', lower(p_username), 'role', p_role));
  RETURN aid;
END $$;

CREATE FUNCTION platform.admin_admin_set_active(p_actor uuid, p_admin uuid, p_active boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, public AS $$
DECLARE n int;
BEGIN
  PERFORM pg_advisory_xact_lock(727275);                      -- serialises owner (de)activation: two owners cannot lock each other out
  IF NOT p_active AND EXISTS (SELECT 1 FROM platform.admins a JOIN platform.admin_roles r ON r.id = a.role_id WHERE a.id = p_admin AND r.key = 'platform_owner')
     AND NOT EXISTS (SELECT 1 FROM platform.admins a JOIN platform.admin_roles r ON r.id = a.role_id WHERE a.id <> p_admin AND a.active AND r.key = 'platform_owner') THEN
    RAISE EXCEPTION 'last_platform_owner';
  END IF;
  UPDATE platform.admins SET active = p_active WHERE id = p_admin;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN false; END IF;
  IF NOT p_active THEN DELETE FROM platform.admin_sessions WHERE admin_id = p_admin; END IF;
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_actor, CASE WHEN p_active THEN 'admin.activate' ELSE 'admin.deactivate' END, 'admin', p_admin::text, '{}');
  RETURN true;
END $$;

REVOKE EXECUTE ON FUNCTION platform.admin_lookup, platform.admin_password_hash, platform.admin_password_set, platform.admin_session_create, platform.admin_session_delete, platform.admin_session,
  platform.admin_tenants, platform.admin_tenant_create, platform.admin_tenant_set_status,
  platform.admin_roles_list, platform.admin_admins, platform.admin_admin_create, platform.admin_admin_set_active FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform.admin_lookup, platform.admin_password_hash, platform.admin_password_set, platform.admin_session_create, platform.admin_session_delete, platform.admin_session,
  platform.admin_tenants, platform.admin_tenant_create, platform.admin_tenant_set_status,
  platform.admin_roles_list, platform.admin_admins, platform.admin_admin_create, platform.admin_admin_set_active TO app_user;
