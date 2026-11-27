import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { DbService } from '../../platform/database/db.service';
import { ADMIN_ACCESS, PUBLIC } from '../../platform/security/decorators';

export const ADMIN_COOKIE = 'asid';
export const hashAdminToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Authenticates ONLY routes marked @AdminAccess(); a tenant session cookie is never consulted here. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const access = this.reflector.getAllAndOverride<{ permissions: string[] } | undefined>(ADMIN_ACCESS, targets);
    if (!access || this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const token = req.cookies?.[ADMIN_COOKIE];
    if (!token || typeof token !== 'string') throw new UnauthorizedException({ code: 'unauthenticated', message: 'ابتدا وارد شوید' });
    const { rows } = await this.db.pool.query('SELECT * FROM platform.admin_session($1)', [hashAdminToken(token)]);
    const r = rows[0];
    if (!r) throw new UnauthorizedException({ code: 'unauthenticated', message: 'نشست منقضی شده است' });
    if (!access.permissions.every((p) => r.permissions.includes(p))) throw new ForbiddenException({ code: 'forbidden', message: 'شما اجازهٔ این کار را ندارید' });
    req.admin = { id: r.admin_id, username: r.username, displayName: r.display_name, role: r.role_key, roleName: r.role_name, permissions: r.permissions };
    return true;
  }
}
