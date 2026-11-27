import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Pool } from 'pg';
import type { INestApplication } from '@nestjs/common';
import { appPool, createApp, login, seedTenant } from './helpers';
import { FsMediaStore, mediaKey } from '../src/platform/storage/media-store';
import { offloadMedia } from '../src/cli/media-offload';
import { collectMedia } from '../src/cli/media-gc';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const DIR = process.env.MEDIA_DIR!, OWNER = process.env.MIGRATE_DATABASE_URL!;

describe('photos are files, not database rows', () => {
  let app: INestApplication, pool: Pool, owner: any, A: Awaited<ReturnType<typeof seedTenant>>, db: Pool;
  beforeAll(async () => {
    app = await createApp(); pool = appPool(); db = new Pool({ connectionString: OWNER });
    A = await seedTenant(pool); owner = await login(app, A.prefix + 'owner');
  });
  afterAll(async () => { await app.close(); await pool.end(); await db.end(); });
  const pub = () => request(app.getHttpServer());
  const row = async (id: string) => (await db.query('SELECT storage_key, bytes, size_bytes FROM catalog.media WHERE id = $1', [id])).rows[0];

  it('an upload writes one file under <tenant>/<id>; the row keeps metadata and the key, never the bytes', async () => {
    const id = (await owner.post('/api/media').send({ kind: 'item', data: PNG }).expect(201)).body.id;
    const r = await row(id);
    expect(r.storage_key).toBe(mediaKey(A.tenantId, id));
    expect(r.bytes).toBeNull();
    expect((await fs.readFile(join(DIR, r.storage_key))).equals(Buffer.from(PNG, 'base64'))).toBe(true);
  });

  it('the public endpoint serves the file once the photo is on the live menu, and 404s if the file is missing', async () => {
    const logo = (await owner.post('/api/media').send({ kind: 'logo', data: PNG }).expect(201)).body.id;
    await owner.put('/api/branding').send({ logoId: logo }).expect(200);
    const res = await pub().get(`/api/public/media/${logo}`).expect(200);
    expect(res.headers['content-type']).toMatch(/image\/png/);
    expect(res.body.equals(Buffer.from(PNG, 'base64'))).toBe(true);
    await fs.unlink(join(DIR, mediaKey(A.tenantId, logo)));
    await pub().get(`/api/public/media/${logo}`).expect(404);
  });

  it('a legacy row that still holds bytes keeps being served, and media-offload moves it to a file idempotently', async () => {
    const id = randomUUID(), bytes = Buffer.from(PNG, 'base64');
    await db.query("INSERT INTO catalog.media (id, tenant_id, kind, content_type, size_bytes, bytes) VALUES ($1,$2,'logo','image/png',$3,$4)", [id, A.tenantId, bytes.length, bytes]);
    await db.query('UPDATE catalog.menu_branding SET logo_id = $2 WHERE tenant_id = $1', [A.tenantId, id]);
    await pub().get(`/api/public/media/${id}`).expect(200);                       // served from the column while it is still there
    expect(await offloadMedia(OWNER, DIR)).toBeGreaterThanOrEqual(1);
    const r = await row(id);
    expect(r.bytes).toBeNull(); expect(r.storage_key).toBe(mediaKey(A.tenantId, id));
    await pub().get(`/api/public/media/${id}`).expect(200);                       // now from the file
    expect(await offloadMedia(OWNER, DIR)).toBe(0);                               // nothing left: safe to run on every deploy
  });

  it('garbage collection removes only unreferenced files that are old enough', async () => {
    const store = new FsMediaStore(DIR);
    const kept = (await owner.post('/api/media').send({ kind: 'item', data: PNG }).expect(201)).body.id;   // referenced by a row
    const orphan = mediaKey(A.tenantId, randomUUID());
    await store.put(orphan, Buffer.from('x'));
    expect(await collectMedia(OWNER, DIR, { graceMs: 3_600_000 })).not.toContain(orphan);     // too young: could be an upload in flight
    expect(await collectMedia(OWNER, DIR, { graceMs: 0, dryRun: true })).toContain(orphan);   // dry run reports, deletes nothing
    expect(await store.get(orphan)).not.toBeNull();
    expect(await collectMedia(OWNER, DIR, { graceMs: 0 })).toContain(orphan);
    expect(await store.get(orphan)).toBeNull();
    expect(await store.get(mediaKey(A.tenantId, kept))).not.toBeNull();                       // a referenced file is never touched
  });

  it('the store refuses any key that is not <uuid>/<uuid>, so a key can never leave the media directory', async () => {
    const s = new FsMediaStore(DIR);
    for (const k of ['../etc/passwd', `${A.tenantId}/../../x`, '/etc/passwd', `${A.tenantId}/${randomUUID()}.tmp`, '']) {
      await expect(s.put(k, Buffer.from('x'))).rejects.toThrow('invalid media key');
      await expect(s.get(k)).rejects.toThrow('invalid media key');
    }
  });
});
