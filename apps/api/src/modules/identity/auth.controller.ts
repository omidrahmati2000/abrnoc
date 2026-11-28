import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Request, Response } from 'express';
import { DbService } from '../../platform/database/db.service';
import { Authenticated, Public } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import { fail } from '../../platform/http/errors';
import { loadConfig } from '../../platform/config/config';
import { DUMMY_HASH, verifyPassword } from '../../platform/security/password';
import { SESSION_COOKIE, hashToken } from './auth.guard';
import type { Ctx } from '../../platform/tenancy/types';

const Switch = z.object({ userId: z.uuid() });
const Login = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) });

@Controller('auth')
export class AuthController {
  private cfg = loadConfig();
  constructor(private db: DbService) {}

  /** One session = one person in ONE restaurant. A person with several memberships signs in to the one they used last and can switch (POST auth/switch). */
  private async openSession(userId: string, tenantId: string, res: Response, req: any) {
    const token = randomBytes(32).toString('base64url');
    const ttlMs = this.cfg.SESSION_TTL_HOURS * 3600_000;
    await this.db.withTenant(tenantId, async (c) => {
      await c.query('INSERT INTO sessions (token_hash, tenant_id, user_id, expires_at) VALUES ($1,$2,$3,$4)', [hashToken(token), tenantId, userId, new Date(Date.now() + ttlMs)]);
      await c.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId]);
    });
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: this.cfg.COOKIE_SECURE === 'true', maxAge: ttlMs, path: '/' });
    req.log?.info({ userId, tenantId }, 'session opened');
  }

  @Public() @Post('login') @HttpCode(200)
  // 10 sign-ins a minute per address; only a demo/test stack may raise it (LOGIN_RATE_LIMIT), production compose never passes it
  @Throttle({ default: { limit: Number(process.env.LOGIN_RATE_LIMIT) || 10, ttl: 60_000 } })
  async login(@Body(zp(Login)) b: z.infer<typeof Login>, @Res({ passthrough: true }) res: Response, @Req() req: any) {
    const { rows } = await this.db.pool.query('SELECT * FROM auth_lookup_account($1)', [b.username]);
    const a = rows[0];
    const ok = verifyPassword(b.password, a?.password_hash ?? DUMMY_HASH) && !!a;
    if (!ok) {
      req.log?.warn({ username: b.username }, 'login failed');
      return fail(401, 'bad_credentials', 'نام کاربری یا گذرواژه نادرست است');
    }
    const m = (await this.db.pool.query('SELECT * FROM account_memberships($1)', [a.account_id])).rows[0];   // the one used last (or the first)
    if (!m) return fail(401, 'bad_credentials', 'نام کاربری یا گذرواژه نادرست است');
    await this.openSession(m.user_id, m.tenant_id, res, req);
    return { ok: true };
  }

  @Authenticated() @Post('logout') @HttpCode(200)
  async logout(@Cx() x: Ctx, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await x.c.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(req.cookies[SESSION_COOKIE])]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  /** Move to another restaurant this person belongs to. The account must own the target membership; the old session ends. */
  @Authenticated() @Post('switch') @HttpCode(200)
  async switchTo(@Cx() x: Ctx, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(zp(Switch)) b: z.infer<typeof Switch>) {
    const m = (await this.db.pool.query('SELECT * FROM account_memberships($1) WHERE user_id = $2', [x.user.accountId, b.userId])).rows[0];
    if (!m) return fail(404, 'not_found', 'عضویتی با این مشخصات ندارید');
    await x.c.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(req.cookies[SESSION_COOKIE])]);
    await this.openSession(m.user_id, m.tenant_id, res, req);
    return { ok: true };
  }

  @Authenticated() @Post('invitations/:userId/:answer') @HttpCode(200)
  async answer(@Cx() x: Ctx, @Param('userId', zp(z.uuid())) userId: string, @Param('answer', zp(z.enum(['accept', 'decline']))) answer: 'accept' | 'decline') {
    const r = await this.db.pool.query('SELECT identity.account_answer_invitation($1, $2, $3) AS ok', [x.user.accountId, userId, answer === 'accept']);
    if (!r.rows[0].ok) return fail(404, 'not_found', 'دعوتی پیدا نشد');
    return { ok: true };
  }

  @Authenticated() @Get('me')
  async me(@Cx() x: Ctx) {
    const u = x.user;
    const { rows: branches } = await x.c.query(
      u.reach.all ? 'SELECT id, name, qr_token FROM branches ORDER BY created_at, name, id' : 'SELECT id, name, qr_token FROM branches WHERE id = ANY($1::uuid[]) ORDER BY created_at, name, id',
      u.reach.all ? [] : [u.reach.branchIds]);
    const memberships = (await this.db.pool.query('SELECT * FROM account_memberships($1)', [u.accountId])).rows
      .map((m) => ({ userId: m.user_id, tenantId: m.tenant_id, name: m.tenant_name, current: m.user_id === u.id }));
    const invitations = (await this.db.pool.query('SELECT * FROM account_invitations($1)', [u.accountId])).rows.map((i) => ({ userId: i.user_id, name: i.tenant_name }));
    const { id, displayName, role, roleName, permissions, username, tenantName, branchId, mustChangePassword, assignments } = u;
    return { user: { id, displayName, role, roleName, permissions, username, branchId, mustChangePassword, assignments, allBranches: u.reach.all }, restaurant: tenantName, branches, memberships, invitations };
  }
}
