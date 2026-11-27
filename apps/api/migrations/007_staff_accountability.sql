-- Accountability per staff member: who created and who closed each order; own-data vs all-staff visibility.
ALTER TABLE ordering.orders ADD COLUMN closed_by uuid;
ALTER TABLE ordering.orders ADD FOREIGN KEY (tenant_id, closed_by) REFERENCES identity.users(tenant_id, id);
UPDATE ordering.orders SET closed_by = created_by WHERE status = 'closed' AND closed_by IS NULL;
CREATE INDEX orders_closed_by ON ordering.orders (tenant_id, closed_by, closed_at DESC) WHERE closed_by IS NOT NULL;

INSERT INTO identity.permissions (code, module, description) VALUES
  ('order.view.all',  'سفارش', 'دیدن سفارش‌های بسته‌شدهٔ همهٔ کارکنان (بدون آن فقط سفارش‌های خودش)'),
  ('report.view.own', 'گزارش', 'دیدن فروش و عملکرد خودش');

-- Cashiers get "my sales"; refresh the template used for new tenants and backfill existing ones.
CREATE OR REPLACE FUNCTION identity.provision_system_roles(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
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
      WHEN 'cashier' THEN ARRAY['menu.view','menu.availability','order.view','order.create','order.edit','order.send','order.discount','order.close','order.cancel','ai.use','report.view.own']
      WHEN 'kitchen' THEN ARRAY['menu.view','menu.availability','order.view','kitchen.view','kitchen.work','stock.view','stock.waste']
      WHEN 'storekeeper' THEN ARRAY['menu.view','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','ingredient.manage']
    END;
    INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
    SELECT p_tenant, (SELECT id FROM identity.roles WHERE tenant_id = p_tenant AND key = r.key), unnest(perms)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;
-- existing tenants: cashier role gains report.view.own; owner role gains the new catalog entries
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, 'report.view.own' FROM identity.roles r WHERE r.key = 'cashier' AND r.is_system ON CONFLICT DO NOTHING;
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, p.code FROM identity.roles r CROSS JOIN identity.permissions p WHERE r.key = 'owner' AND r.is_system ON CONFLICT DO NOTHING;
