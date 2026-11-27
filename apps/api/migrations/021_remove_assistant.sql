-- The AI order-text assistant is removed from the product for this phase (see docs/DECISIONS.md, "No AI feature in this phase").
-- Forward-only: older migrations stay as they were; this one removes the permission, the usage table and its schema.
CREATE OR REPLACE FUNCTION identity.provision_system_roles(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; perms text[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('owner',       'مدیر',      'دسترسی کامل به همهٔ بخش‌ها',                  false),
      ('cashier',     'صندوق',     'ثبت سفارش، ارسال به آشپزخانه، تخفیف و بستن صورتحساب', true),
      ('waiter',      'گارسون',    'گرفتن سفارش از میز و ارسال به آشپزخانه (سفارش‌های باز را می‌بیند؛ بدون تاریخچه)', true),
      ('kitchen',     'آشپزخانه',  'مشاهده و آماده‌سازی سفارش‌ها، ثبت ضایعات',      true),
      ('storekeeper', 'انباردار',  'ورود کالا، ضایعات، شمارش و تاریخچهٔ انبار',     false)
    ) AS v(key, name, description, requires_branch)
  LOOP
    INSERT INTO identity.roles (tenant_id, key, name, description, is_system, requires_branch)
    VALUES (p_tenant, r.key, r.name, r.description, true, r.requires_branch) ON CONFLICT (tenant_id, key) DO NOTHING;
    perms := CASE r.key
      WHEN 'owner' THEN ARRAY(SELECT code FROM identity.permissions)
      WHEN 'cashier' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','order.history','order.customer.view','order.create','order.edit','order.send','order.discount','order.close','order.cancel','report.view.own']
      WHEN 'waiter' THEN ARRAY['menu.view','order.view','order.view.others','order.customer.view','order.create','order.edit','order.send','order.cancel']
      WHEN 'kitchen' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','kitchen.view','kitchen.work','stock.view','stock.waste']
      WHEN 'storekeeper' THEN ARRAY['menu.view','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','ingredient.manage']
    END;
    INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
    SELECT p_tenant, (SELECT id FROM identity.roles WHERE tenant_id = p_tenant AND key = r.key), unnest(perms)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

DELETE FROM identity.role_permissions WHERE permission_code = 'ai.use';
DELETE FROM identity.permissions WHERE code = 'ai.use';

DROP SCHEMA assistant CASCADE;                       -- only assistant.ai_usage (a daily call counter) lived here
ALTER ROLE app_user SET search_path = identity, catalog, inventory, ordering, platform, public;
