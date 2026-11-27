import { Body, Controller, Get, HttpCode, Param, Query, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { DbService } from '../../platform/database/db.service';
import { loadConfig } from '../../platform/config/config';
import { fail } from '../../platform/http/errors';
import { zp } from '../../platform/http/zod.pipe';
import { AdminAccess, Public } from '../../platform/security/decorators';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../../platform/security/password';
import { ADMIN_COOKIE, hashAdminToken } from './admin.guard';
import { PlatformAdminService } from './platform-admin.service';

const Login = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) });
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{2,40}$/, 'نام کاربری: ۳ تا ۴۱ حرف لاتین، عدد، نقطه یا خط');
const NewTenant = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,40}$/, 'شناسه: حرف لاتین کوچک، عدد، خط تیره'),
  name: z.string().trim().min(2).max(80),
  branchName: z.string().trim().min(1).max(60).default('شعبهٔ اصلی'),
  ownerUsername: username, ownerDisplayName: z.string().trim().min(2).max(60),
});
const OwnPassword = z.object({ current: z.string().min(1).max(200), next: z.string().min(10, 'گذرواژه دست‌کم ۱۰ نویسه باشد').max(100) });
const Status = z.object({ status: z.enum(['active', 'suspended']) });
const NewAdmin = z.object({ username, displayName: z.string().trim().min(2).max(60), role: z.string().min(1).max(40) });
const Active = z.object({ active: z.boolean() });
const TenantQuery = z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['active', 'suspended']).optional(), limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) });
const uid = zp(z.uuid());

@Controller('admin')
export class PlatformAdminController {
  private cfg = loadConfig();
  constructor(private svc: PlatformAdminService, private db: DbService) {}

  @Public() @Post('auth/login') @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body(zp(Login)) b: z.infer<typeof Login>, @Res({ passthrough: true }) res: Response, @Req() req: any) {
    const a = (await this.db.pool.query('SELECT * FROM platform.admin_lookup($1)', [b.username])).rows[0];
    const ok = verifyPassword(b.password, a?.password_hash ?? DUMMY_HASH) && !!a;
    if (!ok) { req.log?.warn({ username: b.username }, 'admin login failed'); return fail(401, 'bad_credentials', 'نام کاربری یا گذرواژه نادرست است'); }
    const token = randomBytes(32).toString('base64url');
    const ttlMs = Math.min(this.cfg.SESSION_TTL_HOURS, 8) * 3600_000;                       // operators: shorter sessions than staff
    await this.db.pool.query('SELECT platform.admin_session_create($1,$2,$3)', [hashAdminToken(token), a.id, new Date(Date.now() + ttlMs)]);
    res.cookie(ADMIN_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: this.cfg.COOKIE_SECURE === 'true', maxAge: ttlMs, path: '/' });
    req.log?.info({ adminId: a.id }, 'admin login ok');
    return { ok: true };
  }

  @AdminAccess() @Post('auth/logout') @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.db.pool.query('SELECT platform.admin_session_delete($1)', [hashAdminToken(req.cookies[ADMIN_COOKIE])]);
    res.clearCookie(ADMIN_COOKIE, { path: '/' });
    return { ok: true };
  }

  @AdminAccess() @Post('auth/password') @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async password(@Req() req: Request, @Body(zp(OwnPassword)) b: z.infer<typeof OwnPassword>) {
    const stored = (await this.db.pool.query('SELECT platform.admin_password_hash($1) AS h', [req.admin!.id])).rows[0]?.h;
    if (!stored || !verifyPassword(b.current, stored)) return fail(403, 'bad_password', 'گذرواژهٔ فعلی نادرست است');
    await this.db.pool.query('SELECT platform.admin_password_set($1,$2,$3)', [req.admin!.id, hashPassword(b.next), hashAdminToken(req.cookies[ADMIN_COOKIE])]);
    return { ok: true };
  }

  @AdminAccess() @Get('auth/me')
  me(@Req() req: Request) { return { admin: req.admin }; }

  @AdminAccess('tenant.view') @Get('tenants')
  tenants(@Query(zp(TenantQuery)) q: z.infer<typeof TenantQuery>) { return this.svc.tenants(q); }

  @AdminAccess('tenant.create') @Post('tenants')
  createTenant(@Req() req: Request, @Body(zp(NewTenant)) b: z.infer<typeof NewTenant>) { return this.svc.createTenant(req.admin!.id, b); }

  @AdminAccess('tenant.suspend') @Post('tenants/:id/status') @HttpCode(200)
  status(@Req() req: Request, @Param('id', uid) id: string, @Body(zp(Status)) b: z.infer<typeof Status>) { return this.svc.setTenantStatus(req.admin!.id, id, b.status); }

  @AdminAccess('admin.manage') @Get('roles')
  roles() { return this.svc.roles(); }

  @AdminAccess('admin.manage') @Get('admins')
  admins() { return this.svc.admins(); }

  @AdminAccess('admin.manage') @Post('admins')
  createAdmin(@Req() req: Request, @Body(zp(NewAdmin)) b: z.infer<typeof NewAdmin>) { return this.svc.createAdmin(req.admin!.id, b); }

  @AdminAccess('admin.manage') @Post('admins/:id/active') @HttpCode(200)
  active(@Req() req: Request, @Param('id', uid) id: string, @Body(zp(Active)) b: z.infer<typeof Active>) { return this.svc.setAdminActive(req.admin!.id, id, b.active); }
}
