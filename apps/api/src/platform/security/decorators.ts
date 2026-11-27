import { SetMetadata } from '@nestjs/common';

export const PUBLIC = 'public';
export const ACCESS = 'access';
export type Access = { mode: 'all' | 'any' | 'auth'; permissions: string[] };

/** Explicitly unauthenticated route. A route with none of these decorators is refused (fail closed). */
export const Public = () => SetMetadata(PUBLIC, true);
/** Caller must hold ALL listed permissions. */
export const Permissions = (...permissions: string[]) => SetMetadata(ACCESS, { mode: 'all', permissions } satisfies Access);
/** Caller must hold AT LEAST ONE of the listed permissions (the service then checks the specific action). */
export const AnyPermission = (...permissions: string[]) => SetMetadata(ACCESS, { mode: 'any', permissions } satisfies Access);
/** Any signed-in user (own profile, own password). */
export const Authenticated = () => SetMetadata(ACCESS, { mode: 'auth', permissions: [] } satisfies Access);

export const ADMIN_ACCESS = 'admin_access';
/**
 * Platform-admin route (separate identity space, cookie `asid`). The tenant AuthGuard leaves these routes to the AdminGuard,
 * which itself refuses anything without a valid admin session holding ALL listed permissions (none listed = any admin).
 */
export const AdminAccess = (...permissions: string[]) => SetMetadata(ADMIN_ACCESS, { permissions });
