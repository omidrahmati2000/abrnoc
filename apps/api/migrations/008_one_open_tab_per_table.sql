-- Backstop for the application check: at most one OPEN dine-in order per (branch, table label).
-- Blank labels and takeaway orders are exempt. Cancelled/closed orders free the table.

-- Existing data may already contain duplicates. Nothing is deleted: the oldest open tab keeps the label,
-- the others get their order number appended ("۵" -> "۵ (#۱۲۴)") so staff can still find and close them.
UPDATE ordering.orders o SET table_label = o.table_label || ' (#' || o.number || ')'
WHERE o.status = 'open' AND o.service = 'dine_in' AND o.table_label <> ''
  AND EXISTS (SELECT 1 FROM ordering.orders p
              WHERE p.branch_id = o.branch_id AND p.table_label = o.table_label AND p.status = 'open' AND p.service = 'dine_in'
                AND (p.created_at, p.id) < (o.created_at, o.id));

CREATE UNIQUE INDEX orders_one_open_per_table ON ordering.orders (branch_id, table_label)
  WHERE status = 'open' AND service = 'dine_in' AND table_label <> '';
