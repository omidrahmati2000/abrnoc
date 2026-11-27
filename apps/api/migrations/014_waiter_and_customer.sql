-- Floor service: a WAITER role (walks the floor, takes table orders on a phone) and optional customer contact on an order.
--   * waiter: sees ALL currently open orders (a waiter may have to follow up a colleague's table) but has NO order history:
--     closed/cancelled orders are invisible to them. No payment, no discount, no stock, no reports.
--   * order.view.others: see open orders created by colleagues. Standard for waiter, cashier and kitchen; an owner may remove it
--     per role (the role then sees only its own open tabs).
--   * order.history: see CLOSED/CANCELLED orders that the person created or closed (cashier standard; waiter none).
--     order.view.all (existing) widens this to every staff member's history.
--   * order.customer.view: see the customer's phone number (kitchen never needs it).
-- Customer name/phone live on the order for now (no customer table until the loyalty-club phase, see ROADMAP).

INSERT INTO identity.permissions (code, module, description) VALUES
  ('order.view.others',   'سفارش', 'دیدن سفارش‌های بازِ ثبت‌شده توسط همکاران (بدون آن فقط سفارش‌های باز خودش)'),
  ('order.history',       'سفارش', 'دیدن تاریخچهٔ سفارش‌های بسته‌شده/لغوشدهٔ خودش (روزهای قبل هم)'),
  ('order.customer.view', 'سفارش', 'دیدن شمارهٔ موبایل مشتری روی سفارش');

ALTER TABLE ordering.orders
  ADD COLUMN customer_name  text NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 60),
  ADD COLUMN customer_phone text NOT NULL DEFAULT '' CHECK (customer_phone = '' OR customer_phone ~ '^09[0-9]{9}$');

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
      WHEN 'cashier' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','order.history','order.customer.view','order.create','order.edit','order.send','order.discount','order.close','order.cancel','ai.use','report.view.own']
      WHEN 'waiter' THEN ARRAY['menu.view','order.view','order.view.others','order.customer.view','order.create','order.edit','order.send','order.cancel','ai.use']
      WHEN 'kitchen' THEN ARRAY['menu.view','menu.availability','order.view','order.view.others','kitchen.view','kitchen.work','stock.view','stock.waste']
      WHEN 'storekeeper' THEN ARRAY['menu.view','stock.view','stock.receive','stock.waste','stock.adjust','stock.history','ingredient.manage']
    END;
    INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
    SELECT p_tenant, (SELECT id FROM identity.roles WHERE tenant_id = p_tenant AND key = r.key), unnest(perms)
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

-- Existing tenants: add the waiter role and give cashier/kitchen/owner the new permissions (targeted, so an owner's
-- earlier customisation of other permissions is never overwritten).
INSERT INTO identity.roles (tenant_id, key, name, description, is_system, requires_branch)
SELECT id, 'waiter', 'گارسون', 'گرفتن سفارش از میز و ارسال به آشپزخانه (سفارش‌های باز را می‌بیند؛ بدون تاریخچه)', true, true FROM identity.tenants
ON CONFLICT (tenant_id, key) DO NOTHING;
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, p FROM identity.roles r CROSS JOIN LATERAL unnest(
  CASE r.key WHEN 'waiter'  THEN ARRAY['menu.view','order.view','order.view.others','order.customer.view','order.create','order.edit','order.send','order.cancel','ai.use']
             WHEN 'cashier' THEN ARRAY['order.view.others','order.history','order.customer.view']
             WHEN 'kitchen' THEN ARRAY['order.view.others']
             ELSE ARRAY[]::text[] END) AS p
WHERE r.is_system ON CONFLICT DO NOTHING;
INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
SELECT r.tenant_id, r.id, p.code FROM identity.roles r CROSS JOIN identity.permissions p WHERE r.key = 'owner' AND r.is_system ON CONFLICT DO NOTHING;
