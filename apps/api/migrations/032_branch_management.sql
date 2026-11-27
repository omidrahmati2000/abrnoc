-- The owner adds and renames branches herself (until now only the platform operator created the first one). Names are unique inside a restaurant.
INSERT INTO identity.permissions (code, module, description) VALUES ('branch.manage', 'مدیریت', 'افزودن شعبهٔ تازه و تغییر نام شعبه‌ها و دیدن لینک QR هر شعبه')
  ON CONFLICT (code) DO NOTHING;
CREATE UNIQUE INDEX branches_tenant_name ON identity.branches (tenant_id, lower(name));
