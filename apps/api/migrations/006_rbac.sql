-- ============================================================================================
-- RBAC: permissions are a global catalog (code), roles are per-tenant bundles of permissions,
-- users hold exactly one role. Routes/services check PERMISSIONS, never role names.
--   * `owner` is a system role that always holds EVERY permission in the catalog (including ones added later).
--   * cashier / kitchen / storekeeper are system roles seeded per tenant; their permissions are editable by the owner.
--   * owners can create custom roles; nobody can grant a permission they do not hold themselves (enforced in the API).
-- ============================================================================================

CREATE TABLE identity.permissions (
  code text PRIMARY KEY,
  module text NOT NULL,
  description text NOT NULL
);
INSERT INTO identity.permissions (code, module, description) VALUES
  ('menu.view',               'منو',       'دیدن منو و قیمت‌ها'),
  ('menu.manage',             'منو',       'افزودن و ویرایش دسته و آیتم، فعال/غیرفعال‌کردن'),
  ('menu.price',              'منو',       'تعیین قیمت ویژهٔ شعبه'),
  ('menu.availability',       'منو',       'ناموجود/موجود کردن آیتم در شعبه'),
  ('recipe.manage',           'منو',       'دیدن و ویرایش دستور پخت'),
  ('order.view',              'سفارش',     'دیدن سفارش‌ها'),
  ('order.create',            'سفارش',     'ساختن سفارش جدید'),
  ('order.edit',              'سفارش',     'افزودن و ویرایش قلم‌های سفارش'),
  ('order.send',              'سفارش',     'ارسال سفارش به آشپزخانه'),
  ('order.discount',          'سفارش',     'اعمال تخفیف (تا سقف تعیین‌شده در تنظیمات)'),
  ('order.discount.unlimited','سفارش',     'اعمال تخفیف بدون سقف'),
  ('order.close',             'سفارش',     'بستن صورتحساب'),
  ('order.close.force',       'سفارش',     'بستن صورتحساب با اقلام آماده‌نشده'),
  ('order.cancel',            'سفارش',     'لغو قلم یا سفارش (پیش از پخت)'),
  ('order.cancel.started',    'سفارش',     'لغو قلم در حال پخت (ضایعات)'),
  ('kitchen.view',            'آشپزخانه',  'دیدن صفحهٔ آشپزخانه'),
  ('kitchen.work',            'آشپزخانه',  'شروع، آماده و برگشت وضعیت اقلام'),
  ('stock.view',              'انبار',     'دیدن موجودی'),
  ('stock.receive',           'انبار',     'ثبت ورود کالا'),
  ('stock.waste',             'انبار',     'ثبت ضایعات'),
  ('stock.adjust',            'انبار',     'اصلاح موجودی با شمارش'),
  ('stock.history',           'انبار',     'دیدن تاریخچهٔ حرکت‌های انبار'),
  ('ingredient.manage',       'انبار',     'تعریف مواد اولیه'),
  ('report.view',             'گزارش',     'دیدن گزارش فروش'),
  ('audit.view',              'گزارش',     'دیدن رویدادهای حساس (ممیزی)'),
  ('staff.view',              'مدیریت',    'دیدن فهرست کارکنان و نقش‌ها'),
  ('staff.manage',            'مدیریت',    'افزودن، ویرایش و غیرفعال‌کردن کارکنان، گذرواژهٔ جدید'),
  ('role.manage',             'مدیریت',    'ساخت و ویرایش نقش‌ها و دسترسی‌ها'),
  ('settings.manage',         'مدیریت',    'تغییر تنظیمات رستوران'),
  ('ai.use',                  'هوش مصنوعی','استفاده از ثبت سریع سفارش با متن');

CREATE TABLE identity.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  key text NOT NULL,                              -- stable identifier ('owner', 'cashier', 'custom_ab12…')
  name text NOT NULL,                             -- display name, editable
  description text NOT NULL DEFAULT '',
  is_system boolean NOT NULL DEFAULT false,       -- system roles cannot be deleted
  requires_branch boolean NOT NULL DEFAULT false, -- members must be bound to one branch
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key)
);

CREATE TABLE identity.role_permissions (
  tenant_id uuid NOT NULL,
  role_id uuid NOT NULL,
  permission_code text NOT NULL REFERENCES identity.permissions(code),
  PRIMARY KEY (role_id, permission_code),
  FOREIGN KEY (tenant_id, role_id) REFERENCES identity.roles(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE identity.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.role_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON identity.roles USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
CREATE POLICY tenant_isolation ON identity.role_permissions USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
CREATE TRIGGER touch BEFORE UPDATE ON identity.roles FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

GRANT SELECT ON identity.permissions TO app_user;                       -- the catalog is read-only for the app
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.roles, identity.role_permissions TO app_user;

-- Creates the four system roles for ONE tenant (run under that tenant's context, or as owner for backfill).
CREATE FUNCTION identity.provision_system_roles(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; perms text[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('owner',       'مدیر',      'دسترسی کامل به همهٔ بخش‌ها',                  false),
      ('cashier',     'صندوق',     'ثبت سفارش، ارسال به آشپزخانه، تخفیف و بستن صورتحساب', true),
      ('kitchen',     'آشپزخانه',  'مشاهده و آماده‌سازی سفارش‌ها، ثبت ضایعات',      true),
      ('storekeeper', 'انباردار',  'ورود کالا، ضایعات، شمارش و تاریخچهٔ انبار',     false)
    ) AS v(key, name, description, requires_branch)
  LOOP
    INSERT INTO identity.roles (tenant_id, key, name, description, is_system, requires_branch)
    VALUES (p_tenant, r.key, r.name, r.description, true, r.requires_branch) ON CONFLICT (tenant_id, key) DO NOTHING;
    perms := CASE r.key
      WHEN 'owner' THEN ARRAY(SELECT code FROM identity.permissions)
      WHEN 'cashier' THEN ARRAY['menu.view','menu.availability','order.view','order.create','order.edit','order.send','order.discount','order.close','order.cancel','ai.use']
      WHEN 'kitchen' THEN ARRAY['menu.view','menu.availability','order.view','kitchen.view','kitchen.work','stock.view','stock.waste']
      WHEN 'storekeeper' THEN ARRAY['menu.view','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','ingredient.manage']
    END;
    INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
    SELECT p_tenant, (SELECT id FROM identity.roles WHERE tenant_id = p_tenant AND key = r.key), unnest(perms)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION identity.provision_system_roles(uuid) TO app_user;

-- ---- move users from the old role text column to roles (backfill existing tenants) ----
SELECT identity.provision_system_roles(id) FROM identity.tenants;
ALTER TABLE identity.users ADD COLUMN role_id uuid;
UPDATE identity.users u SET role_id = r.id FROM identity.roles r WHERE r.tenant_id = u.tenant_id AND r.key = u.role;
ALTER TABLE identity.users ALTER COLUMN role_id SET NOT NULL;
ALTER TABLE identity.users ADD FOREIGN KEY (tenant_id, role_id) REFERENCES identity.roles(tenant_id, id);
ALTER TABLE identity.users DROP COLUMN role;

-- ---- auth functions now return the role and its effective permissions (owner = the whole catalog) ----
DROP FUNCTION identity.auth_lookup_user(text);
DROP FUNCTION identity.auth_session(text);

CREATE FUNCTION identity.auth_lookup_user(p_username text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, role text, branch_id uuid, display_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, u.password_hash, r.key, u.branch_id, u.display_name
   FROM identity.users u JOIN identity.tenants t ON t.id = u.tenant_id JOIN identity.roles r ON r.id = u.role_id AND r.tenant_id = u.tenant_id
   WHERE u.username = lower(p_username) AND u.active AND t.status = 'active' $$;

CREATE FUNCTION identity.auth_session(p_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid, role text, role_name text, branch_id uuid, display_name text, username text, tenant_name text, permissions text[])
LANGUAGE sql SECURITY DEFINER SET search_path = identity, public AS
$$ SELECT u.id, u.tenant_id, r.key, r.name, u.branch_id, u.display_name, u.username, t.name,
          CASE WHEN r.key = 'owner' AND r.is_system THEN ARRAY(SELECT code FROM identity.permissions ORDER BY code)
               ELSE ARRAY(SELECT rp.permission_code FROM identity.role_permissions rp WHERE rp.role_id = r.id ORDER BY 1) END
   FROM identity.sessions s
   JOIN identity.users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
   JOIN identity.roles r ON r.id = u.role_id AND r.tenant_id = u.tenant_id
   JOIN identity.tenants t ON t.id = u.tenant_id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active AND t.status = 'active' $$;

REVOKE EXECUTE ON FUNCTION identity.auth_lookup_user, identity.auth_session FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.auth_lookup_user, identity.auth_session TO app_user;
