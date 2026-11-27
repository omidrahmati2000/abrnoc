-- Bounded context: ordering. An order is the "table tab". Per-line state lives on order_items so kitchen, waiter and
-- cashier edit DIFFERENT rows and rarely conflict; the order row carries only cashier-level state + an optimistic version.
CREATE TABLE ordering.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  number int NOT NULL,
  table_label text NOT NULL DEFAULT '',
  service text NOT NULL DEFAULT 'dine_in' CHECK (service IN ('dine_in','takeaway')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
  discount_percent int NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  version int NOT NULL DEFAULT 1,
  client_key text,                               -- idempotency key for creation retries
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (branch_id, number),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES identity.branches(tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES identity.users(tenant_id, id)
);
CREATE UNIQUE INDEX orders_client_key ON ordering.orders (tenant_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX orders_branch_status ON ordering.orders (tenant_id, branch_id, status, created_at DESC);

CREATE TABLE ordering.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,                    -- soft reference to catalog.menu_items
  name_snapshot text NOT NULL,                   -- the historical bill must not change when the menu does
  price_snapshot int NOT NULL CHECK (price_snapshot >= 0),
  qty int NOT NULL CHECK (qty BETWEEN 1 AND 99),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','sent','preparing','ready','cancelled')),
  version int NOT NULL DEFAULT 1,
  client_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  ready_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES ordering.orders(tenant_id, id)
);
CREATE UNIQUE INDEX order_items_client_key ON ordering.order_items (tenant_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX order_items_order ON ordering.order_items (tenant_id, order_id);
CREATE INDEX order_items_live ON ordering.order_items (tenant_id, status, sent_at) WHERE status IN ('sent','preparing','ready');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ordering.orders','ordering.order_items'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id = platform.app_tenant()) WITH CHECK (tenant_id = platform.app_tenant())', t);
  END LOOP;
END $$;
CREATE TRIGGER touch BEFORE UPDATE ON ordering.orders FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();
CREATE TRIGGER touch BEFORE UPDATE ON ordering.order_items FOR EACH ROW EXECUTE FUNCTION platform.touch_updated_at();

GRANT SELECT, INSERT, UPDATE ON ordering.orders, ordering.order_items TO app_user;   -- no DELETE: orders are history
