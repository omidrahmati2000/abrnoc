-- A dish has one more step after "ready": it was handed to the guest ("served"). Served lines leave the kitchen board and a bill can be closed once
-- every line is ready or served.
ALTER TABLE ordering.order_items DROP CONSTRAINT IF EXISTS order_items_status_check;
ALTER TABLE ordering.order_items ADD CONSTRAINT order_items_status_check CHECK (status IN ('new','sent','preparing','ready','served','cancelled'));
ALTER TABLE ordering.order_items ADD COLUMN served_at timestamptz;
