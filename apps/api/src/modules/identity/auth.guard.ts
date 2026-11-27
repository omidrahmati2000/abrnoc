import { CanActivate, ExecutionContext, Injectable, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { DbService } from '../../platform/database/db.service';
import { ACCESS, ADMIN_ACCESS, PUBLIC, type Access } from '../../platform/security/decorators';
import type { Assignment, AuthUser } from '../../platform/tenancy/types';
import { resolveContext } from '../../platform/security/context';

export const SESSION_COOKIE = 'sid';
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/**
 * Global guard, fail-closed: a route must be explicitly @Public() or declare its required permissions;
 * a route with neither is refused even for logged-in users, so a forgotten decorator can't open an endpoint.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: DbService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const handler = ctx.getHandler(), cls = ctx.getClass();
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [handler, cls])) return true;
    if (this.reflector.getAllAndOverride(ADMIN_ACCESS, [handler, cls])) return true; // platform-admin routes: enforced by AdminGuard (fail-closed there)
    const access = this.reflector.getAllAndOverride<Access>(ACCESS, [handler, cls]);
    if (!access) throw new ForbiddenException({ code: 'route_not_configured', message: 'دسترسی مجاز نیست' });

    const req = ctx.switchToHttp().getRequest();
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token || typeof token !== 'string') throw new UnauthorizedException({ code: 'unauthenticated', message: 'ابتدا وارد شوید' });
    const { rows } = await this.db.pool.query('SELECT * FROM auth_session($1)', [hashToken(token)]);
    if (!rows[0]) throw new UnauthorizedException({ code: 'unauthenticated', message: 'نشست منقضی شده است' });
    const r = rows[0];
    const wanted = typeof req.headers['x-branch-id'] === 'string' && req.headers['x-branch-id'] ? (req.headers['x-branch-id'] as string) : null;
    const rc = resolveContext(r.assignments as Assignment[], wanted);
    if (!rc) throw new ForbiddenException({ code: 'forbidden', message: 'به این شعبه دسترسی ندارید' });
    const user: AuthUser = { id: r.user_id, tenantId: r.tenant_id, accountId: r.account_id, branchId: rc.active, role: rc.role, roleName: rc.roleName,
      permissions: rc.permissions, displayName: r.display_name, username: r.username, tenantName: r.tenant_name, mustChangePassword: r.must_change_password,
      assignments: r.assignments, reach: rc.reach };
    const ok = access.mode === 'auth' || (access.mode === 'all'
      ? access.permissions.every((p) => user.permissions.includes(p))
      : access.permissions.some((p) => user.permissions.includes(p)));
    if (!ok) throw new ForbiddenException({ code: 'forbidden', message: 'شما اجازهٔ این کار را ندارید' });
    req.user = user;
    return true;
  }
}
