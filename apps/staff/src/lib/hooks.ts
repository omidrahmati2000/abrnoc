'use client';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { KitchenLine, MenuData, Order, OrderSummary, StockRow } from '@narenj/contracts';
import { api } from './api';
import { localOrder, overlayList, overlayOrder, useQueue } from './offline';
import { cached } from './snapshot';
import { usePoll } from './realtime';
import { useSession } from './session';

export function useMenu() {
  const { branchId } = useSession();
  const every = usePoll(15_000);
  return useQuery({ queryKey: ['menu', branchId], queryFn: () => cached<MenuData>(`menu:${branchId}`, '/menu'), refetchInterval: every });
}
export function useOrders(status: 'open' | 'closed' = 'open') {
  const { branchId, me } = useSession();
  const every = usePoll(4000);
  const q = useQuery({ queryKey: ['orders', branchId, status], queryFn: () => (status === 'open' ? cached<OrderSummary[]>(`orders:${branchId}:open`, '/orders?status=open') : api<OrderSummary[]>(`/orders?status=${status}`)), refetchInterval: every });
  const queue = useQueue();
  const data = useMemo(() => (status === 'open' && q.data ? overlayList(q.data, queue.ops.filter((o) => o.branchId === branchId), queue.map, me.user.displayName) : q.data), [q.data, queue.ops, queue.map, status, branchId, me.user.displayName]);
  return { ...q, data };
}
/** One order. A local id (`local-…`) is an order created offline that the server has not seen yet; it is built from the queue. */
export function useOrder(id: string | null) {
  const { me } = useSession();
  const queue = useQueue();
  const every = usePoll(3000);
  const real = id && queue.map[id] ? queue.map[id] : id;                       // the server answered since: use the real id
  const isLocal = !!real && real.startsWith('local-');
  const q = useQuery({ queryKey: ['order', real], queryFn: () => cached<Order>(`order:${real}`, `/orders/${real}`), enabled: !!real && !isLocal, refetchInterval: every });
  const data = useMemo(() => {
    if (isLocal) { const c = queue.ops.find((o) => o.t === 'createOrder' && o.localId === real); return c && c.t === 'createOrder' ? localOrder(c, queue.ops, me.user.displayName) : undefined; }
    return q.data ? overlayOrder(q.data, queue.ops, queue.map) : undefined;
  }, [isLocal, real, q.data, queue.ops, queue.map, me.user.displayName]);
  return { ...q, data };
}
export function useKitchen() {
  const { branchId } = useSession();
  const every = usePoll(3000);
  return useQuery({ queryKey: ['kitchen', branchId], queryFn: () => api<KitchenLine[]>('/kitchen/lines'), refetchInterval: every });
}
export function useStock() {
  const { branchId } = useSession();
  const every = usePoll(10_000);
  return useQuery({ queryKey: ['stock', branchId], queryFn: () => api<StockRow[]>('/stock'), refetchInterval: every });
}
