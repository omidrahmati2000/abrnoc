import { createParamDecorator, ExecutionContext, HttpException } from '@nestjs/common';
import type { Ctx, BranchCtx } from './types';

/** Per-request context: the tenant-pinned DB transaction, the caller and the active branch (if any). */
export const Cx = createParamDecorator((_d: unknown, ex: ExecutionContext): Ctx => {
  const req = ex.switchToHttp().getRequest();
  return { c: req.dbc, user: req.user, branchId: req.branchId };
});

/** For routes that operate on one branch; fails closed when no branch can be determined. */
export const BranchCx = createParamDecorator((_d: unknown, ex: ExecutionContext): BranchCtx => {
  const req = ex.switchToHttp().getRequest();
  if (!req.branchId) throw new HttpException({ code: 'branch_required', message: 'شعبه مشخص نشده است' }, 400);
  return { c: req.dbc, user: req.user, branchId: req.branchId };
});
