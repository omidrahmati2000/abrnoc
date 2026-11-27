import type { PoolClient } from 'pg';

/**
 * Work to do at the END of a request's transaction, just before COMMIT, in the same transaction (so it commits or rolls back with the change that
 * caused it). Keyed per connection: asking twice with the same key keeps one callback, so many changes in one request cost one check.
 * A failure here must never fail the business action: each callback runs in a savepoint and its error is only logged.
 */
const pending = new WeakMap<PoolClient, Map<string, () => Promise<void>>>();

export function beforeCommit(c: PoolClient, key: string, fn: () => Promise<void>) {
  let m = pending.get(c); if (!m) { m = new Map(); pending.set(c, m); }
  if (!m.has(key)) m.set(key, fn);
}

export async function runBeforeCommit(c: PoolClient, log: (e: unknown) => void = () => undefined) {
  const m = pending.get(c); if (!m) return;
  pending.delete(c);
  for (const fn of m.values()) {
    await c.query('SAVEPOINT before_commit');
    try { await fn(); await c.query('RELEASE SAVEPOINT before_commit'); }
    catch (e) { await c.query('ROLLBACK TO SAVEPOINT before_commit'); log(e); }
  }
}
