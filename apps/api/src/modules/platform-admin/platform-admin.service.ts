import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DbService } from '../../platform/database/db.service';
import { conflict, fail, notFound } from '../../platform/http/errors';
import { hashPassword } from '../../platform/security/password';

const tempPassword = () => randomBytes(9).toString('base64url');   // 12 chars, shown once to the admin, never stored in clear

/** Wraps the SECURITY DEFINER functions of migration 015. Only tenant metadata ever passes through here. */
@Injectable()
export class PlatformAdminService {
  constructor(private db: DbService) {}
  private q = (sql: string, args: unknown[]) => this.db.pool.query(sql, args);

  async tenants(q: { q?: string; status?: 'active' | 'suspended'; limit: number; offset: number }) {
    const { rows } = await this.q('SELECT * FROM platform.admin_tenants_page($1,$2,$3,$4)', [q.q?.trim() || null, q.status ?? null, q.limit, q.offset]);
    return { total: rows.length ? Number(rows[0].total) : 0, items: rows.map((t) => ({ id: t.id, slug: t.slug, name: t.name, status: t.status, createdAt: t.created_at,
      branches: Number(t.branch_count), users: Number(t.user_count), activeUsers: Number(t.active_user_count) })) };
  }

  async createTenant(adminId: string, b: { slug: string; name: string; branchName: string; ownerUsername: string; ownerDisplayName: string }) {
    const password = tempPassword();
    try {
      const { rows } = await this.q('SELECT platform.admin_tenant_create($1,$2,$3,$4,$5,$6,$7,$8) AS id',
        [adminId, b.slug, b.name, b.branchName, randomBytes(18).toString('base64url'), b.ownerUsername, b.ownerDisplayName, hashPassword(password)]);
      return { id: rows[0].id as string, owner: { username: b.ownerUsername, temporaryPassword: password } };
    } catch (e: any) {
      if (e.code === '23505') {
        if (String(e.constraint).includes('slug')) return conflict('slug_taken', 'این شناسه (slug) قبلاً استفاده شده است');
        return conflict('username_taken', 'این نام کاربری مدیر قبلاً استفاده شده است');
      }
      throw e;
    }
  }

  async setTenantStatus(adminId: string, id: string, status: 'active' | 'suspended') {
    const { rows } = await this.q('SELECT platform.admin_tenant_set_status($1,$2,$3) AS ok', [adminId, id, status]);
    if (!rows[0].ok) return notFound('مجموعه');
    return { id, status };
  }

  roles = async () => (await this.q('SELECT * FROM platform.admin_roles_list()', [])).rows;

  async admins() {
    return (await this.q('SELECT * FROM platform.admin_admins()', [])).rows.map((a) => ({ id: a.id, username: a.username, displayName: a.display_name,
      role: a.role_key, roleName: a.role_name, active: a.active, createdAt: a.created_at }));
  }

  async createAdmin(actor: string, b: { username: string; displayName: string; role: string }) {
    const password = tempPassword();
    try {
      const { rows } = await this.q('SELECT platform.admin_admin_create($1,$2,$3,$4,$5) AS id', [actor, b.username, b.displayName, hashPassword(password), b.role]);
      return { id: rows[0].id as string, username: b.username, temporaryPassword: password };
    } catch (e: any) {
      if (e.code === '23505') return conflict('username_taken', 'این نام کاربری قبلاً استفاده شده است');
      if (String(e.message).includes('bad_role')) return fail(400, 'bad_role', 'نقش نامعتبر است');
      throw e;
    }
  }

  async setAdminActive(actor: string, id: string, active: boolean) {
    if (!active && id === actor) return conflict('self_deactivate', 'نمی‌توانید حساب خودتان را غیرفعال کنید');
    try {
      const { rows } = await this.q('SELECT platform.admin_admin_set_active($1,$2,$3) AS ok', [actor, id, active]);
      if (!rows[0].ok) return notFound('ادمین');
      return { id, active };
    } catch (e: any) {
      if (String(e.message).includes('last_platform_owner')) return conflict('last_platform_owner', 'دست‌کم یک مدیر پلتفرم فعال باید بماند');
      throw e;
    }
  }
}
