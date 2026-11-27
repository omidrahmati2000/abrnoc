import { Injectable } from '@nestjs/common';
import { can } from '../../platform/security/permissions';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';

/**
 * Reporting is a READ MODEL. Today it queries the ordering tables and the platform audit log directly
 * (read-only, same tenant via RLS). It is the first context to move to events/replica when the system is split:
 * its only inputs are the `order.*` outbox events.
 */
@Injectable()
export class ReportingService {
  async auditLog(x: Ctx, limit: number) {
    const { rows } = await x.c.query(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.at, u.display_name AS by FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT $1`, [limit]);
    return rows.map((r) => ({ id: Number(r.id), action: r.action, entity: r.entity, entityId: r.entity_id, detail: r.detail, at: r.at, by: r.by }));
  }

  async summary(x: BranchCtx, days: number) {
    const daily = (await x.c.query(
      `WITH t AS (
         SELECT o.id, o.closed_at, o.discount_percent, sum(l.price_snapshot * l.qty) AS sub
         FROM orders o JOIN order_items l ON l.order_id = o.id AND l.status <> 'cancelled'
         WHERE o.branch_id = $1 AND o.status = 'closed' AND o.closed_at > now() - make_interval(days => $2) GROUP BY o.id)
       SELECT (closed_at AT TIME ZONE 'Asia/Tehran')::date AS day, count(*) AS orders,
              sum(sub - floor(sub * discount_percent / 100.0)) AS revenue
       FROM t GROUP BY 1 ORDER BY 1`, [x.branchId, days])).rows;
    const top = (await x.c.query(
      `SELECT l.name_snapshot AS name, sum(l.qty) AS qty, sum(l.qty * l.price_snapshot) AS gross
       FROM order_items l JOIN orders o ON o.id = l.order_id
       WHERE o.branch_id = $1 AND o.status = 'closed' AND l.status <> 'cancelled' AND o.closed_at > now() - make_interval(days => $2)
       GROUP BY 1 ORDER BY qty DESC LIMIT 8`, [x.branchId, days])).rows;
    return {
      daily: daily.map((d) => ({ day: d.day.toISOString ? d.day.toISOString().slice(0, 10) : String(d.day), orders: Number(d.orders), revenue: Number(d.revenue) })),
      top: top.map((t) => ({ name: t.name, qty: Number(t.qty), gross: Number(t.gross) })),
    };
  }

  private static REV = `sub - floor(sub * discount_percent / 100.0)`;

  /** Personal performance: only orders THIS user closed. */
  async mine(x: BranchCtx, days: number) {
    const rows = (await x.c.query(
      `WITH t AS (
         SELECT o.id, o.closed_at, o.discount_percent, sum(l.price_snapshot * l.qty) AS sub
         FROM orders o JOIN order_items l ON l.order_id = o.id AND l.status <> 'cancelled'
         WHERE o.branch_id = $1 AND o.status = 'closed' AND o.closed_by = $3 AND o.closed_at > now() - make_interval(days => $2) GROUP BY o.id)
       SELECT (closed_at AT TIME ZONE 'Asia/Tehran')::date AS day, count(*) AS orders,
              sum(sub - floor(sub * discount_percent / 100.0)) AS revenue, sum(floor(sub * discount_percent / 100.0)) AS discounts
       FROM t GROUP BY 1 ORDER BY 1`, [x.branchId, days, x.user.id])).rows;
    const cancels = (await x.c.query(`SELECT count(*)::int AS n FROM audit_log WHERE user_id = $1 AND action IN ('order.cancel','line.cancel','line.cancel_started') AND at > now() - make_interval(days => $2)`, [x.user.id, days])).rows[0].n;
    const daily = rows.map((d) => ({ day: d.day.toISOString ? d.day.toISOString().slice(0, 10) : String(d.day), orders: Number(d.orders), revenue: Number(d.revenue), discounts: Number(d.discounts) }));
    const orders = daily.reduce((s, d) => s + d.orders, 0), revenue = daily.reduce((s, d) => s + d.revenue, 0);
    return { daily, totals: { orders, revenue, avgTicket: orders ? Math.round(revenue / orders) : 0, discounts: daily.reduce((s, d) => s + d.discounts, 0), cancels } };
  }

  /**
   * End-of-day cash-up for ONE branch and ONE Tehran calendar day: what was sold, what was collected by method, and the difference
   * (0 when every closed bill was paid in full, which closing enforces). A manager sees every cashier; a cashier sees only their own bills.
   */
  async dayClose(x: BranchCtx, day?: string) {
    const only = can(x.user, 'report.view') ? null : x.user.id;
    const d = day ?? null;
    const sales = (await x.c.query(
      `WITH t AS (
         SELECT o.id, o.closed_by, o.discount_percent, sum(l.price_snapshot * l.qty) AS sub
         FROM orders o JOIN order_items l ON l.order_id = o.id AND l.status <> 'cancelled'
         WHERE o.branch_id = $1 AND o.status = 'closed' AND (o.closed_at AT TIME ZONE 'Asia/Tehran')::date = coalesce($2::date, (now() AT TIME ZONE 'Asia/Tehran')::date)
           AND ($3::uuid IS NULL OR o.closed_by = $3) GROUP BY o.id)
       SELECT closed_by, count(*)::int AS orders, sum(sub)::bigint AS gross, sum(floor(sub * discount_percent / 100.0))::bigint AS discounts FROM t GROUP BY closed_by`, [x.branchId, d, only])).rows;
    const pays = (await x.c.query(
      `SELECT o.closed_by, p.method, sum(p.amount)::bigint AS amount, sum(p.tip)::bigint AS tip
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE p.branch_id = $1 AND o.status = 'closed' AND (o.closed_at AT TIME ZONE 'Asia/Tehran')::date = coalesce($2::date, (now() AT TIME ZONE 'Asia/Tehran')::date)
         AND ($3::uuid IS NULL OR o.closed_by = $3) GROUP BY o.closed_by, p.method`, [x.branchId, d, only])).rows;
    const dayRow = (await x.c.query(`SELECT coalesce($1::date, (now() AT TIME ZONE 'Asia/Tehran')::date)::text AS day`, [d])).rows[0].day as string;
    const ids = [...new Set([...sales.map((r) => r.closed_by), ...pays.map((r) => r.closed_by)])];
    const names = new Map((await x.c.query('SELECT id, display_name FROM users WHERE id = ANY($1::uuid[])', [ids])).rows.map((u) => [u.id, u.display_name]));
    const blank = () => ({ cash: 0, card: 0, other: 0, legacy: 0 });
    const cashiers = ids.map((id) => {
      const s = sales.find((r) => r.closed_by === id), paid = blank(); let tips = 0;
      for (const p of pays.filter((r) => r.closed_by === id)) { (paid as any)[p.method] += Number(p.amount); tips += Number(p.tip); }
      const gross = Number(s?.gross ?? 0), discounts = Number(s?.discounts ?? 0);
      return { userId: id, name: names.get(id) ?? '', orders: s?.orders ?? 0, gross, discounts, net: gross - discounts, paid, tips };
    }).sort((a, b) => b.net - a.net);
    const sum = (f: (c: (typeof cashiers)[number]) => number) => cashiers.reduce((s, c) => s + f(c), 0);
    const paid = { cash: sum((c) => c.paid.cash), card: sum((c) => c.paid.card), other: sum((c) => c.paid.other), legacy: sum((c) => c.paid.legacy) };
    const net = sum((c) => c.net);
    // the counts people recorded for this day: the latest per person and scope (older ones stay in the table as history)
    const cnt = (await x.c.query(
      `SELECT DISTINCT ON (c.counted_by, c.scope) c.counted_by, c.scope, c.cash, c.card, c.note, c.created_at, u.display_name
       FROM cash_counts c JOIN users u ON u.id = c.counted_by
       WHERE c.branch_id = $1 AND c.day = $2::date AND ($3::uuid IS NULL OR c.counted_by = $3)
       ORDER BY c.counted_by, c.scope, c.created_at DESC`, [x.branchId, dayRow, only])).rows;
    const counts = cnt.map((c) => {
      const exp = c.scope === 'branch' ? paid : (cashiers.find((k) => k.userId === c.counted_by)?.paid ?? { cash: 0, card: 0, other: 0, legacy: 0 });
      return { userId: c.counted_by, name: c.display_name, scope: c.scope as 'mine' | 'branch', cash: c.cash, card: c.card, note: c.note, at: c.created_at,
               expected: { cash: exp.cash, card: exp.card }, diff: { cash: c.cash === null ? null : c.cash - exp.cash, card: c.card === null ? null : c.card - exp.card } };
    }).sort((a, b) => +new Date(b.at) - +new Date(a.at));
    return { day: dayRow, scope: only ? 'mine' : 'branch', orders: sum((c) => c.orders), gross: sum((c) => c.gross), discounts: sum((c) => c.discounts), net,
             paid, tips: sum((c) => c.tips), difference: net - (paid.cash + paid.card + paid.other + paid.legacy), cashiers, counts };
  }

  /**
   * The owner's one-screen picture of EVERY branch they may see (a branch manager gets just theirs): sales, what is short or out of stock, alerts still
   * open, cancellations, and whether today's/yesterday's drawer was counted and matched. Built for the owner who is not on the premises.
   */
  async overview(x: Ctx, days: number) {
    const branches = (await x.c.query(
      x.user.reach.all ? 'SELECT id, name FROM branches ORDER BY created_at, name, id' : 'SELECT id, name FROM branches WHERE id = ANY($1::uuid[]) ORDER BY created_at, name, id',
      x.user.reach.all ? [] : [x.user.reach.branchIds])).rows;
    const out: { branchId: string; name: string; orders: number; net: number; discounts: number; avgTicket: number; cancelled: number; stockOut: number; stockLow: number; openAlerts: number; counted: { today: boolean; yesterday: boolean } }[] = [];
    for (const b of branches) {
      const sales = (await x.c.query(
        `WITH t AS (SELECT o.id, o.discount_percent, sum(l.price_snapshot * l.qty) AS sub
                    FROM orders o JOIN order_items l ON l.order_id = o.id AND l.status <> 'cancelled'
                    WHERE o.branch_id = $1 AND o.status = 'closed' AND o.closed_at > now() - make_interval(days => $2) GROUP BY o.id)
         SELECT count(*)::int AS orders, coalesce(sum(sub - floor(sub * discount_percent / 100.0)), 0)::bigint AS net, coalesce(sum(floor(sub * discount_percent / 100.0)), 0)::bigint AS discounts FROM t`, [b.id, days])).rows[0];
      const cancelled = (await x.c.query(`SELECT count(*)::int AS n FROM orders WHERE branch_id = $1 AND status = 'cancelled' AND closed_at > now() - make_interval(days => $2)`, [b.id, days])).rows[0].n;
      const stock = (await x.c.query(
        `SELECT count(*) FILTER (WHERE s.balance <= 0)::int AS out, count(*) FILTER (WHERE s.balance > 0 AND i.par_level > 0 AND s.balance < i.par_level)::int AS low
         FROM stock_balances s JOIN ingredients i ON i.id = s.ingredient_id AND i.active WHERE s.branch_id = $1`, [b.id])).rows[0];
      const alerts = (await x.c.query('SELECT count(*)::int AS n FROM alert_state WHERE branch_id = $1', [b.id])).rows[0].n;
      const counts = (await x.c.query(
        `SELECT DISTINCT ON (day) day::text AS day FROM cash_counts WHERE branch_id = $1 AND day >= (now() AT TIME ZONE 'Asia/Tehran')::date - 1 ORDER BY day DESC`, [b.id])).rows.map((r) => r.day);
      const today = (await x.c.query(`SELECT (now() AT TIME ZONE 'Asia/Tehran')::date::text AS d, ((now() AT TIME ZONE 'Asia/Tehran')::date - 1)::text AS y`)).rows[0];
      out.push({ branchId: b.id, name: b.name, orders: sales.orders, net: Number(sales.net), discounts: Number(sales.discounts), avgTicket: sales.orders ? Math.round(Number(sales.net) / sales.orders) : 0,
        cancelled, stockOut: stock?.out ?? 0, stockLow: stock?.low ?? 0, openAlerts: alerts, counted: { today: counts.includes(today.d), yesterday: counts.includes(today.y) } });
    }
    const sum = (f: (r: (typeof out)[number]) => number) => out.reduce((s, r) => s + f(r), 0);
    return { days, branches: out, totals: { orders: sum((r) => r.orders), net: sum((r) => r.net), discounts: sum((r) => r.discounts), cancelled: sum((r) => r.cancelled), stockOut: sum((r) => r.stockOut), stockLow: sum((r) => r.stockLow), openAlerts: sum((r) => r.openAlerts) } };
  }

  /** Manager view: one row per staff member who closed orders in this branch. */
  async staff(x: BranchCtx, days: number) {
    const rows = (await x.c.query(
      `WITH t AS (
         SELECT o.id, o.closed_by, o.discount_percent, sum(l.price_snapshot * l.qty) AS sub
         FROM orders o JOIN order_items l ON l.order_id = o.id AND l.status <> 'cancelled'
         WHERE o.branch_id = $1 AND o.status = 'closed' AND o.closed_by IS NOT NULL AND o.closed_at > now() - make_interval(days => $2) GROUP BY o.id)
       SELECT u.id, u.display_name, count(*) AS orders, sum(sub - floor(sub * discount_percent / 100.0)) AS revenue,
              sum(floor(sub * discount_percent / 100.0)) AS discounts,
              (SELECT count(*) FROM audit_log a WHERE a.user_id = u.id AND a.action IN ('order.cancel','line.cancel','line.cancel_started') AND a.at > now() - make_interval(days => $2))::int AS cancels
       FROM t JOIN users u ON u.id = t.closed_by GROUP BY u.id, u.display_name ORDER BY revenue DESC`, [x.branchId, days])).rows;
    return rows.map((r) => ({ userId: r.id, name: r.display_name, orders: Number(r.orders), revenue: Number(r.revenue), avgTicket: Math.round(Number(r.revenue) / Number(r.orders)), discounts: Number(r.discounts), cancels: r.cancels }));
  }
}
