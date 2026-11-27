import { Injectable } from '@nestjs/common';
import { audit } from '../../platform/audit/audit';
import { conflict, fail, forbidden, notFound } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';
import { hashPassword, verifyPassword } from '../../platform/security/password';
import { RolesService } from './roles.service';

export interface AssignmentInput { roleId: string; branchId: string | null }
export interface NewUser { username: string; displayName: string; assignments: AssignmentInput[]; password: string }
export interface Invite { username: string; displayName: string; assignments: AssignmentInput[] }
export interface UserPatch { displayName?: string; assignments?: AssignmentInput[]; active?: boolean }

const ADMIN_PERMS = ['staff.manage', 'role.manage', 'settings.manage'];

interface Held { roleId: string; key: string; name: string; isSystem: boolean; branchId: string | null; permissions: string[] }

@Injectable()
export class UsersService {
  constructor(private roles: RolesService) {}

  private async held(x: Ctx, userId: string): Promise<Held[]> {
    const rows = (await x.c.query(
      `SELECT r.id, r.key, r.name, r.is_system, ur.branch_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 ORDER BY r.name, ur.branch_id NULLS FIRST`, [userId])).rows;
    const out: Held[] = [];
    for (const r of rows) out.push({ roleId: r.id, key: r.key, name: r.name, isSystem: r.is_system, branchId: r.branch_id, permissions: await this.roles.permissionsOf(x, r.id, r.key) });
    return out;
  }

  async list(x: Ctx) {
    const rows = (await x.c.query(
      `SELECT u.id, u.account_id, u.display_name, u.active, u.invited, u.created_at, identity.account_username(u.account_id) AS username
       FROM users u ORDER BY u.active DESC, u.display_name`)).rows;
    const out = [];
    for (const u of rows) {
      const hs = await this.held(x, u.id);
      // a branch-limited manager sees only people who work in their own branches
      if (!x.user.reach.all && !hs.some((h) => h.branchId && x.user.reach.branchIds.includes(h.branchId))) continue;
      // a branch-limited manager sees only the assignments inside their own branches (not where else the person works)
      const shown = x.user.reach.all ? hs : hs.filter((h) => h.branchId && x.user.reach.branchIds.includes(h.branchId));
      const first = shown[0];
      out.push({ id: u.id, username: u.username, displayName: u.display_name, active: u.active, invited: u.invited, createdAt: u.created_at,
        assignments: shown.map((h) => ({ roleId: h.roleId, role: h.key, roleName: h.name, branchId: h.branchId })),
        // single-role shorthand kept for older clients: the first assignment
        roleId: first?.roleId ?? null, role: first?.key ?? null, roleName: first?.name ?? null, branchId: first?.branchId ?? null });
    }
    return out;
  }

  /**
   * Every assignment must be allowed for THIS actor: the role exists, roles that need a branch get one, the branch exists, a branch-limited
   * actor stays inside their own branches, and nobody can hand out a role holding permissions they lack themself.
   */
  private async validate(x: Ctx, list: AssignmentInput[]) {
    if (!list.length) return fail(400, 'role_required', 'دست‌کم یک نقش لازم است');
    const seen = new Set<string>(), out: { roleId: string; branchId: string | null; key: string }[] = [];
    for (const a of list) {
      const k = `${a.roleId}:${a.branchId ?? ''}`; if (seen.has(k)) continue; seen.add(k);
      const role = await this.roles.assignable(x, a.roleId);
      if (role.requires_branch && !a.branchId) return fail(400, 'branch_required', 'برای این نقش انتخاب شعبه الزامی است');
      if (a.branchId && !(await x.c.query('SELECT 1 FROM branches WHERE id = $1', [a.branchId])).rowCount) return notFound('شعبه');
      if (!x.user.reach.all && (!a.branchId || !x.user.reach.branchIds.includes(a.branchId))) return forbidden('فقط می‌توانید برای شعبهٔ خودتان نقش بدهید');
      out.push({ roleId: a.roleId, branchId: a.branchId, key: role.key });
    }
    return out;
  }

  private async setRoles(x: Ctx, userId: string, list: { roleId: string; branchId: string | null }[]) {
    await x.c.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
    for (const a of list) await x.c.query('INSERT INTO user_roles (tenant_id, user_id, role_id, branch_id) VALUES ($1,$2,$3,$4)', [x.user.tenantId, userId, a.roleId, a.branchId]);
  }

  /** A new person: a new account with a temporary password the person must change, one membership here, and their role assignments. */
  async create(x: Ctx, b: NewUser) {
    const assignments = await this.validate(x, b.assignments);
    let accountId: string;
    try { accountId = (await x.c.query('SELECT identity.account_create($1, $2, true) AS id', [b.username, hashPassword(b.password)])).rows[0].id; }
    catch (e: any) { if (e.code === '23505') return conflict('username_taken', 'این نام کاربری قبلاً گرفته شده است؛ اگر همین شخص است، او را دعوت کنید'); throw e; }
    const r = await x.c.query('INSERT INTO users (tenant_id, account_id, display_name) VALUES ($1,$2,$3) RETURNING id', [x.user.tenantId, accountId, b.displayName]);
    await this.setRoles(x, r.rows[0].id, assignments);
    await audit(x, 'user.create', 'user', r.rows[0].id, { username: b.username, roles: assignments.map((a) => `${a.key}@${a.branchId ?? '*'}`) });
    return { id: r.rows[0].id };
  }

  /**
   * Add a person who already has an account (maybe in another restaurant). They are NOT added silently: they get an invitation they must accept,
   * and only an account whose owner has chosen their own password can be invited (otherwise whoever set the temporary password could reach this
   * restaurant's data through the person's other memberships).
   */
  async invite(x: Ctx, b: Invite) {
    const assignments = await this.validate(x, b.assignments);
    const a = (await x.c.query('SELECT * FROM identity.account_info($1)', [b.username])).rows[0];
    if (!a || !a.active) return notFound('حساب با این نام کاربری');
    if (a.must_change_password) return conflict('account_unconfirmed', 'این حساب هنوز گذرواژهٔ خودش را عوض نکرده؛ ابتدا باید وارد شود و گذرواژه را تغییر دهد');
    if ((await x.c.query('SELECT 1 FROM users WHERE account_id = $1', [a.id])).rowCount) return conflict('already_member', 'این شخص از قبل در این مجموعه هست یا دعوت‌شده است');
    const r = await x.c.query('INSERT INTO users (tenant_id, account_id, display_name, active, invited) VALUES ($1,$2,$3,false,true) RETURNING id', [x.user.tenantId, a.id, b.displayName]);
    await this.setRoles(x, r.rows[0].id, assignments);
    await audit(x, 'user.invite', 'user', r.rows[0].id, { username: a.username, roles: assignments.map((s) => `${s.key}@${s.branchId ?? '*'}`) });
    return { id: r.rows[0].id, invited: true };
  }

  /**
   * Who may be edited / deactivated / have a password reset by a staff manager:
   *  - a branch-limited manager only people who work ONLY in their own branches;
   *  - never a locked owner unless the actor holds settings.manage and role.manage (that would be account takeover);
   *  - never a person whose roles hold administrative permissions the actor lacks.
   */
  private async assertCanManage(x: Ctx, id: string) {
    const u = (await x.c.query('SELECT id FROM users WHERE id = $1', [id])).rows[0];
    if (!u) return notFound('کارمند');
    if (id === x.user.id) return;
    const hs = await this.held(x, id);
    if (!x.user.reach.all && (hs.length === 0 || hs.some((h) => !h.branchId || !x.user.reach.branchIds.includes(h.branchId)))) return forbidden('این کارمند در شعبه‌های دیگر هم نقش دارد؛ مدیریتش با مدیر مجموعه است');
    const own = new Set(x.user.permissions);
    for (const h of hs) {
      if (h.key === 'owner' && h.isSystem) { if (!own.has('settings.manage') || !own.has('role.manage')) return forbidden('مدیریت حساب مدیر برای نقش شما مجاز نیست'); continue; }
      if (h.permissions.some((p) => ADMIN_PERMS.includes(p) && !own.has(p))) return forbidden('این کارمند دسترسی مدیریتی‌ای دارد که نقش شما ندارد');
    }
  }

  async update(x: Ctx, id: string, p: UserPatch) {
    await this.assertCanManage(x, id);
    const cur = (await x.c.query('SELECT active, invited FROM users WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!cur) return notFound('کارمند');
    const before = await this.held(x, id);
    const next = p.assignments ? await this.validate(x, p.assignments) : null;
    const active = cur.invited ? false : (p.active ?? cur.active);
    const wasOwner = before.some((h) => h.key === 'owner' && h.isSystem && !h.branchId) && cur.active;
    const staysOwner = next ? next.some((a) => a.key === 'owner') : true;
    // never leave a restaurant without an active owner, and never let an owner lock themself out
    if (wasOwner && (!staysOwner || !active)) {
      // two owners removing each other at the same moment must not both succeed: serialise the "last owner" decision per restaurant
      await x.c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [x.user.tenantId + '|owners']);
      if (id === x.user.id) return conflict('self_lockout', 'نمی‌توانید نقش یا فعال‌بودن حساب خودتان را کم کنید');
      const others = (await x.c.query(
        `SELECT count(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
         WHERE r.key = 'owner' AND r.is_system AND ur.branch_id IS NULL AND u.active AND u.id <> $1`, [id])).rows[0].n;
      if (others < 1) return conflict('last_owner', 'رستوران باید دست‌کم یک مدیر فعال داشته باشد');
    }
    await x.c.query('UPDATE users SET display_name = coalesce($2, display_name), active = $3 WHERE id = $1', [id, p.displayName ?? null, active]);
    if (next) await this.setRoles(x, id, next);
    // changing who they are or whether they may sign in ends their sessions here (permission edits of a role apply on the next request anyway)
    if (p.active === false || next) await x.c.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    await audit(x, p.active === false ? 'user.deactivate' : 'user.update', 'user', id, { displayName: p.displayName, active: p.active,
      roles: next?.map((a) => `${a.key}@${a.branchId ?? '*'}`), previous: before.map((h) => `${h.key}@${h.branchId ?? '*'}`) });
    return { ok: true };
  }

  async resetPassword(x: Ctx, id: string, password: string) {
    await this.assertCanManage(x, id);
    const u = (await x.c.query('SELECT account_id FROM users WHERE id = $1', [id])).rows[0];
    // the password belongs to the PERSON: if they work for more than one restaurant, resetting it here would let this restaurant into the others
    if (u && id !== x.user.id && (await x.c.query('SELECT identity.account_membership_count($1) AS n', [u.account_id])).rows[0].n > 1)
      return forbidden('این شخص در چند مجموعه عضو است؛ فقط خودش می‌تواند گذرواژه‌اش را عوض کند');
    await x.c.query('SELECT identity.account_set_password($1, $2, true)', [u.account_id, hashPassword(password)]);
    await x.c.query('SELECT identity.account_revoke_sessions($1, NULL)', [u.account_id]);                 // the password belongs to the person: end their sessions everywhere
    await audit(x, 'user.password_reset', 'user', id, {});
    return { ok: true };
  }

  /** Self-service. Other devices (in every restaurant) are signed out; the current session stays. */
  async changeOwnPassword(x: Ctx, currentTokenHash: string, current: string, next: string) {
    const hash = (await x.c.query('SELECT identity.account_get_hash($1) AS h', [x.user.accountId])).rows[0]?.h;
    if (!hash || !verifyPassword(current, hash)) return forbidden('گذرواژهٔ فعلی نادرست است');
    await x.c.query('SELECT identity.account_set_password($1, $2, false)', [x.user.accountId, hashPassword(next)]);
    await x.c.query('SELECT identity.account_revoke_sessions($1, $2)', [x.user.accountId, currentTokenHash]);
    await audit(x, 'user.password_change', 'user', x.user.id, {});
    return { ok: true };
  }
}
