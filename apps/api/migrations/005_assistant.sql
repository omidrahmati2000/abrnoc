-- Bounded context: assistant (AI helpers). Only usage metering lives in the database.
CREATE TABLE assistant.ai_usage (
  tenant_id uuid NOT NULL REFERENCES identity.tenants(id),
  day date NOT NULL,
  calls int NOT NULL DEFAULT 0,
  fallbacks int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day)
);
ALTER TABLE assistant.ai_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON assistant.ai_usage USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT, UPDATE ON assistant.ai_usage TO app_user;
