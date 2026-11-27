import { CallHandler, ExecutionContext, Injectable, NestInterceptor, HttpException } from '@nestjs/common';
import { Observable, from, switchMap, mergeMap, catchError, finalize } from 'rxjs';
import { DbService } from '../database/db.service';
import { runBeforeCommit } from './hooks';

/**
 * One transaction per authenticated request, pinned to the caller's tenant (SET LOCAL app.tenant_id).
 * Commit happens before the response is written; any thrown error rolls everything back.
 * Active branch = user's fixed branch, or (for multi-branch staff) the X-Branch-Id header,
 * which is verified under RLS so a foreign branch id simply doesn't exist for the caller.
 */
@Injectable()
export class TxInterceptor implements NestInterceptor {
  constructor(private db: DbService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    if (!req.user) return next.handle();
    return from(this.db.begin(req.user.tenantId)).pipe(
      switchMap((c) => {
        req.dbc = c;
        let released = false;
        const release = () => { if (!released) { released = true; c.release(); } };
        return from(this.resolveBranch(req)).pipe(
          switchMap(() => next.handle()),
          mergeMap(async (v) => { await runBeforeCommit(c, (e) => console.error('before-commit hook failed', e)); await c.query('COMMIT'); return v; }),
          catchError(async (e) => { await c.query('ROLLBACK').catch(() => undefined); throw e; }),
          finalize(release),
        );
      }),
    );
  }

  private async resolveBranch(req: any) {
    // the guard already decided which branch this request acts in and checked the person has a role there
    const active = req.user.branchId as string | null;
    if (!active) return;
    if (!req.user.reach.branchIds.includes(active)) {            // reached only through an all-branch role: the id must exist in THIS restaurant (RLS hides foreign ones)
      const r = await req.dbc.query('SELECT 1 FROM branches WHERE id::text = $1', [active]);
      if (!r.rowCount) throw new HttpException({ code: 'not_found', message: 'شعبه پیدا نشد' }, 404);
    }
    req.branchId = active;
  }
}
