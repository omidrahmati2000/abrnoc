-- deleting a category must reach the other open screens at once, like adding or renaming one
DROP TRIGGER IF EXISTS rt_categories ON catalog.categories;
CREATE TRIGGER rt_categories AFTER INSERT OR UPDATE OR DELETE ON catalog.categories FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();
