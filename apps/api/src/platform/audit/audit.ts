import type { Ctx } from '../tenancy/types';
export async function audit(x: Pick<Ctx, 'c' | 'user'>, action: string, entity: string, entityId: string | null, detail: object = {}) {
  await x.c.query(
    'INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6)',
    [x.user.tenantId, x.user.id, action, entity, entityId, JSON.stringify(detail)],
  );
}
