import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { DbService } from '../../platform/database/db.service';

/**
 * Sends queued alerts to outside channels (a chat bot, a Slack-style webhook) with retries. It never sends anything but our own short message,
 * only to https URLs that resolve to PUBLIC addresses (an owner cannot point it at the internal network), with a short timeout, five attempts with a growing wait.
 */
const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i, /^::ffff:(10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\./i];
const isPrivateAddr = (a: string) => PRIVATE.some((re) => re.test(a));
const allowLocal = () => process.env.NOTIFY_ALLOW_PRIVATE === 'true';          // tests only: a local receiver over http

/** Syntax and scheme check, and (unless tests allow local) every address the name resolves to must be public. Used when an owner SAVES a channel. */
export async function assertPublicHttps(u: string): Promise<URL> {
  const url = new URL(u);
  if (url.protocol !== 'https:' && !allowLocal()) throw new Error('only https');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!allowLocal() && (!addrs.length || addrs.some(isPrivateAddr))) throw new Error('address not allowed');
  return url;
}

/**
 * POST JSON, connecting ONLY to an address that passed the public-address check AT CONNECTION TIME (the `lookup` hook below is what the socket
 * really uses), so a name that answers "public" to a pre-check and "internal" to the real connection (DNS rebinding) cannot reach the internal network.
 */
export function postJson(u: string, body: string, timeoutMs = 6000): Promise<number> {
  const url = new URL(u);
  const mod = url.protocol === 'https:' ? https : http;
  const safeLookup = (hostname: string, _o: unknown, cb: (e: Error | null, address?: string, family?: number) => void) => {
    lookup(hostname, { all: true }).then((all) => {
      const bad = !allowLocal() && (!all.length || all.some((a) => isPrivateAddr(a.address)));
      if (bad) return cb(new Error('address not allowed'));
      cb(null, all[0].address, all[0].family);
    }, (e) => cb(e));
  };
  return new Promise((resolve, reject) => {
    const req = mod.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: timeoutMs, lookup: safeLookup as never }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

@Injectable()
export class DeliveryWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('NotifyDelivery');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  constructor(private db: DbService) {}

  onApplicationBootstrap() { if (process.env.NOTIFY_WORKER !== 'off') this.timer = setInterval(() => void this.tick(), 10_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** One pass: claim due deliveries (SKIP LOCKED, so two API instances never send the same one) and send them. */
  async tick(): Promise<number> {
    if (this.busy) return 0; this.busy = true;
    let sent = 0;
    try {
      const { rows } = await this.db.pool.query('SELECT * FROM notify.claim_deliveries(20)');
      for (const d of rows) {
        let ok = false, err = '';
        try {
          const icon = d.severity === 'critical' ? '🔴' : d.severity === 'warn' ? '🟠' : 'ℹ️';
          const text = `${icon} ${d.title}\n${d.body}\n${d.restaurant}${d.branch_name ? ' / ' + d.branch_name : ''}`;
          const status = await postJson(d.url, JSON.stringify({ text, content: text, severity: d.severity, rule: d.rule_key, restaurant: d.restaurant, branch: d.branch_name, at: d.at }));
          ok = status >= 200 && status < 300; if (!ok) err = `HTTP ${status}`;
        } catch (e) { err = (e as Error).message; }
        await this.db.pool.query('SELECT notify.finish_delivery($1, $2, $3)', [d.id, ok, err]);
        if (ok) sent++; else this.log.warn(`delivery ${d.id} failed: ${err}`);
      }
    } finally { this.busy = false; }
    return sent;
  }
}
