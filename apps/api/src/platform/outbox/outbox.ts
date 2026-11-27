import type { Ctx } from '../tenancy/types';

/**
 * Transactional outbox. Domain events are written in the SAME transaction as the state change, so they can
 * never be lost or emitted for a rolled-back change. Today nothing consumes them; when a context is split into
 * its own service, a relay publishes unpublished rows to a broker and consumers replace direct port calls.
 */
export type DomainEvent =
  | 'order.line_sent' | 'order.line_cancelled' | 'order.closed' | 'order.cancelled'
  | 'catalog.price_changed' | 'inventory.movement_recorded';

export async function emit(x: Pick<Ctx, 'c' | 'user'>, type: DomainEvent, aggregate: string, aggregateId: string, payload: object = {}) {
  await x.c.query(
    'INSERT INTO outbox_events (tenant_id, type, aggregate, aggregate_id, payload, actor_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [x.user.tenantId, type, aggregate, aggregateId, JSON.stringify(payload), x.user.id],
  );
}
