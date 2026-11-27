-- Browser push notifications (Web Push, RFC 8030/8291 with VAPID): an alert reaches a person's phone or computer even when the app is closed.
-- A device subscribes once (the browser hands us an endpoint at its push service and two keys); every inbox notification then also becomes
-- one queued push per device of that person. The queue is worked across restaurants, so the sender uses SECURITY DEFINER functions like the webhook queue.

CREATE TABLE notify.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) <= 800),   -- one browser = one endpoint: it belongs to whoever subscribed last
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz,
  FOREIGN KEY (tenant_id, user_id) REFERENCES identity.users(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX push_subscriptions_user ON notify.push_subscriptions (tenant_id, user_id);

CREATE TABLE notify.push_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  subscription_id uuid NOT NULL REFERENCES notify.push_subscriptions(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  severity text NOT NULL CHECK (severity IN ('info','warn','critical')),
  rule_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX push_deliveries_due ON notify.push_deliveries (next_at) WHERE status = 'pending';

-- the server's own VAPID key pair when none is configured through the environment (production should set VAPID_* and keep them stable)
CREATE TABLE notify.push_keys (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  public_key text NOT NULL,
  private_key text NOT NULL
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['notify.push_subscriptions','notify.push_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
GRANT SELECT, DELETE ON notify.push_subscriptions TO app_user;               -- subscribing goes through push_subscribe() below
GRANT SELECT, INSERT ON notify.push_deliveries TO app_user;                  -- the sender uses the SECURITY DEFINER functions

-- a device may have been used by another person (or restaurant) before: the endpoint moves to whoever subscribes now
CREATE FUNCTION notify.push_subscribe(p_tenant uuid, p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_ua text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, identity, public AS $$
DECLARE v uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM identity.users WHERE id = p_user AND tenant_id = p_tenant AND active) THEN RAISE EXCEPTION 'unknown user'; END IF;
  DELETE FROM notify.push_subscriptions WHERE endpoint = p_endpoint AND (tenant_id <> p_tenant OR user_id <> p_user);
  INSERT INTO notify.push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, user_agent) VALUES (p_tenant, p_user, p_endpoint, p_p256dh, p_auth, left(p_ua, 200))
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent RETURNING id INTO v;
  RETURN v;
END $$;

CREATE FUNCTION notify.push_claim(p_limit int) RETURNS TABLE (id uuid, endpoint text, p256dh text, auth text, title text, body text, severity text, rule_key text, attempts int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, public AS $$
BEGIN
  DELETE FROM notify.push_deliveries d WHERE d.status <> 'pending' AND d.created_at < now() - interval '3 days';
  RETURN QUERY
  WITH due AS (SELECT d.id FROM notify.push_deliveries d WHERE d.status = 'pending' AND d.next_at <= now() ORDER BY d.next_at LIMIT p_limit FOR UPDATE SKIP LOCKED),
       upd AS (UPDATE notify.push_deliveries d SET attempts = d.attempts + 1, next_at = now() + interval '5 minutes' FROM due WHERE d.id = due.id RETURNING d.*)
  SELECT upd.id, s.endpoint, s.p256dh, s.auth, upd.title, upd.body, upd.severity, upd.rule_key, upd.attempts
  FROM upd JOIN notify.push_subscriptions s ON s.id = upd.subscription_id;
END $$;

-- p_gone: the push service says the subscription no longer exists (410/404): forget the device
CREATE FUNCTION notify.push_finish(p_id uuid, p_ok boolean, p_gone boolean, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, public AS $$
DECLARE v_sub uuid;
BEGIN
  SELECT subscription_id INTO v_sub FROM notify.push_deliveries WHERE id = p_id;
  IF p_gone THEN DELETE FROM notify.push_subscriptions WHERE id = v_sub; RETURN; END IF;
  UPDATE notify.push_deliveries SET status = CASE WHEN p_ok THEN 'sent' WHEN attempts >= 4 THEN 'failed' ELSE 'pending' END,
         sent_at = CASE WHEN p_ok THEN now() END, last_error = left(p_error, 300), next_at = now() + (attempts * attempts) * interval '1 minute' WHERE id = p_id;
  IF p_ok THEN UPDATE notify.push_subscriptions SET last_ok_at = now() WHERE id = v_sub; END IF;
END $$;

CREATE FUNCTION notify.push_keys_get(p_public text, p_private text) RETURNS TABLE (public_key text, private_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, public AS $$
BEGIN
  INSERT INTO notify.push_keys (public_key, private_key) VALUES (p_public, p_private) ON CONFLICT DO NOTHING;
  RETURN QUERY SELECT k.public_key, k.private_key FROM notify.push_keys k;
END $$;

REVOKE EXECUTE ON FUNCTION notify.push_subscribe, notify.push_claim, notify.push_finish, notify.push_keys_get FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify.push_subscribe, notify.push_claim, notify.push_finish, notify.push_keys_get TO app_user;
