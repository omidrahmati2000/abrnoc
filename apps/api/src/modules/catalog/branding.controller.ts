import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { AnyPermission, Permissions } from '../../platform/security/decorators';
import { Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { Ctx } from '../../platform/tenancy/types';
import { BrandingService } from './branding.service';
import { MediaService } from './media.service';

const Branding = z.object({
  template: z.enum(['noir', 'ivory']).optional(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'رنگ باید به شکل #RRGGBB باشد').optional(),
  logoId: z.uuid().nullable().optional(),
  tagline: z.string().trim().max(80).optional(),
  showImages: z.boolean().optional(),
});
const Upload = z.object({ kind: z.enum(['item', 'logo']), data: z.string().min(16).max(2_800_000) });

@Controller()
export class BrandingController {
  constructor(private branding: BrandingService, private media: MediaService) {}

  @Permissions('menu.branding') @Get('branding')
  get(@Cx() x: Ctx) { return this.branding.get(x); }

  @Permissions('menu.branding') @Put('branding')
  put(@Cx() x: Ctx, @Body(zp(Branding)) b: z.infer<typeof Branding>) { return this.branding.put(x, b); }

  /** Images are validated by content (magic bytes), size-limited, and stored per tenant. */
  @AnyPermission('menu.manage', 'menu.branding') @Post('media')
  upload(@Cx() x: Ctx, @Body(zp(Upload)) b: z.infer<typeof Upload>) { return this.media.upload(x, b.kind, b.data); }
}
