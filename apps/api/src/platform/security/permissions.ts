import { forbidden } from '../http/errors';
import type { AuthUser } from '../tenancy/types';

/** May this person act in that branch at all? */
export const reaches = (u: Pick<AuthUser, 'reach'>, branchId: string) => u.reach.all || u.reach.branchIds.includes(branchId);
export const can = (u: Pick<AuthUser, 'permissions'>, p: string) => u.permissions.includes(p);
/** Service-level check for actions that share one route (e.g. line transitions). */
export function need(u: Pick<AuthUser, 'permissions'>, p: string, message = 'شما اجازهٔ این کار را ندارید'): void {
  if (!can(u, p)) forbidden(message);
}
