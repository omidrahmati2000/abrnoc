-- Identity v2: one PERSON can belong to several restaurants and hold several roles, each role at one branch or at all of them.
--   identity.accounts   : the global login (username + password). A human has ONE account, whatever restaurants they work for. Not tenant-scoped,
--                         so the app role has no direct access: only the SECURITY DEFINER functions below touch it.
--   identity.users      : the person's MEMBERSHIP in one restaurant (tenant-scoped, RLS as before). Every foreign key that already pointed at
--                         users(tenant_id, id) (orders, ledger, payments, audit ...) keeps working unchanged. One row per (restaurant, account).
--   identity.user_roles : role ASSIGNMENTS of a membership: (role, branch or NULL = every branch). Effective permissions in a branch are the
--                         union of the roles assigned there or everywhere. A branch manager is a role assigned to one branch.
-- Existing users become accounts with the SAME id, one membership each, and one assignment from their old role/branch, so nothing changes for them.
-- Why a password belongs to the account: a person must not need a different login for every restaurant. The danger that follows (whoever knows
-- the password reaches every restaurant of that person) is handled in the API: a restaurant can only invite an existing account whose password the
-- person has changed themself, and a restaurant admin cannot reset the password of a person who works for more than one restaurant.

CREATE TABLE identity.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT false,    -- true while the password was chosen by someone else (an admin); such an account cannot be invited elsewhere
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER touch BEFORE UPDATE ON identity.accounts FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
REVOKE ALL ON identity.accounts FROM PUBLIC;

INSERT INTO identity.accounts (id, username, password_hash, active, created_at) SELECT id, username, password_hash, active, created_at FROM identity.users;
ALTER TABLE identity.users ADD COLUMN account_id uuid, ADD COLUMN invited boolean NOT NULL DEFAULT false, ADD COLUMN last_login_at timestamptz;
UPDATE identity.users SET account_id = id;
ALTER TABLE identity.users ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE identity.users ADD FOREIGN KEY (account_id) REFERENCES identity.accounts(id);
ALTER TABLE identity.users ADD CONSTRAINT users_one_membership_per_restaurant UNIQUE (tenant_id, account_id);
CREATE INDEX users_account ON identity.users (account_id);

CREATE TABLE identity.user_roles (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role_id uuid NOT NULL,
  branch_id uuid,                                        -- NULL = this role applies in every branch of the restaurant
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES identity.roles(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id)
);
CREATE UNIQUE INDEX user_roles_unique ON identity.user_roles (user_id, role_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX user_roles_user ON identity.user_roles (tenant_id, user_id);
CREATE INDEX user_roles_role ON identity.user_roles (tenant_id, role_id);
ALTER TABLE identity.user_roles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON identity.user_roles USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT, DELETE ON identity.user_roles TO app_user;
INSERT INTO identity.user_roles (tenant_id, user_id, role_id, branch_id) SELECT tenant_id, id, role_id, branch_id FROM identity.users;

DROP FUNCTION identity.auth_lookup_user(text);
DROP FUNCTION identity.auth_session(text);

CREATE FUNCTION identity.auth_lookup_account(p_username text)
RETURNS TABLE (account_id uuid, password_hash text, must_change_password boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT a.id, a.password_hash, a.must_change_password FROM identity.accounts a
   WHERE a.username = lower(p_username) AND a.active
     AND EXISTS (SELECT 1 FROM identity.users u JOIN identity.tenants t ON t.id = u.tenant_id
                 WHERE u.account_id = a.id AND u.active AND NOT u.invited AND t.status = 'active') $$;

CREATE FUNCTION identity.account_memberships(p_account uuid)
RETURNS TABLE (user_id uuid, tenant_id uuid, tenant_name text, display_name text, last_login_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, t.name, u.display_name, u.last_login_at
   FROM identity.users u JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE u.account_id = p_account AND u.active AND NOT u.invited AND t.status = 'active'
   ORDER BY u.last_login_at DESC NULLS LAST, t.name, u.id $$;

CREATE FUNCTION identity.account_invitations(p_account uuid)
RETURNS TABLE (user_id uuid, tenant_id uuid, tenant_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, t.name FROM identity.users u JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE u.account_id = p_account AND u.invited AND NOT u.active AND t.status = 'active' ORDER BY t.name $$;

CREATE FUNCTION identity.account_answer_invitation(p_account uuid, p_user uuid, p_accept boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = identity, public AS
$$ DECLARE n int;
BEGIN
  IF p_accept THEN UPDATE identity.users SET active = true, invited = false WHERE id = p_user AND account_id = p_account AND invited AND NOT active;
  ELSE DELETE FROM identity.users WHERE id = p_user AND account_id = p_account AND invited AND NOT active; END IF;
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n > 0;
END $$;

CREATE FUNCTION identity.account_get_hash(p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS $$ SELECT password_hash FROM identity.accounts WHERE id = p_account $$;

CREATE FUNCTION identity.account_set_password(p_account uuid, p_hash text, p_must_change boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ UPDATE identity.accounts SET password_hash = p_hash, must_change_password = p_must_change WHERE id = p_account $$;

CREATE FUNCTION identity.account_create(p_username text, p_hash text, p_must_change boolean) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ INSERT INTO identity.accounts (username, password_hash, must_change_password) VALUES (lower(p_username), p_hash, p_must_change) RETURNING id $$;

CREATE FUNCTION identity.account_info(p_username text)
RETURNS TABLE (id uuid, must_change_password boolean, active boolean, memberships int, username text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT a.id, a.must_change_password, a.active, (SELECT count(*)::int FROM identity.users u WHERE u.account_id = a.id), a.username
   FROM identity.accounts a WHERE a.username = lower(p_username) $$;

CREATE FUNCTION identity.account_membership_count(p_account uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT count(*)::int FROM identity.users WHERE account_id = p_account $$;

CREATE FUNCTION identity.account_username(p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = identity, public AS $$ SELECT username FROM identity.accounts WHERE id = p_account $$;

CREATE FUNCTION identity.account_revoke_sessions(p_account uuid, p_keep text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ DELETE FROM identity.sessions s USING identity.users u
   WHERE s.user_id = u.id AND s.tenant_id = u.tenant_id AND u.account_id = p_account AND s.token_hash <> coalesce(p_keep, '') $$;

CREATE FUNCTION identity.auth_session(p_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid, account_id uuid, display_name text, username text, tenant_name text, must_change_password boolean, assignments jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = identity, public AS
$$
BEGIN
  RETURN QUERY
  SELECT u.id, u.tenant_id, u.account_id, u.display_name, a.username, t.name, a.must_change_password,
         coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'roleKey', r.key, 'roleName', r.name, 'branchId', ur.branch_id,
                     'permissions', CASE WHEN r.key = 'owner' AND r.is_system
                                         THEN (SELECT jsonb_agg(p.code ORDER BY p.code) FROM identity.permissions p)
                                         ELSE coalesce((SELECT jsonb_agg(rp.permission_code ORDER BY rp.permission_code) FROM identity.role_permissions rp WHERE rp.role_id = r.id), '[]'::jsonb) END)
                   ORDER BY r.name, ur.branch_id NULLS FIRST)
                   FROM identity.user_roles ur JOIN identity.roles r ON r.id = ur.role_id AND r.tenant_id = ur.tenant_id
                   WHERE ur.user_id = u.id AND ur.tenant_id = u.tenant_id), '[]'::jsonb)
  FROM identity.sessions s
  JOIN identity.users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
  JOIN identity.accounts a ON a.id = u.account_id AND a.active
  JOIN identity.tenants t ON t.id = u.tenant_id
  WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active AND NOT u.invited AND t.status = 'active';
END $$;

REVOKE EXECUTE ON FUNCTION identity.auth_lookup_account, identity.account_memberships, identity.account_invitations, identity.account_answer_invitation, identity.account_get_hash,
  identity.account_set_password, identity.account_create, identity.account_info, identity.account_membership_count, identity.account_username, identity.account_revoke_sessions, identity.auth_session FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.auth_lookup_account, identity.account_memberships, identity.account_invitations, identity.account_answer_invitation, identity.account_get_hash,
  identity.account_set_password, identity.account_create, identity.account_info, identity.account_membership_count, identity.account_username, identity.account_revoke_sessions, identity.auth_session TO app_user;

-- the operator creates the first owner of a restaurant: an account with a TEMPORARY password (must change), one membership, the owner role everywhere
CREATE OR REPLACE FUNCTION platform.admin_tenant_create(p_admin uuid, p_slug text, p_name text, p_branch text, p_qr text,
                                             p_owner_username text, p_owner_name text, p_owner_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, identity, public AS $$
DECLARE tid uuid; bid uuid; aid uuid; uid uuid;
BEGIN
  INSERT INTO identity.tenants (slug, name) VALUES (p_slug, p_name) RETURNING id INTO tid;
  INSERT INTO identity.tenant_settings (tenant_id) VALUES (tid);
  INSERT INTO identity.branches (tenant_id, name, qr_token) VALUES (tid, p_branch, p_qr) RETURNING id INTO bid;
  PERFORM identity.provision_system_roles(tid);
  INSERT INTO identity.accounts (username, password_hash, must_change_password) VALUES (lower(p_owner_username), p_owner_hash, true) RETURNING id INTO aid;
  INSERT INTO identity.users (tenant_id, account_id, display_name) VALUES (tid, aid, p_owner_name) RETURNING id INTO uid;
  INSERT INTO identity.user_roles (tenant_id, user_id, role_id, branch_id) SELECT tid, uid, r.id, NULL FROM identity.roles r WHERE r.tenant_id = tid AND r.key = 'owner';
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_admin, 'tenant.create', 'tenant', tid::text, jsonb_build_object('slug', p_slug, 'name', p_name, 'owner', lower(p_owner_username)));
  RETURN tid;
END $$;

ALTER TABLE identity.users DROP COLUMN username, DROP COLUMN password_hash, DROP COLUMN role_id, DROP COLUMN branch_id;

-- branch manager: a new system role for new restaurants (below) and for the existing ones (right here, without touching their other roles)
CREATE OR REPLACE FUNCTION identity.provision_system_roles(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; perms text[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('owner',       'مدیر',      'دسترسی کامل به همهٔ بخش‌ها',                  false),
      ('cashier',     'صندوق',     'ثبت سفارش، ارسال به آشپزخانه، تخفیف و بستن صورتحساب', true),
      ('waiter',      'گارسون',    'گرفتن سفارش از میز و ارسال به آشپزخانه (سفارش‌های باز را می‌بیند؛ بدون تاریخچه)', true),
      ('kitchen',     'آشپزخانه',  'مشاهده و آماده‌سازی سفارش‌ها، ثبت ضایعات',      true),
      ('storekeeper', 'انباردار',  'ورود کالا، ضایعات، شمارش و تاریخچهٔ انبار',     false),
      ('branch_manager', 'رئیس شعبه', 'مدیریت یک شعبه: سفارش، آشپزخانه، انبار، گزارش و کارکنان همان شعبه (نه منو و مواد تعریف‌شده برای کل مجموعه)', true)
    ) AS v(key, name, description, requires_branch)
  LOOP
    INSERT INTO identity.roles (tenant_id, key, name, description, is_system, requires_branch)
    VALUES (p_tenant, r.key, r.name, r.description, true, r.requires_branch) ON CONFLICT (tenant_id, key) DO NOTHING;
    perms := CASE r.key
      WHEN 'owner' THEN ARRAY(SELECT code FROM identity.permissions)
      WHEN 'cashier' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','order.history','order.customer.view','order.create','order.edit','order.send','order.discount','order.close','order.cancel','report.view.own']
      WHEN 'waiter' THEN ARRAY['menu.view','order.view','order.view.others','order.customer.view','order.create','order.edit','order.send','order.cancel']
      WHEN 'kitchen' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','kitchen.view','kitchen.work','stock.view','stock.waste']
      WHEN 'branch_manager' THEN ARRAY['menu.view','menu.price','menu.availability','order.view','order.view.others','order.history','order.customer.view','order.create','order.edit','order.send','order.discount','order.close','order.close.force','order.cancel','order.cancel.started','kitchen.view','kitchen.work','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','report.view','report.view.own','staff.view','staff.manage']
      WHEN 'storekeeper' THEN ARRAY['menu.view','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','ingredient.manage']
    END;
    INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
    SELECT p_tenant, (SELECT id FROM identity.roles WHERE tenant_id = p_tenant AND key = r.key), unnest(perms)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

INSERT INTO identity.roles (tenant_id, key, name, description, is_system, requires_branch)
SELECT id, 'branch_manager', 'رئیس شعبه', 'مدیریت یک شعبه: سفارش، آشپزخانه، انبار، گزارش و کارکنان همان شعبه (نه منو و مواد تعریف‌شده برای کل مجموعه)', true, true FROM identity.tenants
ON CONFLICT (tenant_id, key) DO NOTHING;
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, p FROM identity.roles r CROSS JOIN unnest(ARRAY['menu.view','menu.price','menu.availability','order.view','order.view.others','order.history','order.customer.view','order.create','order.edit','order.send','order.discount','order.close','order.close.force','order.cancel','order.cancel.started','kitchen.view','kitchen.work','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','report.view','report.view.own','staff.view','staff.manage']) AS p
WHERE r.key = 'branch_manager' AND r.is_system ON CONFLICT DO NOTHING;
