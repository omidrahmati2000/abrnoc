import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Permissions } from '../../platform/security/decorators';
import { BranchCx, Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { CatalogService } from './catalog.service';
import { NewAttr, PatchAttr } from './attributes';

export const Details = z.object({
  long: z.string().trim().max(1200).optional(),
  ingredients: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  ingredientsMode: z.enum(['manual', 'recipe']).optional(),                       // 'recipe': the dish page lists the recipe's ingredients that the owner marked visible
  allergens: z.array(z.enum(['gluten', 'dairy', 'nuts', 'egg', 'fish', 'soy', 'sesame'])).max(7).optional(),
  calories: z.number().int().min(0).max(5000).optional(),
  portion: z.string().trim().max(40).optional(),
  tags: z.array(z.enum(['spicy', 'vegetarian', 'vegan', 'chef', 'new', 'popular', 'gluten_free'])).max(6).optional(),
}).strict();
const Cat = z.object({ name: z.string().trim().min(1).max(60) });
const CatOrder = z.object({ ids: z.array(z.uuid()).max(100) });
const NewItem = z.object({
  categoryId: z.uuid(), name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''), price: z.number().int().min(0).max(100_000_000),
  prepMinutes: z.number().int().min(0).max(240).nullable().optional(),
});
const PatchItem = z.object({
  name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(300).optional(),
  price: z.number().int().min(0).max(100_000_000).optional(), active: z.boolean().optional(), categoryId: z.uuid().optional(),
  imageId: z.uuid().nullable().optional(), showDetails: z.boolean().optional(), details: Details.nullable().optional(),
  prepMinutes: z.number().int().min(0).max(240).nullable().optional(), attributes: z.record(z.string(), z.unknown()).optional(),
});
const Options = z.object({
  variants: z.array(z.object({ id: z.uuid().optional(), name: z.string().trim().min(1).max(30), priceDelta: z.number().int().min(-100_000_000).max(100_000_000), recipeFactor: z.number().min(0.01).max(20).default(1), isDefault: z.boolean().default(false) })).max(8),
  addons: z.array(z.object({ id: z.uuid().optional(), name: z.string().trim().min(1).max(40), price: z.number().int().min(0).max(100_000_000), maxQty: z.number().int().min(1).max(10).default(1) })).max(12),
});
const BranchItem = z.object({ available: z.boolean().optional(), price: z.number().int().min(0).max(100_000_000).nullable().optional() });
const uid = zp(z.uuid());

@Controller('menu')
export class CatalogController {
  constructor(private svc: CatalogService) {}

  @Permissions('menu.view') @Get()
  list(@BranchCx() x: BranchCtx) { return this.svc.list(x); }

  @Permissions('menu.view') @Get('attributes')
  attrs(@Cx() x: Ctx) { return this.svc.attributeDefs(x); }
  @Permissions('menu.view') @Get('attributes/presets')
  presets() { return this.svc.attributePresets(); }
  @Permissions('menu.manage') @Post('attributes')
  newAttr(@Cx() x: Ctx, @Body(zp(NewAttr)) b: z.infer<typeof NewAttr>) { return this.svc.createAttribute(x, b); }
  @Permissions('menu.manage') @Patch('attributes/:id')
  patchAttr(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(PatchAttr)) b: z.infer<typeof PatchAttr>) { return this.svc.patchAttribute(x, id, b); }

  @Permissions('menu.manage') @Post('categories')
  category(@Cx() x: Ctx, @Body(zp(Cat)) b: z.infer<typeof Cat>) { return this.svc.createCategory(x, b); }
  @Permissions('menu.manage') @Put('categories/order') @HttpCode(200)
  reorder(@Cx() x: Ctx, @Body(zp(CatOrder)) b: z.infer<typeof CatOrder>) { return this.svc.reorderCategories(x, b.ids); }
  @Permissions('menu.manage') @Patch('categories/:id')
  renameCategory(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Cat)) b: z.infer<typeof Cat>) { return this.svc.renameCategory(x, id, b); }
  @Permissions('menu.manage') @Delete('categories/:id') @HttpCode(200)
  deleteCategory(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.deleteCategory(x, id); }

  @Permissions('menu.manage') @Post('items')
  create(@Cx() x: Ctx, @Body(zp(NewItem)) b: z.infer<typeof NewItem>) { return this.svc.createItem(x, b); }

  @Permissions('menu.manage') @Get('items/:id/options')
  options(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.getOptions(x, id); }

  @Permissions('menu.manage') @Put('items/:id/options')
  setOptions(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Options)) b: z.infer<typeof Options>) { return this.svc.setOptions(x, id, b); }

  @Permissions('menu.manage') @Get('items/:id/price-history')
  priceHistory(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.priceHistory(x, id); }

  @Permissions('menu.manage') @Patch('items/:id')
  update(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(PatchItem)) b: z.infer<typeof PatchItem>) { return this.svc.updateItem(x, id, b); }

  @Permissions('menu.availability') @Put('branch-items/:id')
  branchItem(@BranchCx() x: BranchCtx, @Param('id', uid) id: string, @Body(zp(BranchItem)) b: z.infer<typeof BranchItem>) {
    return this.svc.setBranchItem(x, id, b);
  }
}
