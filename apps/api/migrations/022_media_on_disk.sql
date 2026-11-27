-- Photo bytes leave the database. catalog.media keeps metadata plus a storage key; the bytes live behind the MediaStore port
-- (a directory on a Docker volume today, an S3-compatible bucket later). See docs/ARCHITECTURE.md, "Media storage".
-- `bytes` stays as a nullable legacy column so this migration is safe on a database that already holds photos:
-- `node dist/cli/media-offload.js` moves them to files and empties the column; once it reports 0 left, a later migration drops the column.
ALTER TABLE catalog.media ADD COLUMN storage_key text;
ALTER TABLE catalog.media ALTER COLUMN bytes DROP NOT NULL;
ALTER TABLE catalog.media ADD CONSTRAINT media_has_content CHECK (storage_key IS NOT NULL OR bytes IS NOT NULL);
CREATE UNIQUE INDEX media_storage_key ON catalog.media (storage_key) WHERE storage_key IS NOT NULL;

DROP FUNCTION catalog.public_media(uuid);
CREATE FUNCTION catalog.public_media(p_id uuid) RETURNS TABLE (content_type text, storage_key text, bytes bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = catalog, identity, public AS
$$ SELECT m.content_type, m.storage_key, m.bytes FROM catalog.media m
   JOIN identity.tenants t ON t.id = m.tenant_id AND t.status = 'active'
   WHERE m.id = p_id AND (
     EXISTS (SELECT 1 FROM catalog.menu_items i LEFT JOIN catalog.menu_branding b ON b.tenant_id = i.tenant_id
             WHERE i.image_id = m.id AND i.active AND coalesce(b.show_images, true))
     OR EXISTS (SELECT 1 FROM catalog.menu_branding b WHERE b.logo_id = m.id)) $$;
REVOKE EXECUTE ON FUNCTION catalog.public_media FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog.public_media TO app_user;
