import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { audit } from '../../platform/audit/audit';
import { conflict, fail, notFound } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';

const MAX_BRANCHES = 50;

/**
 * Branches of ONE restaurant, managed by whoever holds `branch.manage` (the owner). A new branch starts empty: it shares the menu and recipes, but has its own
 * orders, order numbers, stock and QR link; the storekeeper counts its first stock and the owner gives it staff from the staff screen.
 */
@Injectable()
export class BranchesService {
  /** A person limited to some branches (a branch manager given `branch.manage`) manages only those; adding a branch is for whoever reaches them all. */
  private reach(x: Ctx, id: string) { return x.user.reach.all || x.user.reach.branchIds.includes(id); }

  async list(x: Ctx) {
    const { rows } = await x.c.query(
      `SELECT b.id, b.name, b.qr_token, b.created_at,
              (SELECT count(DISTINCT ur.user_id)::int FROM user_roles ur JOIN users u ON u.id = ur.user_id AND u.active WHERE ur.branch_id = b.id) AS staff
       FROM branches b ORDER BY b.created_at, b.name, b.id`);
    return rows.filter((r) => this.reach(x, r.id)).map((r) => ({ id: r.id, name: r.name, qrToken: r.qr_token, createdAt: r.created_at, staff: r.staff }));
  }

  async create(x: Ctx, b: { name: string }) {
    if (!x.user.reach.all) return fail(403, 'forbidden', 'فقط مدیر مجموعه شعبهٔ تازه می‌سازد');
    const n = (await x.c.query('SELECT count(*)::int AS n FROM branches')).rows[0].n;
    if (n >= MAX_BRANCHES) return conflict('too_many_branches', `حداکثر ${MAX_BRANCHES} شعبه برای هر مجموعه پذیرفته می‌شود`);
    try {
      const r = await x.c.query('INSERT INTO branches (tenant_id, name, qr_token) VALUES ($1, $2, $3) RETURNING id, name, qr_token, created_at', [x.user.tenantId, b.name, randomBytes(18).toString('base64url')]);
      await audit(x, 'branch.create', 'branch', r.rows[0].id, { name: b.name });
      return { id: r.rows[0].id, name: r.rows[0].name, qrToken: r.rows[0].qr_token, createdAt: r.rows[0].created_at, staff: 0 };
    } catch (e: any) { if (e.code === '23505') return conflict('duplicate_branch', 'شعبه‌ای با این نام قبلاً ثبت شده است'); throw e; }
  }

  async rename(x: Ctx, id: string, b: { name: string }) {
    if (!this.reach(x, id)) return notFound('شعبه');
    try {
      const r = await x.c.query('UPDATE branches SET name = $2 WHERE id = $1 RETURNING id', [id, b.name]);
      if (!r.rowCount) return notFound('شعبه');
    } catch (e: any) { if (e.code === '23505') return conflict('duplicate_branch', 'شعبه‌ای با این نام قبلاً ثبت شده است'); throw e; }
    await audit(x, 'branch.rename', 'branch', id, { name: b.name });
    return { ok: true };
  }
}
