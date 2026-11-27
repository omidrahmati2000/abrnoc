import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AnyPermission, Permissions } from '../../platform/security/decorators';
import { BranchCx, Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { isRealDay } from '../../platform/http/dates';
import { ReportingService } from './reporting.service';

const DayQ = z.object({ day: z.string().refine(isRealDay, 'bad date').optional() });
const Q = z.object({ limit: z.coerce.number().int().min(1).max(300).default(100), days: z.coerce.number().int().min(1).max(90).default(14) });

@Controller()
export class ReportingController {
  constructor(private svc: ReportingService) {}
  @Permissions('audit.view') @Get('audit')
  audit(@Cx() x: Ctx, @Query(zp(Q)) q: z.infer<typeof Q>) { return this.svc.auditLog(x, q.limit); }
  @Permissions('report.view.own') @Get('reports/me')
  mine(@BranchCx() x: BranchCtx, @Query(zp(Q)) q: z.infer<typeof Q>) { return this.svc.mine(x, q.days); }
  @AnyPermission('report.view', 'report.view.own') @Get('reports/day-close')
  dayClose(@BranchCx() x: BranchCtx, @Query(zp(DayQ)) q: z.infer<typeof DayQ>) { return this.svc.dayClose(x, q.day); }
  @Permissions('report.view') @Get('reports/overview')
  overview(@Cx() x: Ctx, @Query(zp(Q)) q: z.infer<typeof Q>) { return this.svc.overview(x, Math.min(q.days, 31)); }
  @Permissions('report.view') @Get('reports/staff')
  staff(@BranchCx() x: BranchCtx, @Query(zp(Q)) q: z.infer<typeof Q>) { return this.svc.staff(x, q.days); }
  @Permissions('report.view') @Get('reports/summary')
  summary(@BranchCx() x: BranchCtx, @Query(zp(Q)) q: z.infer<typeof Q>) { return this.svc.summary(x, q.days); }
}
