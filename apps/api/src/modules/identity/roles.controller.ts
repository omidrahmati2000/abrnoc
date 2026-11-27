import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { RolesService } from './roles.service';

const Perm = z.string().regex(/^[a-z]+(\.[a-z]+)+$/);
const NewRole = z.object({ name: z.string().trim().min(2).max(40), description: z.string().trim().max(200).default(''), permissions: z.array(Perm).max(60), requiresBranch: z.boolean().default(false) });
const PatchRole = z.object({ name: z.string().trim().min(2).max(40).optional(), description: z.string().trim().max(200).optional(), permissions: z.array(Perm).max(60).optional(), requiresBranch: z.boolean().optional() });
const uid = zp(z.uuid());

@Controller()
export class RolesController {
  constructor(private svc: RolesService) {}
  @Permissions('staff.view') @Get('roles') list(@Cx() x: Ctx) { return this.svc.list(x); }
  @Permissions('staff.view') @Get('permissions') catalog(@Cx() x: Ctx) { return this.svc.catalog(x); }
  @Permissions('role.manage') @Post('roles') create(@Cx() x: Ctx, @Body(zp(NewRole)) b: z.infer<typeof NewRole>) { return this.svc.create(x, b); }
  @Permissions('role.manage') @Patch('roles/:id') update(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(PatchRole)) b: z.infer<typeof PatchRole>) { return this.svc.update(x, id, b); }
  @Permissions('role.manage') @Delete('roles/:id') @HttpCode(200) remove(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.remove(x, id); }
}
