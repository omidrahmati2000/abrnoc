-- End-of-day count: what the person counted in the drawer and what the card terminal's own total says, kept next to what the system recorded.
-- Append-only (a correction is a new count, the latest one wins in the report): the day-close difference is then a record, not a calculation
-- on a screen that disappears. `scope`: a cashier counts THEIR drawer ('mine', compared with the bills they closed); a manager counts the whole
-- branch ('branch', compared with all of them).
CREATE TABLE ordering.cash_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  day date NOT NULL,                                   -- Tehran calendar day being counted
  counted_by uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('mine','branch')),
  cash int CHECK (cash BETWEEN 0 AND 1000000000),
  card int CHECK (card BETWEEN 0 AND 1000000000),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cash IS NOT NULL OR card IS NOT NULL),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, counted_by) REFERENCES identity.users(tenant_id, id)
);
CREATE INDEX cash_counts_day ON ordering.cash_counts (tenant_id, branch_id, day, created_at DESC);
ALTER TABLE ordering.cash_counts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ordering.cash_counts USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT ON ordering.cash_counts TO app_user;
