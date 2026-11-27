import { Injectable } from '@nestjs/common';
import { audit } from '../../platform/audit/audit';
import type { Ctx } from '../../platform/tenancy/types';
import { MediaService } from './media.service';

export interface BrandingPatch { template?: 'noir' | 'ivory'; accent?: string; logoId?: string | null; tagline?: string; showImages?: boolean }
const shape = (r: any) => ({ template: r?.template ?? 'noir', accent: r?.accent_color ?? '#c9a15a', logoId: r?.logo_id ?? null, tagline: r?.tagline ?? '', showImages: r?.show_images ?? true });

@Injectable()
export class BrandingService {
  constructor(private media: MediaService) {}

  async get(x: Ctx) { return shape((await x.c.query('SELECT * FROM menu_branding')).rows[0]); }

  async put(x: Ctx, b: BrandingPatch) {
    const old = (await x.c.query('SELECT logo_id FROM menu_branding FOR UPDATE')).rows[0];
    await x.c.query(
      `INSERT INTO menu_branding (tenant_id, template, accent_color, logo_id, tagline, show_images)
       VALUES ($1, coalesce($2,'noir'), coalesce($3,'#c9a15a'), $4, coalesce($5,''), coalesce($6,true))
       ON CONFLICT (tenant_id) DO UPDATE SET
         template = coalesce($2, menu_branding.template), accent_color = coalesce($3, menu_branding.accent_color),
         logo_id = CASE WHEN $7 THEN $4 ELSE menu_branding.logo_id END,
         tagline = coalesce($5, menu_branding.tagline), show_images = coalesce($6, menu_branding.show_images)`,
      [x.user.tenantId, b.template ?? null, b.accent ?? null, b.logoId ?? null, b.tagline ?? null, b.showImages ?? null, b.logoId !== undefined]);
    if (b.logoId !== undefined && old?.logo_id && old.logo_id !== b.logoId) await this.media.dropIfUnused(x, old.logo_id);
    await audit(x, 'branding.update', 'menu_branding', x.user.tenantId, { ...b });
    return this.get(x);
  }
}
