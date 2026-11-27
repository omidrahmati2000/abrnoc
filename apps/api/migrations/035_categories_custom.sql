-- Every restaurant starts with a ready-made set of menu categories and is free to rename, reorder, add and remove them.
GRANT DELETE ON catalog.categories TO app_user;
CREATE UNIQUE INDEX categories_tenant_name ON catalog.categories (tenant_id, lower(name));

CREATE FUNCTION catalog.seed_default_categories() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = catalog, public AS $$
BEGIN
  INSERT INTO catalog.categories (tenant_id, name, sort) VALUES
    (NEW.id, 'پیش‌غذا', 1), (NEW.id, 'غذای اصلی', 2), (NEW.id, 'نوشیدنی گرم', 3), (NEW.id, 'نوشیدنی سرد', 4), (NEW.id, 'دسر', 5);
  RETURN NEW;
END $$;
CREATE TRIGGER seed_default_categories AFTER INSERT ON identity.tenants FOR EACH ROW EXECUTE FUNCTION catalog.seed_default_categories();
