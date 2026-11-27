-- ============================================================================================
-- Multi-tenant foundation. One database, one schema per bounded context, tenant_id on every row,
-- Postgres Row-Level Security as the enforcement point.
--
--   identity   tenants, branches, users, sessions, tenant_settings   (the shared kernel)
--   platform   audit_log, outbox_events                              (cross-cutting, append-only)
--   catalog    categories, menu_items, branch_items
--   inventory  ingredients, recipe_lines, stock_movements
--   ordering   orders, order_items
--   assistant  ai_usage
--
-- Rules that keep a later split into services cheap:
--   * tables reference identity (tenant/branch/user) with real FKs; references BETWEEN other contexts are
--     "soft" (plain uuid, validated through the owning module's port), never FKs;
--   * every tenant table: tenant_id first in indexes and part of composite FKs (tenant_id, id);
--   * the app connects as app_user (not owner, no BYPASSRLS): no tenant set => no rows (fail closed).
-- ============================================================================================

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS catalog;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS ordering;
CREATE SCHEMA IF NOT EXISTS assistant;
GRANT USAGE ON SCHEMA identity, platform, catalog, inventory, ordering, assistant TO app_user;
-- unqualified names in SQL resolve to the right context (table names are unique across schemas)
ALTER ROLE app_user SET search_path = identity, catalog, inventory, ordering, platform, assistant, public;

CREATE FUNCTION platform.app_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION platform.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- ---------------------------------------------------------------- identity
CREATE TABLE identity.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity.tenant_settings (
  tenant_id uuid PRIMARY KEY REFERENCES identity.tenants(id),
  cashier_max_discount_percent int NOT NULL DEFAULT 10 CHECK (cashier_max_discount_percent BETWEEN 0 AND 100),
  allow_negative_stock boolean NOT NULL DEFAULT true,
  timezone text NOT NULL DEFAULT 'Asia/Tehran',
  currency text NOT NULL DEFAULT 'IRT',          -- stored money unit: integer Toman
  features jsonb NOT NULL DEFAULT '{}',          -- per-tenant feature flags / plan switches
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE identity.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  name text NOT NULL,
  qr_token text NOT NULL UNIQUE,                 -- unguessable, printed on table QR codes
  order_seq int NOT NULL DEFAULT 0,              -- per-branch order number counter
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE identity.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  branch_id uuid,                                -- NULL = may work in every branch of the tenant
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','cashier','kitchen','storekeeper')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id)
);

CREATE TABLE identity.sessions (
  token_hash text PRIMARY KEY,                   -- sha256 of the cookie value; the raw token is never stored
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users(tenant_id, id)
);

-- ---------------------------------------------------------------- platform (cross-cutting, append-only)
CREATE TABLE platform.audit_log (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_at ON platform.audit_log (tenant_id, at DESC);

-- Transactional outbox: domain events written in the same transaction as the change they describe.
CREATE TABLE platform.outbox_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  type text NOT NULL,
  aggregate text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz                       -- set by the (future) relay
);
CREATE INDEX outbox_unpublished ON platform.outbox_events (id) WHERE published_at IS NULL;

-- ---------------------------------------------------------------- RLS
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['identity.branches','identity.users','identity.sessions','identity.tenant_settings',
                           'platform.audit_log','platform.outbox_events'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
ALTER TABLE identity.tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON identity.tenants USING (id = platform.app_tenant()) WITH CHECK (id = platform.app_tenant());

-- updated_at maintenance
CREATE TRIGGER touch BEFORE UPDATE ON identity.tenants FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON identity.tenant_settings FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON identity.branches FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON identity.users FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

-- ---------------------------------------------------------------- privileges (least privilege)
GRANT SELECT, INSERT, UPDATE ON identity.tenants, identity.tenant_settings, identity.branches, identity.users TO app_user;
GRANT SELECT, INSERT, DELETE ON identity.sessions TO app_user;
GRANT SELECT, INSERT ON platform.audit_log TO app_user;                    -- append-only
GRANT SELECT, INSERT, UPDATE (published_at) ON platform.outbox_events TO app_user;
GRANT USAGE ON SEQUENCE platform.audit_log_id_seq, platform.outbox_events_id_seq TO app_user;
GRANT EXECUTE ON FUNCTION platform.app_tenant() TO app_user;

-- ---------------------------------------------------------------- the only legitimate cross-tenant reads
-- SECURITY DEFINER runs as the owner (bypasses RLS) and returns only what the caller needs.
CREATE FUNCTION identity.auth_lookup_user(p_username text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, role text, branch_id uuid, display_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, u.password_hash, u.role, u.branch_id, u.display_name
   FROM identity.users u JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE u.username = lower(p_username) AND u.active AND t.status = 'active' $$;

CREATE FUNCTION identity.auth_session(p_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid, role text, branch_id uuid, display_name text, username text, tenant_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, u.role, u.branch_id, u.display_name, u.username, t.name
   FROM identity.sessions s
   JOIN identity.users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
   JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active AND t.status = 'active' $$;

REVOKE EXECUTE ON FUNCTION identity.auth_lookup_user, identity.auth_session FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.auth_lookup_user, identity.auth_session TO app_user;
