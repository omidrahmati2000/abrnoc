import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { BranchesService } from './branches.service';

const Name = z.object({ name: z.string().trim().min(2).max(60) });

@Controller()
export class BranchesController {
  constructor(private svc: BranchesService) {}
  @Permissions('branch.manage') @Get('branches') list(@Cx() x: Ctx) { return this.svc.list(x); }
  @Permissions('branch.manage') @Post('branches') create(@Cx() x: Ctx, @Body(zp(Name)) b: z.infer<typeof Name>) { return this.svc.create(x, b); }
  @Permissions('branch.manage') @Patch('branches/:id') rename(@Cx() x: Ctx, @Param('id', zp(z.uuid())) id: string, @Body(zp(Name)) b: z.infer<typeof Name>) { return this.svc.rename(x, id, b); }
}
