-- Branches created in one transaction used to share the same created_at (now() is the transaction start), so "the first branch"
-- was random between environments. clock_timestamp() gives every row its own time; existing ties are broken by name once.
ALTER TABLE identity.branches ALTER COLUMN created_at SET DEFAULT clock_timestamp();
WITH ranked AS (
  SELECT id, created_at, row_number() OVER (PARTITION BY tenant_id, created_at ORDER BY name, id) - 1 AS n FROM identity.branches
)
UPDATE identity.branches b SET created_at = b.created_at + (r.n * interval '1 millisecond') FROM ranked r WHERE r.id = b.id AND r.n > 0;
