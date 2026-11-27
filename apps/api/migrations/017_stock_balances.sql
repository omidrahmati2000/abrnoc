-- Stock balances without scanning the ledger.
-- Found by the k6 load test (docs/CAPACITY.md): every "send to kitchen" summed the append-only ledger to check for negative stock,
-- so the cost of one order grew with the age of the tenant (a tenant with 9k ledger rows already paid ~600 ms per send; a year of
-- trading is ~1M rows). The ledger stays the source of truth; this table is its running total, maintained by a trigger in the SAME
-- transaction as each movement, so it cannot drift and cannot be written by the application.

-- Block concurrent writers from here until the trigger exists (the lock is held to the end of this migration transaction), so no
-- movement committed by a still-running old API can slip between the backfill and the trigger.
LOCK TABLE inventory.stock_movements IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE inventory.stock_balances (
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  balance numeric(14,3) NOT NULL DEFAULT 0,
  last_at timestamptz,
  PRIMARY KEY (branch_id, ingredient_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, ingredient_id) REFERENCES inventory.ingredients(tenant_id, id)
);
CREATE INDEX stock_balances_tenant ON inventory.stock_balances (tenant_id, branch_id);
ALTER TABLE inventory.stock_balances ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory.stock_balances USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant());
GRANT SELECT ON inventory.stock_balances TO app_user;                           -- read-only for the app role: only the trigger writes

CREATE FUNCTION inventory.apply_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = inventory, public AS $$
BEGIN
  INSERT INTO inventory.stock_balances (tenant_id, branch_id, ingredient_id, balance, last_at)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.ingredient_id, NEW.qty_delta, NEW.created_at)
  ON CONFLICT (branch_id, ingredient_id) DO UPDATE
    SET balance = inventory.stock_balances.balance + EXCLUDED.balance,
        last_at = greatest(inventory.stock_balances.last_at, EXCLUDED.last_at);
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION inventory.apply_movement() FROM PUBLIC;

-- backfill from the existing ledger, then keep it current
INSERT INTO inventory.stock_balances (tenant_id, branch_id, ingredient_id, balance, last_at)
SELECT tenant_id, branch_id, ingredient_id, sum(qty_delta), max(created_at) FROM inventory.stock_movements GROUP BY 1, 2, 3;

CREATE TRIGGER apply_movement AFTER INSERT ON inventory.stock_movements FOR EACH ROW EXECUTE FUNCTION inventory.apply_movement();
