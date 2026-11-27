import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { Request } from 'express';
import { Authenticated, Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { SESSION_COOKIE, hashToken } from './auth.guard';
import { UsersService } from './users.service';

const Password = z.string().min(8, 'گذرواژه دست‌کم ۸ نویسه باشد').max(100);
const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{2,31}$/, 'نام کاربری: ۳ تا ۳۲ حرف لاتین، عدد، نقطه یا خط');
const Assignment = z.object({ roleId: z.uuid(), branchId: z.uuid().nullable().default(null) });
type Asg = { roleId: string; branchId: string | null };
const base = { assignments: z.array(Assignment).min(1).max(12).optional(), roleId: z.uuid().optional(), branchId: z.uuid().nullable().default(null) };
/** Several roles, each at one branch or everywhere. `roleId` + `branchId` stays as the one-role shorthand. */
const normalize = <B extends { assignments?: Asg[]; roleId?: string; branchId: string | null }>(b: B) => ({ ...b, assignments: b.assignments ?? [{ roleId: b.roleId as string, branchId: b.branchId }] });
const NewUser = z.object({ username: Username, displayName: z.string().trim().min(2).max(60), password: Password, ...base })
  .refine((b) => !!b.assignments || !!b.roleId, { message: 'assignments or roleId' }).transform(normalize);
const InviteUser = z.object({ username: Username, displayName: z.string().trim().min(2).max(60), ...base })
  .refine((b) => !!b.assignments || !!b.roleId, { message: 'assignments or roleId' }).transform(normalize);
const Patch_ = z.object({ displayName: z.string().trim().min(2).max(60).optional(), assignments: z.array(Assignment).min(1).max(12).optional(), roleId: z.uuid().optional(), branchId: z.uuid().nullable().optional(), active: z.boolean().optional() })
  .transform((b) => ({ displayName: b.displayName, active: b.active, assignments: b.assignments ?? (b.roleId ? [{ roleId: b.roleId, branchId: b.branchId ?? null }] : undefined) }));
const Reset = z.object({ password: Password });
const Own = z.object({ current: z.string().min(1).max(100), next: Password });
const uid = zp(z.uuid());

@Controller()
export class UsersController {
  constructor(private svc: UsersService) {}

  @Permissions('staff.view') @Get('users')
  list(@Cx() x: Ctx) { return this.svc.list(x); }

  @Permissions('staff.manage') @Post('users')
  create(@Cx() x: Ctx, @Body(zp(NewUser)) b: z.infer<typeof NewUser>) { return this.svc.create(x, b); }

  @Permissions('staff.manage') @Post('users/invite')
  invite(@Cx() x: Ctx, @Body(zp(InviteUser)) b: z.infer<typeof InviteUser>) { return this.svc.invite(x, b); }

  @Permissions('staff.manage') @Patch('users/:id')
  update(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Patch_)) b: z.infer<typeof Patch_>) { return this.svc.update(x, id, b); }

  @Permissions('staff.manage') @Post('users/:id/password') @HttpCode(200)
  reset(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Reset)) b: z.infer<typeof Reset>) { return this.svc.resetPassword(x, id, b.password); }

  @Authenticated() @Post('auth/password') @HttpCode(200)
  own(@Cx() x: Ctx, @Req() req: Request, @Body(zp(Own)) b: z.infer<typeof Own>) {
    return this.svc.changeOwnPassword(x, hashToken(req.cookies[SESSION_COOKIE]), b.current, b.next);
  }
}
