-- Payments: closing a bill records HOW it was paid. A bill can be paid by several methods (split); each is one row.
-- Append-only for the app role (no UPDATE / DELETE): a closed bill is never edited, and a mistake is a new, visible record, not a rewrite.
-- `amount` is what was applied to the bill (the rows of one order add up to its total); `tip` is extra money, kept apart so it never mixes with sales.
CREATE TABLE ordering.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  order_id uuid NOT NULL,
  method text NOT NULL CHECK (method IN ('cash','card','other','legacy')),   -- 'legacy': closed before payments existed; the API never accepts it
  amount int NOT NULL CHECK (amount > 0 AND amount <= 1000000000),
  tip int NOT NULL DEFAULT 0 CHECK (tip BETWEEN 0 AND 1000000000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES ordering.orders(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users(tenant_id, id)
);
CREATE INDEX payments_order ON ordering.payments (tenant_id, order_id);
CREATE INDEX payments_branch_day ON ordering.payments (tenant_id, branch_id, created_at);
ALTER TABLE ordering.payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ordering.payments USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT, INSERT ON ordering.payments TO app_user;

-- Bills closed before this migration have no payment details. Each gets ONE row marked 'legacy' for the exact net total, so day reports add up
-- (paid = sold) without pretending to know whether it was cash or card.
INSERT INTO ordering.payments (tenant_id, branch_id, order_id, method, amount, created_by, created_at)
SELECT o.tenant_id, o.branch_id, o.id, 'legacy', s.sub - floor(s.sub * o.discount_percent / 100.0)::int, coalesce(o.closed_by, o.created_by), coalesce(o.closed_at, o.updated_at)
FROM ordering.orders o
JOIN (SELECT order_id, sum(price_snapshot * qty)::int AS sub FROM ordering.order_items WHERE status <> 'cancelled' GROUP BY order_id) s ON s.order_id = o.id
WHERE o.status = 'closed' AND s.sub - floor(s.sub * o.discount_percent / 100.0)::int > 0;
