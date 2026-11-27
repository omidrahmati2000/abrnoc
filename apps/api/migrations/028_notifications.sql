-- Notifications: the people who need to know are told, without anyone staring at a screen. Stock shortages matter most (buying is manual in
-- this phase), then anything that smells like loss: counts that disagree with the system, waste, cancelled-after-cooking, big discounts, cash
-- that does not add up.
--   alert_rules            what to watch, per restaurant (and optionally per branch), with a threshold and a reminder interval
--   alert_rule_recipients  who is told: a ROLE (everyone holding it at that branch) or one named PERSON
--   alert_state            "this shortage is open": one alert per shortage, a reminder every N hours while it lasts, closed when stock is back
--   notifications          each person's inbox (read / unread); pushed to their open screens over the WebSocket
--   channels / deliveries  optional outgoing webhook (chat bot, Slack-style) with a retry queue, for people who are not looking at the app
CREATE SCHEMA notify;
GRANT USAGE ON SCHEMA identity, platform, catalog, inventory, ordering, notify TO app_user;
ALTER ROLE app_user SET search_path = identity, catalog, inventory, ordering, platform, notify, public;
INSERT INTO identity.permissions (code, module, description) VALUES ('notify.manage', 'مدیریت', 'تنظیم قواعد و مقصدهای اعلان (چه کسی از چه چیزی خبردار شود)');

CREATE TABLE notify.alert_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  key text NOT NULL CHECK (key ~ '^[a-z]+(\.[a-z_]+)+$'),
  branch_id uuid,                                       -- NULL = every branch; a branch-specific row overrides it for that branch
  enabled boolean NOT NULL DEFAULT true,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,            -- thresholds; validated against the rule type in the API
  repeat_hours int NOT NULL DEFAULT 24 CHECK (repeat_hours BETWEEN 0 AND 720),   -- remind again while a shortage stays open (0 = never)
  channels text[] NOT NULL DEFAULT ARRAY['inbox'] CHECK (channels <@ ARRAY['inbox','webhook']),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id)
);
CREATE UNIQUE INDEX alert_rules_key ON notify.alert_rules (tenant_id, key, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE TRIGGER touch BEFORE UPDATE ON notify.alert_rules FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

CREATE TABLE notify.alert_rule_recipients (
  tenant_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  role_id uuid,
  user_id uuid,
  CHECK ((role_id IS NOT NULL) <> (user_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, rule_id) REFERENCES notify.alert_rules(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES identity.roles(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users(tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX alert_rule_recipients_unique ON notify.alert_rule_recipients (rule_id, coalesce(role_id, user_id));

CREATE TABLE notify.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid,
  rule_key text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info','warn','critical')),
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  ref jsonb NOT NULL DEFAULT '{}'::jsonb,               -- what it is about (ingredient, order ...) so the screen can link to it
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id)
);
CREATE INDEX notifications_inbox ON notify.notifications (tenant_id, user_id, created_at DESC, id DESC);
CREATE INDEX notifications_unread ON notify.notifications (tenant_id, user_id) WHERE read_at IS NULL;

CREATE TABLE notify.alert_state (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  rule_key text NOT NULL,
  subject text NOT NULL,                                -- e.g. the ingredient id
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_notified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, branch_id, rule_key, subject),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id)
);

CREATE TABLE notify.channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  kind text NOT NULL CHECK (kind IN ('webhook')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  url text NOT NULL CHECK (char_length(url) <= 500),
  enabled boolean NOT NULL DEFAULT true,
  min_severity text NOT NULL DEFAULT 'warn' CHECK (min_severity IN ('info','warn','critical')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE notify.deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  notification_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  FOREIGN KEY (tenant_id, channel_id) REFERENCES notify.channels(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, notification_id) REFERENCES notify.notifications(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX deliveries_due ON notify.deliveries (next_at) WHERE status = 'pending';

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['notify.alert_rules','notify.alert_rule_recipients','notify.notifications','notify.alert_state','notify.channels','notify.deliveries'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON notify.alert_rules, notify.alert_state, notify.channels TO app_user;
GRANT SELECT, INSERT, DELETE ON notify.alert_rule_recipients TO app_user;
GRANT SELECT, INSERT, UPDATE ON notify.notifications TO app_user;            -- UPDATE only to mark as read
GRANT SELECT, INSERT ON notify.deliveries TO app_user;                       -- the sender worker uses the SECURITY DEFINER functions below

-- the outgoing queue is worked across restaurants, so the worker uses these two functions instead of a tenant-scoped connection
CREATE FUNCTION notify.claim_deliveries(p_limit int) RETURNS TABLE (id uuid, tenant_id uuid, url text, attempts int, title text, body text, severity text, rule_key text, branch_name text, restaurant text, at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, identity, public AS $$
BEGIN
  RETURN QUERY
  WITH due AS (SELECT d.id FROM notify.deliveries d JOIN notify.channels c ON c.id = d.channel_id AND c.tenant_id = d.tenant_id
               WHERE d.status = 'pending' AND d.next_at <= now() AND c.enabled ORDER BY d.next_at LIMIT p_limit FOR UPDATE OF d SKIP LOCKED),
       upd AS (UPDATE notify.deliveries d SET attempts = d.attempts + 1, next_at = now() + interval '5 minutes' FROM due WHERE d.id = due.id RETURNING d.*)
  SELECT upd.id, upd.tenant_id, c.url, upd.attempts, n.title, n.body, n.severity, n.rule_key, b.name, t.name, n.created_at
  FROM upd JOIN notify.channels c ON c.id = upd.channel_id AND c.tenant_id = upd.tenant_id
           JOIN notify.notifications n ON n.id = upd.notification_id AND n.tenant_id = upd.tenant_id
           JOIN identity.tenants t ON t.id = upd.tenant_id
           LEFT JOIN identity.branches b ON b.id = n.branch_id;
END $$;
CREATE FUNCTION notify.finish_delivery(p_id uuid, p_ok boolean, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = notify, public AS
$$ UPDATE notify.deliveries SET status = CASE WHEN p_ok THEN 'sent' WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
          sent_at = CASE WHEN p_ok THEN now() END, last_error = left(p_error, 300),
          next_at = now() + (attempts * attempts) * interval '1 minute'
   WHERE id = p_id $$;
REVOKE EXECUTE ON FUNCTION notify.claim_deliveries, notify.finish_delivery FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify.claim_deliveries, notify.finish_delivery TO app_user;

-- each person's inbox is pushed to their open screens
CREATE OR REPLACE FUNCTION platform.rt_notify() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b uuid;
BEGIN
  IF current_setting('narenj.quiet', true) = 'on' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'orders' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'order', 'id', NEW.id)::text);
  ELSIF TG_TABLE_NAME = 'order_items' THEN
    SELECT o.branch_id INTO b FROM ordering.orders o WHERE o.id = NEW.order_id;
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', b, 'k', 'order', 'id', NEW.order_id)::text);
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', b, 'k', 'kitchen')::text);
  ELSIF TG_TABLE_NAME = 'stock_movements' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'stock')::text);
  ELSIF TG_TABLE_NAME = 'notifications' THEN   -- a person's inbox: delivered to that person only ('u')
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'notify', 'u', NEW.user_id)::text);
  ELSIF TG_TABLE_NAME = 'branch_items' THEN
    PERFORM pg_notify('narenj_rt', json_build_object('t', NEW.tenant_id, 'b', NEW.branch_id, 'k', 'menu')::text);
  ELSE  -- categories, menu_items, item_variants, item_addons: the menu changed for the whole restaurant
    PERFORM pg_notify('narenj_rt', json_build_object('t', CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END, 'b', NULL, 'k', 'menu')::text);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER rt_notifications AFTER INSERT ON notify.notifications FOR EACH ROW EXECUTE FUNCTION platform.rt_notify();

-- Default rules (so a new restaurant is protected from day one; the owner can change every one of them)
CREATE FUNCTION notify.provision_rules(p_tenant uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; rid uuid;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('stock.low',          '{"parFraction": 1}'::jsonb,          24, ARRAY['storekeeper','branch_manager','owner']),
      ('stock.out',          '{}'::jsonb,                          6,  ARRAY['storekeeper','branch_manager','owner']),
      ('stock.count',        '{"percent": 10}'::jsonb,             0,  ARRAY['branch_manager','owner']),
      ('stock.waste',        '{"percentOfPar": 25}'::jsonb,        0,  ARRAY['branch_manager','owner']),
      ('order.cancel_started','{}'::jsonb,                         0,  ARRAY['branch_manager','owner']),
      ('order.big_discount', '{"percent": 10}'::jsonb,             0,  ARRAY['branch_manager','owner']),
      ('order.force_close',  '{}'::jsonb,                          0,  ARRAY['branch_manager','owner']),
      ('cash.mismatch',      '{"tolerance": 5000}'::jsonb,         0,  ARRAY['branch_manager','owner'])
    ) AS v(key, params, repeat_hours, role_keys)
  LOOP
    INSERT INTO notify.alert_rules (tenant_id, key, params, repeat_hours) VALUES (p_tenant, r.key, r.params, r.repeat_hours)
      ON CONFLICT DO NOTHING RETURNING id INTO rid;
    IF rid IS NOT NULL THEN
      INSERT INTO notify.alert_rule_recipients (tenant_id, rule_id, role_id)
      SELECT p_tenant, rid, ro.id FROM identity.roles ro WHERE ro.tenant_id = p_tenant AND ro.key = ANY (r.role_keys) ON CONFLICT DO NOTHING;
    END IF;
    rid := NULL;
  END LOOP;
END $$;
SELECT notify.provision_rules(id) FROM identity.tenants;

-- new restaurants created by the operator get the defaults too
CREATE OR REPLACE FUNCTION platform.admin_tenant_create(p_admin uuid, p_slug text, p_name text, p_branch text, p_qr text,
                                             p_owner_username text, p_owner_name text, p_owner_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = platform, identity, notify, public AS $$
DECLARE tid uuid; bid uuid; aid uuid; uid uuid;
BEGIN
  INSERT INTO identity.tenants (slug, name) VALUES (p_slug, p_name) RETURNING id INTO tid;
  INSERT INTO identity.tenant_settings (tenant_id) VALUES (tid);
  INSERT INTO identity.branches (tenant_id, name, qr_token) VALUES (tid, p_branch, p_qr) RETURNING id INTO bid;
  PERFORM identity.provision_system_roles(tid);
  PERFORM notify.provision_rules(tid);
  INSERT INTO identity.accounts (username, password_hash, must_change_password) VALUES (lower(p_owner_username), p_owner_hash, true) RETURNING id INTO aid;
  INSERT INTO identity.users (tenant_id, account_id, display_name) VALUES (tid, aid, p_owner_name) RETURNING id INTO uid;
  INSERT INTO identity.user_roles (tenant_id, user_id, role_id, branch_id) SELECT tid, uid, r.id, NULL FROM identity.roles r WHERE r.tenant_id = tid AND r.key = 'owner';
  INSERT INTO platform.admin_audit (admin_id, action, entity, entity_id, detail)
  VALUES (p_admin, 'tenant.create', 'tenant', tid::text, jsonb_build_object('slug', p_slug, 'name', p_name, 'owner', lower(p_owner_username)));
  RETURN tid;
END $$;
