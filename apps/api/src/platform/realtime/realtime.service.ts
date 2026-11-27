import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Client } from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import { loadConfig } from '../config/config';
import { DbService } from '../database/db.service';
import { resolveContext } from '../security/context';

/**
 * Pushes "something changed" hints to the screens so they re-read instead of polling.
 *
 * Flow: a database trigger calls pg_notify when orders, lines, stock or the menu change (delivered only if the transaction commits, and to every
 * API instance) -> this service LISTENs -> it forwards a tiny message { k: kind, id? } to the WebSockets of the SAME tenant (and branch, when the
 * event has one). The message carries no data; the screen re-reads through the normal HTTP endpoints, so every permission check stays where it is.
 *
 * Security: the session cookie is checked on the upgrade (an unknown or expired session is refused, a foreign Origin is refused, so another site
 * cannot ride a logged-in cookie); each socket is bound to one tenant, and a branch the user may use; sessions are re-checked every minute so a logout or a
 * suspended restaurant cuts the socket; idle/dead sockets are dropped by ping/pong; messages from the client are not accepted (maxPayload is tiny).
 */
export const WS_PATH = '/api/ws';
const CHANNEL = 'narenj_rt';
const MAX_PER_USER = 8;
const MAX_TOTAL = Number(process.env.WS_MAX_TOTAL ?? 2000);        // sockets on this API instance (memory and file descriptors)
const HANDSHAKES_PER_MIN = Number(process.env.WS_HANDSHAKES_PER_MIN ?? 60);   // per client address (a cafe's devices share one address), counted BEFORE any database work

interface Conn { ws: WebSocket; tenantId: string; userId: string; branchId: string | null; tokenHash: string; alive: boolean }
export interface RtEvent { t: string; b: string | null; k: 'order' | 'orders' | 'kitchen' | 'stock' | 'menu' | 'notify'; id?: string; u?: string }

/** X-Forwarded-For is believed only when the TCP peer is a private/loopback address (our own proxy); a client that reaches the API directly is keyed by its real address. */
const isPrivate = (a: string) => {
  const v = a.replace(/^::ffff:/, '');
  return v === '::1' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(v) || /^f[cd][0-9a-f]{2}:/i.test(v);
};
const clientIp = (req: IncomingMessage) => {
  const peer = req.socket.remoteAddress ?? '?';
  const xff = req.headers['x-forwarded-for'];
  const last = typeof xff === 'string' ? xff.split(',').pop()?.trim() : undefined;     // the hop our proxy appended is the last one
  return isPrivate(peer) && last ? last : peer;
};

const cookieOf = (header: string | undefined, name: string) => {
  for (const part of (header ?? '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } } }
  return null;
};

@Injectable()
export class RealtimeService implements OnApplicationBootstrap, OnModuleDestroy {
  private log = new Logger('Realtime');
  private wss = new WebSocketServer({ noServer: true, maxPayload: 256 });
  private conns = new Set<Conn>();
  private listener: Client | null = null;
  private stopped = false;
  private retry = 0;
  private timers: NodeJS.Timeout[] = [];
  handshakeLimit = HANDSHAKES_PER_MIN;
  private pendingTotal = 0;                                       // handshakes that passed the checks but are not registered yet (so concurrent ones cannot all slip under a cap)
  private pendingByUser = new Map<string, number>();
  private hits = new Map<string, { n: number; reset: number }>();
  private upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => { if ((req.url ?? '').split('?')[0] === WS_PATH) void this.accept(req, socket, head); };
  private server: import('node:http').Server | null = null;

  constructor(private host: HttpAdapterHost, private db: DbService) {}

  get connections() { return this.conns.size; }

  onApplicationBootstrap() {
    this.server = this.host.httpAdapter?.getHttpServer() ?? null;
    this.server?.on('upgrade', this.upgrade);
    void this.listen();
    this.timers.push(setInterval(() => this.heartbeat(), 25_000), setInterval(() => void this.revalidate(), 60_000));
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.server?.off('upgrade', this.upgrade);
    for (const c of this.conns) c.ws.terminate();
    this.conns.clear();
    this.wss.close();
    const l = this.listener; this.listener = null;
    await l?.end().catch(() => undefined);
  }

  // ------------------------------------------------------------------ database side

  private async listen() {
    if (this.stopped) return;
    const c = new Client({ connectionString: loadConfig().DATABASE_URL });
    c.on('error', () => undefined);                                   // a dropped connection is handled by 'end' below
    c.on('notification', (m) => { if (m.channel === CHANNEL && m.payload) { try { this.fanout(JSON.parse(m.payload)); } catch { /* ignore a malformed hint */ } } });
    c.on('end', () => {
      if (this.stopped || this.listener !== c) return;
      this.listener = null;
      const wait = Math.min(30_000, 500 * 2 ** this.retry++);
      this.log.warn(`listener lost, retrying in ${wait} ms`);
      setTimeout(() => void this.listen(), wait).unref();
    });
    try {
      await c.connect(); await c.query(`LISTEN ${CHANNEL}`);
      this.listener = c;
      if (this.retry > 0) this.broadcast({ k: 'resync' });             // changes may have been missed while we were blind: tell every screen to re-read
      this.retry = 0;
    } catch (e) {
      await c.end().catch(() => undefined);
      if (this.stopped) return;
      const wait = Math.min(30_000, 500 * 2 ** this.retry++);
      setTimeout(() => void this.listen(), wait).unref();
    }
  }

  /** Deliver one hint to every socket of that tenant (and that branch, if the event has one and the socket chose one). */
  fanout(e: RtEvent) {
    const msg = JSON.stringify(e.id ? { k: e.k, id: e.id } : { k: e.k });
    for (const c of this.conns) {
      if (c.tenantId !== e.t) continue;
      if (e.u && c.userId !== e.u) continue;                           // a person's inbox: only that person's screens
      if (e.b && c.branchId && c.branchId !== e.b) continue;
      this.send(c, msg);
    }
  }
  private broadcast(m: object) { const msg = JSON.stringify(m); for (const c of this.conns) this.send(c, msg); }
  private send(c: Conn, msg: string) {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount > 1_000_000) { c.ws.terminate(); return; }   // a client that cannot keep up is dropped, it will reconnect and re-read
    c.ws.send(msg);
  }

  // ------------------------------------------------------------------ socket side

  private deny(socket: Duplex, code: number, reason: string) {
    socket.write(`HTTP/1.1 ${code} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy();
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on('error', () => undefined);
    let reserved = false, userKey: string | null = null;
    try {
      // cheap refusals first, before any database work: a flood of handshakes must not become a flood of queries
      const ip = clientIp(req);
      const now = Date.now(); const h = this.hits.get(ip);
      if (!h || h.reset < now) this.hits.set(ip, { n: 1, reset: now + 60_000 }); else if (++h.n > this.handshakeLimit) return this.deny(socket, 429, 'Too Many Requests');
      if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k);
      if (this.conns.size + this.pendingTotal >= MAX_TOTAL) return this.deny(socket, 503, 'Service Unavailable');
      this.pendingTotal++; reserved = true;
      // a browser ALWAYS sends Origin on a WebSocket, and it must be this site: the session cookie must not be usable from another page.
      // A request without Origin is refused too, so the cookie is never accepted from a context we cannot identify.
      const origin = req.headers.origin;
      const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
      let ok = false; try { ok = !!origin && new URL(origin).host === host; } catch { ok = false; }
      if (!ok) return this.deny(socket, 403, 'Forbidden');
      const token = cookieOf(req.headers.cookie, 'sid');
      if (!token) return this.deny(socket, 401, 'Unauthorized');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const { rows } = await this.db.pool.query('SELECT user_id, tenant_id, assignments FROM auth_session($1)', [tokenHash]);
      const s = rows[0];
      if (!s) return this.deny(socket, 401, 'Unauthorized');
      const mine = [...this.conns].filter((c) => c.userId === s.user_id).length + (this.pendingByUser.get(s.user_id) ?? 0);
      if (mine >= MAX_PER_USER) return this.deny(socket, 429, 'Too Many Requests');
      const uid = s.user_id as string; userKey = uid; this.pendingByUser.set(uid, (this.pendingByUser.get(uid) ?? 0) + 1);   // check and reserve with no await in between

      // branch: the one the person works at, or the one they name (they must hold a role there; for an all-branch role it must exist in their restaurant)
      const wanted = new URL(req.url ?? '', 'http://x').searchParams.get('branch');
      const named = wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null;
      const rc = resolveContext(s.assignments, named);
      if (!rc) return this.deny(socket, 403, 'Forbidden');
      let branchId: string | null = rc.active;
      if (branchId && !rc.reach.branchIds.includes(branchId)) {
        const ok = await this.db.withTenant(s.tenant_id, (c) => c.query('SELECT 1 FROM branches WHERE id = $1', [branchId]));
        if (!ok.rowCount) branchId = null;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const c: Conn = { ws, tenantId: s.tenant_id, userId: s.user_id, branchId, tokenHash, alive: true };
        this.conns.add(c);
        ws.on('pong', () => { c.alive = true; });
        ws.on('message', () => ws.close(1008, 'read-only channel'));   // clients only listen
        ws.on('close', () => this.conns.delete(c));
        ws.on('error', () => this.conns.delete(c));
        ws.send(JSON.stringify({ k: 'hello' }));
      });
    } catch (e) {
      this.log.warn(`upgrade failed: ${(e as Error).message}`);
      this.deny(socket, 500, 'Internal Server Error');
    } finally {
      if (reserved) this.pendingTotal--;
      if (userKey) { const n = (this.pendingByUser.get(userKey) ?? 1) - 1; if (n <= 0) this.pendingByUser.delete(userKey); else this.pendingByUser.set(userKey, n); }
    }
  }

  private heartbeat() {
    for (const c of this.conns) { if (!c.alive) { c.ws.terminate(); this.conns.delete(c); continue; } c.alive = false; try { c.ws.ping(); } catch { /* closing */ } }
  }

  /** A logout, an expired session or a suspended restaurant must cut the socket within a minute. */
  private async revalidate() {
    const hashes = [...new Set([...this.conns].map((c) => c.tokenHash))];
    for (const h of hashes) {
      try {
        const { rows } = await this.db.pool.query('SELECT 1 FROM auth_session($1)', [h]);
        if (!rows[0]) for (const c of this.conns) if (c.tokenHash === h) { c.ws.close(4401, 'session ended'); this.conns.delete(c); }
      } catch { /* the database is briefly unreachable: keep the sockets, check again next minute */ }
    }
  }
}
