import type { Assignment } from '../tenancy/types';

/**
 * Which roles apply to this request? A person may hold several roles, each at one branch or everywhere. The request acts in ONE branch (the
 * X-Branch-Id header, or the only branch they work at); its permissions are the union of the roles assigned there or everywhere.
 * Returns null when the header names a branch the person has no role in.
 */
export function resolveContext(assignments: Assignment[], wanted: string | null) {
  const all = assignments.some((a) => a.branchId === null);
  const branchIds = [...new Set(assignments.filter((a) => a.branchId).map((a) => a.branchId as string))];
  if (wanted && !all && !branchIds.includes(wanted)) return null;
  const active = wanted ?? (!all && branchIds.length === 1 ? branchIds[0] : null);
  const here = assignments.filter((a) => a.branchId === null || a.branchId === active);
  const permissions = [...new Set(here.flatMap((a) => a.permissions))];
  const keys = [...new Set(here.map((a) => a.roleKey))], names = [...new Set(here.map((a) => a.roleName))];
  return { active, permissions, role: keys.join('+'), roleName: names.join('، '), reach: { all, branchIds } };
}
