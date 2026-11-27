import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import * as webpush from 'web-push';
import { DbService } from '../../platform/database/db.service';
import { fail } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';

/**
 * Browser push notifications (Web Push + VAPID). The person's browser gives us an endpoint at ITS push service (Google, Apple, Mozilla, Microsoft)
 * and two keys; the payload we send is encrypted for that browser only, so the push service sees nothing readable.
 *
 * The endpoint is chosen by the client, so it is also a place we would send requests to: it must be https on a KNOWN push-service host, never
 * an arbitrary address (otherwise a signed-in user could make the server call internal URLs).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /^push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
export const isPushEndpoint = (e: string): boolean => {
  try { const u = new URL(e); return u.protocol === 'https:' && !u.port && !u.username && PUSH_HOSTS.some((re) => re.test(u.hostname)); } catch { return false; }
};

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface PushMessage { title: string; body: string; severity: string; url: string; tag: string }
export type PushSendFn = (t: PushTarget, m: PushMessage) => Promise<void>;

@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('Push');
  private vapid: { publicKey: string; privateKey: string; subject: string } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  /** Replaceable in tests (no real push service is called there). */
  sendFn: PushSendFn = (t, m) => this.realSend(t, m);
  constructor(private db: DbService) {}

  async onApplicationBootstrap() {
    await this.keys().catch((e) => this.log.warn(`push disabled: ${(e as Error).message}`));
    if (process.env.NOTIFY_WORKER !== 'off') this.timer = setInterval(() => void this.tick(), 10_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** VAPID keys: from the environment when set (production: keep them stable), else a pair generated once and kept in the database. */
  async keys() {
    if (this.vapid) return this.vapid;
    const subject = process.env.VAPID_SUBJECT || 'mailto:admin@narenj.invalid';
    let publicKey = process.env.VAPID_PUBLIC_KEY, privateKey = process.env.VAPID_PRIVATE_KEY;
    if (!publicKey || !privateKey) {
      const g = webpush.generateVAPIDKeys();
      const { rows } = await this.db.pool.query('SELECT * FROM notify.push_keys_get($1, $2)', [g.publicKey, g.privateKey]);
      publicKey = rows[0].public_key; privateKey = rows[0].private_key;
    }
    this.vapid = { publicKey: publicKey as string, privateKey: privateKey as string, subject };
    return this.vapid;
  }

  async publicKey() { try { return { enabled: true, publicKey: (await this.keys()).publicKey }; } catch { return { enabled: false, publicKey: '' }; } }

  async subscribe(x: Ctx, b: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent: string) {
    if (!isPushEndpoint(b.endpoint)) return fail(400, 'bad_endpoint', 'این مرورگر آدرس اعلان معتبری نداده است');
    await this.db.pool.query('SELECT notify.push_subscribe($1, $2, $3, $4, $5, $6)', [x.user.tenantId, x.user.id, b.endpoint, b.keys.p256dh, b.keys.auth, userAgent]);
    // a person has a handful of devices: beyond ten, the oldest are forgotten (nobody can grow the outgoing queue by registering endpoints)
    await x.c.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10)', [x.user.id]);
    return { ok: true };
  }

  async unsubscribe(x: Ctx, endpoint: string) {
    await x.c.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, x.user.id]);
    return { ok: true };
  }

  async devices(x: Ctx) {
    const { rows } = await x.c.query('SELECT id, endpoint, user_agent, created_at, last_ok_at FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC', [x.user.id]);
    return rows.map((r) => ({ id: r.id, endpoint: r.endpoint, userAgent: r.user_agent, createdAt: r.created_at, lastOkAt: r.last_ok_at }));
  }

  /** Queue one push per device of each person (called inside the same transaction that creates their inbox notification). */
  async enqueue(x: Pick<Ctx, 'c' | 'user'>, people: string[], m: { title: string; body: string; severity: string; ruleKey: string }) {
    if (!people.length) return;
    await x.c.query(
      `INSERT INTO push_deliveries (tenant_id, subscription_id, title, body, severity, rule_key)
       SELECT s.tenant_id, s.id, $2, $3, $4, $5 FROM push_subscriptions s WHERE s.user_id = ANY($1::uuid[])`, [people, m.title, m.body, m.severity, m.ruleKey]);
  }

  /** "Send me a test": straight to this person's devices, so they can see it work (also proves the phone is reachable before a real shortage). */
  async test(x: Ctx) {
    const recent = (await x.c.query("SELECT count(*)::int AS n FROM push_deliveries d JOIN push_subscriptions s ON s.id = d.subscription_id WHERE s.user_id = $1 AND d.rule_key = 'notify.test' AND d.created_at > now() - interval '1 minute'", [x.user.id])).rows[0].n;
    if (recent >= 10) return fail(429, 'too_many_tests', 'اعلان آزمایشی زیاد فرستاده‌اید؛ یک دقیقه صبر کنید');
    await this.enqueue(x, [x.user.id], { title: 'اعلان آزمایشی', body: 'اگر این را می‌بینید، اعلان‌های این دستگاه کار می‌کنند.', severity: 'info', ruleKey: 'notify.test' });
    return { ok: true };
  }

  private async realSend(t: PushTarget, m: PushMessage) {
    const v = await this.keys();
    await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, JSON.stringify(m),
      { vapidDetails: { subject: v.subject, publicKey: v.publicKey, privateKey: v.privateKey }, TTL: 3600, urgency: m.severity === 'critical' ? 'high' : 'normal', timeout: 8000 });
  }

  /** One pass: claim due pushes (SKIP LOCKED: two API instances never send the same one) and send them. */
  async tick(): Promise<number> {
    if (this.busy) return 0; this.busy = true;
    let sent = 0;
    try {
      const { rows } = await this.db.pool.query('SELECT * FROM notify.push_claim(30)');
      for (const d of rows) {
        let ok = false, gone = false, err = '';
        try {
          await this.sendFn({ endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth }, { title: d.title, body: d.body, severity: d.severity, url: '/', tag: `${d.rule_key}` });
          ok = true;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          gone = status === 404 || status === 410; err = status ? `HTTP ${status}` : (e as Error).message;
        }
        await this.db.pool.query('SELECT notify.push_finish($1, $2, $3, $4)', [d.id, ok, gone, err]);
        if (ok) sent++; else if (!gone) this.log.warn(`push ${d.id} failed: ${err}`);
      }
    } finally { this.busy = false; }
    return sent;
  }
}
