import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { audit } from '../../platform/audit/audit';
import { conflict, fail, forbidden, notFound } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';

export interface RoleInput { name: string; description: string; permissions: string[]; requiresBranch: boolean }

/** RBAC administration. Rule that prevents privilege escalation: nobody can grant or assign what they do not hold themself. */
@Injectable()
export class RolesService {
  async catalog(x: Ctx) {
    return (await x.c.query('SELECT code, module, description FROM permissions ORDER BY module, code')).rows;
  }

  async permissionsOf(x: Ctx, roleId: string, key: string): Promise<string[]> {
    if (key === 'owner') return (await x.c.query('SELECT code FROM permissions ORDER BY code')).rows.map((r) => r.code);
    return (await x.c.query('SELECT permission_code FROM role_permissions WHERE role_id = $1 ORDER BY 1', [roleId])).rows.map((r) => r.permission_code);
  }

  async list(x: Ctx) {
    const roles = (await x.c.query(
      `SELECT r.id, r.key, r.name, r.description, r.is_system, r.requires_branch,
              (SELECT count(DISTINCT ur.user_id)::int FROM user_roles ur WHERE ur.role_id = r.id) AS users
       FROM roles r ORDER BY (r.key = 'owner') DESC, r.is_system DESC, r.name`)).rows;
    const out = [];
    for (const r of roles) out.push({ id: r.id, key: r.key, name: r.name, description: r.description, isSystem: r.is_system, requiresBranch: r.requires_branch,
      users: r.users, locked: r.key === 'owner' && r.is_system, permissions: await this.permissionsOf(x, r.id, r.key) });
    return out;
  }

  /** A role may be assigned only if every permission in it is held by the assigner. */
  async assignable(x: Ctx, roleId: string) {
    const role = (await x.c.query('SELECT id, key, name, requires_branch FROM roles WHERE id = $1', [roleId])).rows[0];
    if (!role) return notFound('نقش');
    const perms = await this.permissionsOf(x, role.id, role.key);
    if (perms.some((p) => !x.user.permissions.includes(p))) return forbidden('نمی‌توانید نقشی بدهید که دسترسی‌های آن بیشتر از دسترسی‌های خودتان است');
    return role as { id: string; key: string; name: string; requires_branch: boolean };
  }

  private async validate(x: Ctx, permissions: string[]) {
    const known = new Set((await x.c.query('SELECT code FROM permissions')).rows.map((r) => r.code));
    if (permissions.some((p) => !known.has(p))) return fail(400, 'unknown_permission', 'دسترسی نامعتبر');
    return permissions;
  }
  private assertHeld(x: Ctx, permissions: string[]) {
    const extra = permissions.filter((p) => !x.user.permissions.includes(p));
    if (extra.length) return forbidden(`نمی‌توانید دسترسی‌ای بدهید که خودتان ندارید: ${extra.join('، ')}`);
  }

  async create(x: Ctx, b: RoleInput) {
    const perms = [...new Set(await this.validate(x, b.permissions))];
    this.assertHeld(x, perms);
    const r = await x.c.query(
      `INSERT INTO roles (tenant_id, key, name, description, requires_branch) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [x.user.tenantId, 'custom_' + randomBytes(5).toString('hex'), b.name, b.description, b.requiresBranch]);
    for (const p of perms) await x.c.query('INSERT INTO role_permissions (tenant_id, role_id, permission_code) VALUES ($1,$2,$3)', [x.user.tenantId, r.rows[0].id, p]);
    await audit(x, 'role.create', 'role', r.rows[0].id, { name: b.name, permissions: perms });
    return { id: r.rows[0].id };
  }

  async update(x: Ctx, id: string, b: Partial<RoleInput>) {
    const role = (await x.c.query('SELECT id, key, is_system FROM roles WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!role) return notFound('نقش');
    if (role.key === 'owner' && role.is_system) return forbidden('نقش مدیر ثابت است و همیشه همهٔ دسترسی‌ها را دارد');
    if (b.permissions) {
      const next = [...new Set(await this.validate(x, b.permissions))];
      const before = new Set(await this.permissionsOf(x, id, role.key));
      this.assertHeld(x, next.filter((p) => !before.has(p))); // only NEWLY granted permissions must be held by the editor
      await x.c.query('DELETE FROM role_permissions WHERE role_id = $1', [id]);
      for (const p of next) await x.c.query('INSERT INTO role_permissions (tenant_id, role_id, permission_code) VALUES ($1,$2,$3)', [x.user.tenantId, id, p]);
      await audit(x, 'role.permissions', 'role', id, { added: next.filter((p) => !before.has(p)), removed: [...before].filter((p) => !next.includes(p)) });
    }
    if (b.name !== undefined || b.description !== undefined || b.requiresBranch !== undefined) {
      await x.c.query('UPDATE roles SET name = coalesce($2,name), description = coalesce($3,description), requires_branch = coalesce($4,requires_branch) WHERE id = $1', [id, b.name ?? null, b.description ?? null, b.requiresBranch ?? null]);
      await audit(x, 'role.update', 'role', id, { name: b.name, requiresBranch: b.requiresBranch });
    }
    return { ok: true };
  }

  async remove(x: Ctx, id: string) {
    const role = (await x.c.query('SELECT id, is_system FROM roles WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!role) return notFound('نقش');
    if (role.is_system) return forbidden('نقش‌های پایه حذف نمی‌شوند');
    const used = (await x.c.query('SELECT count(DISTINCT user_id)::int AS n FROM user_roles WHERE role_id = $1', [id])).rows[0].n;
    if (used) return conflict('role_in_use', `${used} کارمند هنوز این نقش را دارند؛ ابتدا نقش آن‌ها را عوض کنید`);
    await x.c.query('DELETE FROM roles WHERE id = $1', [id]);
    await audit(x, 'role.delete', 'role', id, {});
    return { ok: true };
  }
}
