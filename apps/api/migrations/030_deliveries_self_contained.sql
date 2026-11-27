-- An outgoing message must not depend on someone being in the inbox: a rule that sends ONLY to a webhook (or whose recipients are nobody
-- right now) must still be delivered. The delivery now carries its own message; the link to an inbox row becomes optional.
ALTER TABLE notify.deliveries
  ADD COLUMN title text, ADD COLUMN body text NOT NULL DEFAULT '', ADD COLUMN severity text, ADD COLUMN rule_key text, ADD COLUMN branch_id uuid, ADD COLUMN event_at timestamptz,
  ALTER COLUMN notification_id DROP NOT NULL;
UPDATE notify.deliveries d SET title = n.title, body = n.body, severity = n.severity, rule_key = n.rule_key, branch_id = n.branch_id, event_at = n.created_at
  FROM notify.notifications n WHERE n.id = d.notification_id AND n.tenant_id = d.tenant_id;
UPDATE notify.deliveries SET title = coalesce(title, '—'), severity = coalesce(severity, 'info'), rule_key = coalesce(rule_key, 'notify.test'), event_at = coalesce(event_at, created_at);
ALTER TABLE notify.deliveries ALTER COLUMN title SET NOT NULL, ALTER COLUMN severity SET NOT NULL, ALTER COLUMN rule_key SET NOT NULL, ALTER COLUMN event_at SET NOT NULL,
  ADD CONSTRAINT deliveries_severity CHECK (severity IN ('info','warn','critical'));

DROP FUNCTION notify.claim_deliveries(int);
CREATE FUNCTION notify.claim_deliveries(p_limit int) RETURNS TABLE (id uuid, tenant_id uuid, url text, attempts int, title text, body text, severity text, rule_key text, branch_name text, restaurant text, at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = notify, identity, public AS $$
BEGIN
  RETURN QUERY
  WITH due AS (SELECT d.id FROM notify.deliveries d JOIN notify.channels c ON c.id = d.channel_id AND c.tenant_id = d.tenant_id
               WHERE d.status = 'pending' AND d.next_at <= now() AND c.enabled ORDER BY d.next_at LIMIT p_limit FOR UPDATE OF d SKIP LOCKED),
       upd AS (UPDATE notify.deliveries d SET attempts = d.attempts + 1, next_at = now() + interval '5 minutes' FROM due WHERE d.id = due.id RETURNING d.*)
  SELECT upd.id, upd.tenant_id, c.url, upd.attempts, upd.title, upd.body, upd.severity, upd.rule_key, b.name, t.name, upd.event_at
  FROM upd JOIN notify.channels c ON c.id = upd.channel_id AND c.tenant_id = upd.tenant_id
           JOIN identity.tenants t ON t.id = upd.tenant_id
           LEFT JOIN identity.branches b ON b.id = upd.branch_id;
END $$;
REVOKE EXECUTE ON FUNCTION notify.claim_deliveries FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify.claim_deliveries TO app_user;
