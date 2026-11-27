-- Dynamic item attributes and preparation time.
--
-- 1. Attributes. Every restaurant describes its food differently (calories, spice level, halal, vegan, "chef's pick", "served warm", ...).
--    Instead of a column per idea, a restaurant DEFINES its attributes (catalog.attribute_defs: key, label, type, unit, options, whether the
--    customer sees it) and each item stores its values in menu_items.attributes (jsonb, keyed by the attribute key). The API validates every value
--    against its definition (type, allowed options), so the JSON stays clean and can be filtered, reported on and fed to models later.
--    Types: text | number | boolean | select | multiselect (tags are simply a multiselect the restaurant owns).
--    The built-in customer fields (long description, ingredients, allergens, calories, portion, standard tags) stay in menu_items.details.
-- 2. Preparation time. menu_items.prep_minutes is the restaurant's own estimate (v1: a fixed number). Each sent line snapshots the estimate it was given
--    (prep_estimate_min + its source) and how busy the kitchen was (queue_depth_at_send). Together with sent_at / ready_at (the ACTUAL time) that is exactly
--    the training data for a later model that estimates by load and history; swapping the estimator changes only where the number comes from.
CREATE TABLE catalog.attribute_defs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,29}$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  type text NOT NULL CHECK (type IN ('text','number','boolean','select','multiselect')),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 12),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,             -- select / multiselect: [{"value": "spicy", "label": "تند"}]
  customer_visible boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,                   -- a definition is never deleted (item values would lose their meaning), only switched off
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key)
);
CREATE TRIGGER touch BEFORE UPDATE ON catalog.attribute_defs FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
ALTER TABLE catalog.attribute_defs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON catalog.attribute_defs USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT, UPDATE ON catalog.attribute_defs TO app_user;

ALTER TABLE catalog.menu_items
  ADD COLUMN attributes jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attributes) = 'object'),
  ADD COLUMN prep_minutes int CHECK (prep_minutes BETWEEN 0 AND 240);
UPDATE catalog.menu_items SET prep_minutes = (details->>'prepMin')::int, details = details - 'prepMin' WHERE details ? 'prepMin' AND (details->>'prepMin') ~ '^[0-9]+$';
UPDATE catalog.menu_items SET details = details - 'prepMin' WHERE details ? 'prepMin';

ALTER TABLE ordering.order_items
  ADD COLUMN prep_minutes int,                             -- the item's estimate when the line was added
  ADD COLUMN prep_estimate_min int,                        -- the estimate given at SEND time (what the kitchen and cashier saw)
  ADD COLUMN prep_estimate_source text CHECK (prep_estimate_source IN ('rule','manual','model')),
  ADD COLUMN queue_depth_at_send int;                      -- lines already cooking in the branch when this one was sent (the "how busy" feature)

-- the customer menu shows only the attributes a restaurant chose to show; read through a function (public, no tenant) like the menu itself
CREATE FUNCTION catalog.public_attributes(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ WITH br AS (SELECT b.tenant_id FROM identity.branches b JOIN identity.tenants t ON t.id = b.tenant_id AND t.status = 'active' WHERE b.qr_token = p_token),
        defs AS (SELECT d.key, d.label, d.type, d.unit, d.options FROM catalog.attribute_defs d JOIN br ON br.tenant_id = d.tenant_id WHERE d.active AND d.customer_visible ORDER BY d.sort, d.label)
   SELECT jsonb_build_object(
     'defs', coalesce((SELECT jsonb_agg(to_jsonb(defs)) FROM defs), '[]'::jsonb),
     'items', coalesce((SELECT jsonb_object_agg(m.id::text, jsonb_build_object(
                  'attrs', coalesce((SELECT jsonb_object_agg(a.key, a.value) FROM jsonb_each(m.attributes) a(key, value) WHERE a.key IN (SELECT key FROM defs)), '{}'::jsonb),
                  'prep', m.prep_minutes))
                FROM catalog.menu_items m JOIN br ON br.tenant_id = m.tenant_id WHERE m.active), '{}'::jsonb)) $$;
REVOKE EXECUTE ON FUNCTION catalog.public_attributes FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog.public_attributes TO app_user;
