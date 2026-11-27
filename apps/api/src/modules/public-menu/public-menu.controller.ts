import { Controller, Get, Inject, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { DbService } from '../../platform/database/db.service';
import { Public } from '../../platform/security/decorators';
import { zp } from '../../platform/http/zod.pipe';
import { notFound } from '../../platform/http/errors';
import { loadConfig } from '../../platform/config/config';
import { MEDIA_STORE, type MediaStore } from '../../platform/storage/media-store';

/** Unauthenticated, read-only. Goes through a SECURITY DEFINER function so it exposes only the public menu fields. */
@Controller('public')
export class PublicMenuController {
  constructor(private db: DbService, @Inject(MEDIA_STORE) private store: MediaStore) {}

  /**
   * The public menu is read-mostly and identical for every guest, but building it costs ~15 ms of database time (found by the k6
   * load test). A short in-process cache with single-flight turns thousands of guest reads into one query per token per TTL.
   * Trade-off: a price/availability change reaches guests within MENU_CACHE_TTL_MS (default 10 s); a suspended tenant disappears within the same window.
   */
  private cache = new Map<string, { at: number; value: unknown; pending?: Promise<unknown> }>();
  private ttl = () => Number(process.env.MENU_CACHE_TTL_MS ?? 10_000);
  private static MAX_ENTRIES = 5_000;                              // tokens are unguessable, but never let a scanner grow memory

  private async cachedMenu(token: string) {
    const hit = this.cache.get(token);
    const now = Date.now();
    if (hit && now - hit.at < this.ttl()) return hit.value;
    if (hit?.pending) return hit.pending;                          // coalesce concurrent misses into one query
    const pending = this.db.pool.query('SELECT catalog.public_menu($1) AS m, catalog.public_attributes($1) AS a, inventory.public_ingredients($1) AS g', [token]).then(({ rows }) => {
      const value = rows[0]?.m ?? null;
      // the restaurant's own attributes (and prep time) ride along with each item; only the ones it chose to show customers
      if (value && rows[0].a) {
        const a = rows[0].a as { defs: unknown[]; items: Record<string, { attrs: Record<string, unknown>; prep: number | null }> };
        value.attributeDefs = a.defs;
        for (const c of value.categories ?? []) for (const it of c.items ?? []) {
          const x = a.items[it.id];
          if (x && Object.keys(x.attrs).length) it.attributes = x.attrs;
          if (x?.prep != null && it.details) it.details = { ...it.details, prepMin: x.prep };
        }
      }
      // a dish set to "ingredients from the recipe" lists the recipe lines the owner marked visible (nothing when none is); the others keep their own typed list
      if (value && rows[0].g) {
        const g = rows[0].g as Record<string, string[]>;
        for (const c of value.categories ?? []) for (const it of c.items ?? []) if (it.details?.ingredientsMode === 'recipe') it.details = { ...it.details, ingredients: g[it.id] ?? [] };
      }
      if (value) {
        if (this.cache.size >= PublicMenuController.MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
        this.cache.set(token, { at: Date.now(), value });
      } else this.cache.delete(token);
      return value;
    }, (e) => { this.cache.delete(token); throw e; });
    this.cache.set(token, { at: hit?.at ?? 0, value: hit?.value, pending });
    return pending;
  }

  @Public() @Get('menu/:token')
  async menu(@Param('token', zp(z.string().regex(/^[A-Za-z0-9_-]{16,64}$/))) token: string, @Res({ passthrough: true }) res: Response) {
    const m = await this.cachedMenu(token);
    if (!m) return notFound('منو');
    res.set('Cache-Control', 'public, max-age=10');
    return m;
  }

  /** Public, cacheable image bytes. Only media referenced by the live menu is returned (unreferenced uploads 404). */
  @Public() @Get('media/:id')
  async media(@Param('id', zp(z.uuid())) id: string, @Res({ passthrough: true }) res: Response) {
    const { rows } = await this.db.pool.query('SELECT * FROM catalog.public_media($1)', [id]);
    if (!rows[0]) return notFound('تصویر');
    const bytes = rows[0].storage_key ? await this.store.get(rows[0].storage_key) : rows[0].bytes;   // bytes: legacy rows not yet offloaded
    if (!bytes) return notFound('تصویر');
    res.set({ 'Content-Type': rows[0].content_type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    return new StreamableFile(bytes);
  }

  /** Tells the login screens whether to show the demo-account helper (only on deliberately public demo stacks). */
  @Public() @Get('config')
  config() { return { demoHints: loadConfig().DEMO_HINTS === 'true' }; }

  @Public() @Get('health')
  async health() {
    await this.db.pool.query('SELECT 1');
    return { ok: true };
  }
}
