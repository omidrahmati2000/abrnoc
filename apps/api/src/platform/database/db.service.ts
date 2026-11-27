import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { loadConfig } from '../config/config';

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: Pool;
  constructor() {
    const cfg = loadConfig();
    this.pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 15, idleTimeoutMillis: 30000, statement_timeout: 10000 });
  }

  /** Open a transaction pinned to one tenant. RLS reads app.tenant_id; '' means "no tenant" => no rows. */
  async begin(tenantId: string | null): Promise<PoolClient> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId ?? '']);
      return c;
    } catch (e) {
      c.release();
      throw e;
    }
  }

  async withTenant<T>(tenantId: string | null, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.begin(tenantId);
    try {
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  onModuleDestroy() {
    return this.pool.end();
  }
}
