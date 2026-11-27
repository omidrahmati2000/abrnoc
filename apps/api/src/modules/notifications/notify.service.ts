import { Injectable } from '@nestjs/common';
import { audit } from '../../platform/audit/audit';
import { conflict, fail, notFound } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';
import { NotifyPort } from './notify.port';
import { PushService } from './push.service';
import { RULE_BY_KEY, RULE_TYPES, cleanParams, type NotifyEvent, type RuleType } from './rules';

/** A `YYYY-MM-DD` day as the Persian calendar date people read, e.g. ۱۴۰۵/۰۹/۰۶. */
const jalaliDay = (d: string) => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tehran' }).format(new Date(d + 'T12:00:00+03:30'));
type X = Pick<Ctx, 'c' | 'user'>;
interface RuleRow { id: string; key: string; branch_id: string | null; enabled: boolean; params: Record<string, number>; repeat_hours: number; channels: string[] }
const fmt = (n: number) => new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(n);

@Injectable()
export class NotifyService implements NotifyPort {
  constructor(private push: PushService) {}

  // ------------------------------------------------------------------ engine

  /** The rule that applies in this branch: a branch-specific row wins over the restaurant-wide one. Disabled = nothing happens. */
  private async rule(x: X, key: string, branchId: string): Promise<RuleRow | null> {
    const r = (await x.c.query('SELECT * FROM alert_rules WHERE key = $1 AND (branch_id IS NULL OR branch_id = $2) ORDER BY branch_id NULLS LAST LIMIT 1', [key, branchId])).rows[0] as RuleRow | undefined;
    return r && r.enabled ? r : null;
  }

  /** Everyone the rule names: people holding a named role in THIS branch (or everywhere), plus named individuals. The person who caused the event is skipped. */
  private async recipients(x: X, rule: RuleRow, branchId: string, skip?: string): Promise<string[]> {
    const { rows } = await x.c.query(
      `SELECT DISTINCT u.id FROM users u WHERE u.active AND NOT u.invited AND u.id IS DISTINCT FROM $3::uuid AND (
         (EXISTS (SELECT 1 FROM alert_rule_recipients rr WHERE rr.rule_id = $1 AND rr.user_id = u.id)
           -- a named person is told only about branches they actually work in (a branch's rule cannot leak its details to someone from another branch)
           AND EXISTS (SELECT 1 FROM user_roles ur2 WHERE ur2.user_id = u.id AND (ur2.branch_id IS NULL OR ur2.branch_id = $2)))
         OR EXISTS (SELECT 1 FROM user_roles ur JOIN alert_rule_recipients rr ON rr.role_id = ur.role_id AND rr.rule_id = $1
                    WHERE ur.user_id = u.id AND (ur.branch_id IS NULL OR ur.branch_id = $2)))`, [rule.id, branchId, skip ?? null]);
    return rows.map((r) => r.id);
  }

  private async tell(x: X, rule: RuleRow, t: RuleType, branchId: string, title: string, body: string, ref: object, skip?: string) {
    const people = await this.recipients(x, rule, branchId, skip);
    let first: string | null = null;
    for (const uid of people) {
      const r = await x.c.query('INSERT INTO notifications (tenant_id, user_id, branch_id, rule_key, severity, title, body, ref) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
        [x.user.tenantId, uid, branchId, t.key, t.severity, title, body, JSON.stringify(ref)]);
      first ??= r.rows[0].id;
    }
    // the same alert also goes to the phones/computers each of those people enabled browser notifications on
    if (rule.channels.includes('inbox')) await this.push.enqueue(x, people, { title, body, severity: t.severity, ruleKey: t.key });
    // outside channels get ONE message per event, not one per person, and even when nobody has an inbox row (a webhook-only rule)
    if (rule.channels.includes('webhook')) {
      await x.c.query(
        `INSERT INTO deliveries (tenant_id, channel_id, notification_id, title, body, severity, rule_key, branch_id, event_at)
         SELECT $1, c.id, $2, $4, $5, $6, $7, $8, now() FROM channels c WHERE c.enabled AND (CASE c.min_severity WHEN 'info' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END) <= $3`,
        [x.user.tenantId, first, t.severity === 'critical' ? 2 : t.severity === 'warn' ? 1 : 0, title, body, t.severity, t.key, branchId]);
    }
    return people.length;
  }

  /** A condition that stays true: tell once, remind every repeat_hours, close it when it is fixed. */
  private async state(x: X, rule: RuleRow | null, t: RuleType, branchId: string, subject: string, fire: boolean, title: string, body: string, ref: object) {
    const open = (await x.c.query('SELECT last_notified_at < now() - make_interval(hours => $5) AS due FROM alert_state WHERE branch_id = $1 AND rule_key = $2 AND subject = $3 AND tenant_id = $4 FOR UPDATE',
      [branchId, t.key, subject, x.user.tenantId, rule?.repeat_hours ?? 24])).rows[0];
    if (!fire || !rule) { if (open) await x.c.query('DELETE FROM alert_state WHERE branch_id = $1 AND rule_key = $2 AND subject = $3', [branchId, t.key, subject]); return; }
    if (!open) {
      await x.c.query('INSERT INTO alert_state (tenant_id, branch_id, rule_key, subject) VALUES ($1,$2,$3,$4)', [x.user.tenantId, branchId, t.key, subject]);
      await this.tell(x, rule, t, branchId, title, body, ref);
    } else if (rule.repeat_hours > 0 && open.due) {
      await x.c.query('UPDATE alert_state SET last_notified_at = now() WHERE branch_id = $1 AND rule_key = $2 AND subject = $3', [branchId, t.key, subject]);
      await this.tell(x, rule, t, branchId, 'یادآوری: ' + title, body, ref);
    }
  }

  async emit(x: X, e: NotifyEvent): Promise<void> {
    const T = (k: string) => RULE_BY_KEY.get(k) as RuleType;
    if (e.type === 'stock.level') {
      const low = await this.rule(x, 'stock.low', e.branchId), out = await this.rule(x, 'stock.out', e.branchId);
      const frac = low ? cleanParams(T('stock.low'), low.params).parFraction : 1;
      for (const i of e.items) {
        const u = i.unit;
        await this.state(x, out, T('stock.out'), e.branchId, i.id, i.balance <= 0, `«${i.name}» تمام شد`, `موجودی ${fmt(i.balance)} ${u}؛ حد سفارش ${fmt(i.par)} ${u}. باید تهیه شود.`, { ingredientId: i.id });
        await this.state(x, low, T('stock.low'), e.branchId, i.id, i.balance > 0 && i.par > 0 && i.balance <= i.par * frac, `موجودی «${i.name}» کم است`, `موجودی ${fmt(i.balance)} ${u}؛ حد سفارش ${fmt(i.par)} ${u}.`, { ingredientId: i.id });
      }
    } else if (e.type === 'stock.count') {
      const r = await this.rule(x, 'stock.count', e.branchId); if (!r) return;
      const pct = cleanParams(T('stock.count'), r.params).percent, diff = e.after - e.before;
      if (e.before > 0 ? Math.abs(diff) / e.before * 100 >= pct : Math.abs(diff) > 0)
        await this.tell(x, r, T('stock.count'), e.branchId, `اختلاف شمارش «${e.ingredient.name}»`, `سیستم ${fmt(e.before)} ${e.ingredient.unit}، شمارش ${fmt(e.after)} (${diff > 0 ? '+' : ''}${fmt(diff)}). ثبت: ${e.by}`, { ingredientId: e.ingredient.id }, undefined);
    } else if (e.type === 'stock.waste') {
      const r = await this.rule(x, 'stock.waste', e.branchId); if (!r) return;
      const pct = cleanParams(T('stock.waste'), r.params).percentOfPar;
      if (e.par > 0 ? e.qty >= e.par * pct / 100 : e.qty > 0)
        await this.tell(x, r, T('stock.waste'), e.branchId, `ضایعات زیاد «${e.ingredient.name}»`, `${fmt(e.qty)} ${e.ingredient.unit} (${e.reason}). ثبت: ${e.by}`, { ingredientId: e.ingredient.id });
    } else if (e.type === 'order.cancel_started') {
      const r = await this.rule(x, 'order.cancel_started', e.branchId); if (!r) return;
      await this.tell(x, r, T('order.cancel_started'), e.branchId, `لغو بعد از شروع پخت: ${e.item}`, `سفارش ${fmt(e.orderNumber)}${e.reason ? '، ' + e.reason : ''}. توسط ${e.by}`, { orderNumber: e.orderNumber }, x.user.id);
    } else if (e.type === 'order.discount') {
      const r = await this.rule(x, 'order.big_discount', e.branchId); if (!r) return;
      if (e.percent >= cleanParams(T('order.big_discount'), r.params).percent)
        await this.tell(x, r, T('order.big_discount'), e.branchId, `تخفیف ${fmt(e.percent)}٪ روی سفارش ${fmt(e.orderNumber)}`, `توسط ${e.by}`, { orderNumber: e.orderNumber }, x.user.id);
    } else if (e.type === 'order.force_close') {
      const r = await this.rule(x, 'order.force_close', e.branchId); if (!r) return;
      await this.tell(x, r, T('order.force_close'), e.branchId, `سفارش ${fmt(e.orderNumber)} با اقلام آماده‌نشده بسته شد`, `توسط ${e.by}`, { orderNumber: e.orderNumber }, x.user.id);
    } else if (e.type === 'cash.count') {
      const r = await this.rule(x, 'cash.mismatch', e.branchId); if (!r) return;
      const tol = cleanParams(T('cash.mismatch'), r.params).tolerance;
      const bad = [['نقد', e.diffCash], ['کارت', e.diffCard]].filter(([, d]) => d !== null && Math.abs(d as number) > tol);
      if (bad.length) await this.tell(x, r, T('cash.mismatch'), e.branchId, `اختلاف صندوق روز ${jalaliDay(e.day)}`, bad.map(([n, d]) => `${n}: ${(d as number) > 0 ? '+' : ''}${fmt(d as number)} تومان`).join('، ') + `. شمارنده: ${e.by}`, { day: e.day }, x.user.id);
    }
  }

  // ------------------------------------------------------------------ the person's inbox

  async inbox(x: Ctx, o: { unread: boolean; limit: number; before?: string; beforeId?: string }) {
    const { rows } = await x.c.query(
      `SELECT n.id, n.rule_key, n.severity, n.title, n.body, n.ref, n.created_at, n.read_at, b.name AS branch
       FROM notifications n LEFT JOIN branches b ON b.id = n.branch_id
       WHERE n.user_id = $1 AND ($2 = false OR n.read_at IS NULL)
         AND ($4::timestamptz IS NULL OR (date_trunc('milliseconds', n.created_at), n.id) < ($4::timestamptz, $5::uuid))
       ORDER BY date_trunc('milliseconds', n.created_at) DESC, n.id DESC LIMIT $3`,
      [x.user.id, o.unread, o.limit, o.before ?? null, o.beforeId ?? '00000000-0000-0000-0000-000000000000']);
    return rows.map((r) => ({ id: r.id, rule: r.rule_key, severity: r.severity, title: r.title, body: r.body, ref: r.ref, at: r.created_at, read: !!r.read_at, branch: r.branch }));
  }
  async unreadCount(x: Ctx) {
    return { count: (await x.c.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [x.user.id])).rows[0].n };
  }
  async markRead(x: Ctx, b: { ids?: string[]; all?: boolean }) {
    const r = await x.c.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::boolean OR id = ANY($3::uuid[]))', [x.user.id, !!b.all, b.ids ?? []]);
    return { marked: r.rowCount };
  }

  // ------------------------------------------------------------------ the owner's settings

  async rules(x: Ctx) {
    const rows = (await x.c.query('SELECT r.*, b.name AS branch FROM alert_rules r LEFT JOIN branches b ON b.id = r.branch_id ORDER BY r.key, r.branch_id NULLS FIRST')).rows;
    const rec = (await x.c.query('SELECT rule_id, role_id, user_id FROM alert_rule_recipients')).rows;
    const seen = (r: any) => x.user.reach.all || r.branch_id === null || x.user.reach.branchIds.includes(r.branch_id);
    return RULE_TYPES.map((t) => ({
      ...t,
      rules: rows.filter((r) => r.key === t.key && seen(r)).map((r) => ({ branchId: r.branch_id, branch: r.branch ?? null, enabled: r.enabled, params: cleanParams(t, r.params), repeatHours: r.repeat_hours, channels: r.channels,
        recipients: rec.filter((q) => q.rule_id === r.id).map((q) => (q.role_id ? { kind: 'role', id: q.role_id } : { kind: 'user', id: q.user_id })) })),
    }));
  }

  async saveRule(x: Ctx, key: string, b: { branchId: string | null; enabled: boolean; params: Record<string, number>; repeatHours: number; channels: ('inbox' | 'webhook')[]; recipients: { kind: 'role' | 'user'; id: string }[] }) {
    const t = RULE_BY_KEY.get(key); if (!t) return notFound('نوع اعلان');
    if (b.branchId && !(await x.c.query('SELECT 1 FROM branches WHERE id = $1', [b.branchId])).rowCount) return notFound('شعبه');
    if (b.branchId && !x.user.reach.all && !x.user.reach.branchIds.includes(b.branchId)) return fail(403, 'forbidden', 'این شعبه در دامنهٔ دسترسی شما نیست');
    if (!x.user.reach.all && b.branchId === null) return fail(403, 'forbidden', 'فقط مدیر مجموعه قاعدهٔ همهٔ شعبه‌ها را عوض می‌کند');
    for (const q of b.recipients) {
      const ok = q.kind === 'role' ? await x.c.query('SELECT 1 FROM roles WHERE id = $1', [q.id]) : await x.c.query('SELECT 1 FROM users WHERE id = $1 AND active', [q.id]);
      if (!ok.rowCount) return notFound(q.kind === 'role' ? 'نقش' : 'کارمند');
    }
    const params = cleanParams(t, b.params);
    const id = (await x.c.query(
      `INSERT INTO alert_rules (tenant_id, key, branch_id, enabled, params, repeat_hours, channels) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (tenant_id, key, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid)) DO UPDATE SET enabled = $4, params = $5, repeat_hours = $6, channels = $7 RETURNING id`,
      [x.user.tenantId, key, b.branchId, b.enabled, JSON.stringify(params), b.repeatHours, b.channels])).rows[0].id;
    await x.c.query('DELETE FROM alert_rule_recipients WHERE rule_id = $1', [id]);
    for (const q of b.recipients) await x.c.query('INSERT INTO alert_rule_recipients (tenant_id, rule_id, role_id, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [x.user.tenantId, id, q.kind === 'role' ? q.id : null, q.kind === 'user' ? q.id : null]);
    await audit(x, 'notify.rule', 'alert_rule', id, { key, enabled: b.enabled, params, recipients: b.recipients.length, branchId: b.branchId });
    return { ok: true };
  }

  async channels(x: Ctx) {
    return (await x.c.query('SELECT id, kind, label, url, enabled, min_severity, created_at FROM channels ORDER BY created_at')).rows
      .map((c) => ({ id: c.id, kind: c.kind, label: c.label, url: maskUrl(c.url), enabled: c.enabled, minSeverity: c.min_severity }));
  }
  async createChannel(x: Ctx, b: { label: string; url: string; minSeverity: 'info' | 'warn' | 'critical' }) {
    if (!isHttps(b.url)) return fail(400, 'bad_url', 'آدرس باید با https:// شروع شود');
    const r = await x.c.query('INSERT INTO channels (tenant_id, kind, label, url, min_severity) VALUES ($1,\'webhook\',$2,$3,$4) RETURNING id', [x.user.tenantId, b.label, b.url, b.minSeverity]);
    await audit(x, 'notify.channel_create', 'channel', r.rows[0].id, { label: b.label });
    return { id: r.rows[0].id };
  }
  async patchChannel(x: Ctx, id: string, b: { label?: string; enabled?: boolean; minSeverity?: 'info' | 'warn' | 'critical' }) {
    const r = await x.c.query('UPDATE channels SET label = coalesce($2,label), enabled = coalesce($3,enabled), min_severity = coalesce($4,min_severity) WHERE id = $1', [id, b.label ?? null, b.enabled ?? null, b.minSeverity ?? null]);
    if (!r.rowCount) return notFound('مقصد');
    await audit(x, 'notify.channel_update', 'channel', id, b);
    return { ok: true };
  }
  async deleteChannel(x: Ctx, id: string) {
    const r = await x.c.query('DELETE FROM channels WHERE id = $1', [id]);
    if (!r.rowCount) return notFound('مقصد');
    await audit(x, 'notify.channel_delete', 'channel', id, {});
    return { ok: true };
  }
  /** Queue a harmless test message so the owner can see the channel work. */
  async testChannel(x: Ctx, id: string) {
    if (!(await x.c.query('SELECT 1 FROM channels WHERE id = $1', [id])).rowCount) return notFound('مقصد');
    const n = await x.c.query('INSERT INTO notifications (tenant_id, user_id, rule_key, severity, title, body) VALUES ($1,$2,\'notify.test\',\'info\',$3,$4) RETURNING id', [x.user.tenantId, x.user.id, 'پیام آزمایشی', 'اگر این پیام را می‌بینید، اتصال درست است.']);
    await x.c.query("INSERT INTO deliveries (tenant_id, channel_id, notification_id, title, body, severity, rule_key, event_at) VALUES ($1,$2,$3,'پیام آزمایشی','اگر این پیام را می‌بینید، اتصال درست است.','info','notify.test', now())", [x.user.tenantId, id, n.rows[0].id]);
    return { queued: true };
  }
}

function isHttps(u: string) { try { const p = new URL(u).protocol; return p === 'https:' || (p === 'http:' && process.env.NOTIFY_ALLOW_PRIVATE === 'true'); } catch { return false; } }
/** A webhook URL often carries a secret token; the screen sees only enough to recognise it. */
function maskUrl(u: string) { try { const x = new URL(u); return `${x.protocol}//${x.host}/…${u.slice(-4)}`; } catch { return '…'; } }
void conflict;
