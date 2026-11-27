import type { PoolClient } from 'pg';
/** One role held by a person in this restaurant: at one branch, or at every branch (branchId null). */
export interface Assignment { roleKey: string; roleName: string; branchId: string | null; permissions: string[] }
export interface AuthUser {
  id: string; tenantId: string; accountId: string;
  /** The branch THIS request acts in: the header's, or the only branch the person works at; null = restaurant-level (no branch chosen). */
  branchId: string | null;
  role: string;            // role keys that apply here, e.g. 'owner' or 'cashier+storekeeper' (display only: never used for authorization)
  roleName: string;
  permissions: string[];   // effective permissions IN THE ACTIVE BRANCH (union of the roles assigned there or everywhere), loaded fresh on every request
  displayName: string; username: string; tenantName: string;
  mustChangePassword: boolean;
  assignments: Assignment[];
  /** Branches this person may act in: every branch of the restaurant, or exactly these. */
  reach: { all: boolean; branchIds: string[] };
}
/** What every use-case receives: a transaction already pinned to the caller's tenant (RLS) plus who is calling. */
export interface Ctx { c: PoolClient; user: AuthUser; branchId?: string }
export type BranchCtx = Ctx & { branchId: string };
export interface AdminUser { id: string; username: string; displayName: string; role: string; roleName: string; permissions: string[] }
declare module 'express-serve-static-core' {
  interface Request { admin?: AdminUser; user?: AuthUser; dbc?: PoolClient; branchId?: string }
}
