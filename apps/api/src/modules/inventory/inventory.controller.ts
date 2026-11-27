import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AnyPermission, Permissions } from '../../platform/security/decorators';
import { BranchCx, Cx } from '../../platform/tenancy/context';
import { zp } from '../../platform/http/zod.pipe';
import type { BranchCtx, Ctx } from '../../platform/tenancy/types';
import { InventoryService } from './inventory.service';

const Movement = z.object({
  ingredientId: z.uuid(),
  kind: z.enum(['receipt', 'waste', 'adjustment']),
  qty: z.number().min(0).max(1_000_000),
  reason: z.string().trim().max(200).default(''),
  clientKey: z.string().min(8).max(64).optional(),
}).refine((m) => m.kind === 'adjustment' || m.qty > 0, { message: 'مقدار باید بیشتر از صفر باشد', path: ['qty'] });
const History = z.object({ ingredientId: z.uuid().optional(), kind: z.enum(['receipt', 'consumption', 'waste', 'adjustment', 'reversal']).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(), before: z.iso.datetime({ offset: true }).optional(), beforeId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(50) });
const Ingredient = z.object({ name: z.string().trim().min(1).max(60), unit: z.enum(['g', 'ml', 'pcs']), parLevel: z.number().min(0).default(0) });
const IngredientPatch = z.object({ name: z.string().trim().min(1).max(60).optional(), unit: z.enum(['g', 'ml', 'pcs']).optional(), parLevel: z.number().min(0).optional(), active: z.boolean().optional() });
const Insights = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
const Recipe = z.object({
  lines: z.array(z.object({ ingredientId: z.uuid(), qty: z.number().min(0.001).max(1_000_000), showToCustomer: z.boolean().default(true) })).max(30)
    .refine((l) => new Set(l.map((x) => x.ingredientId)).size === l.length, { message: 'ماده تکراری' }),
});
const VariantRecipe = z.object({
  lines: z.array(z.object({ ingredientId: z.uuid(), qty: z.number().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, { message: 'مقدار صفر بی‌اثر است' }) })).max(30)
    .refine((l) => new Set(l.map((x) => x.ingredientId)).size === l.length, { message: 'ماده تکراری' }),
});
const uid = zp(z.uuid());

@Controller()
export class InventoryController {
  constructor(private svc: InventoryService) {}

  @Permissions('stock.view') @Get('stock')
  balances(@BranchCx() x: BranchCtx) { return this.svc.balances(x); }

  @AnyPermission('stock.receive', 'stock.waste', 'stock.adjust') @Post('stock/movements')
  record(@BranchCx() x: BranchCtx, @Body(zp(Movement)) b: z.infer<typeof Movement>) { return this.svc.record(x, b); }

  @Permissions('stock.history') @Get('stock/movements')
  history(@BranchCx() x: BranchCtx, @Query(zp(History)) q: z.infer<typeof History>) { return this.svc.history(x, q.ingredientId, q.limit, { kind: q.kind, from: q.from, to: q.to, before: q.before, beforeId: q.beforeId }); }

  @AnyPermission('stock.view', 'recipe.manage') @Get('ingredients')
  ingredients(@Cx() x: Ctx) { return this.svc.ingredients(x); }

  @Permissions('ingredient.manage') @Post('ingredients')
  newIngredient(@Cx() x: Ctx, @Body(zp(Ingredient)) b: z.infer<typeof Ingredient>) { return this.svc.createIngredient(x, b); }

  // Recipes keep their original URLs (they are edited from the menu screen) but are owned by inventory.
  @Permissions('ingredient.manage') @Patch('ingredients/:id')
  patchIngredient(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(IngredientPatch)) b: z.infer<typeof IngredientPatch>) { return this.svc.updateIngredient(x, id, b); }

  @Permissions('stock.history') @Get('stock/ingredients/:id/insights')
  insights(@BranchCx() x: BranchCtx, @Param('id', uid) id: string, @Query(zp(Insights)) q: z.infer<typeof Insights>) { return this.svc.insights(x, id, q.days); }

  @Permissions('recipe.manage') @Get('recipes/summary')
  recipeSummary(@Cx() x: Ctx) { return this.svc.recipeSummary(x); }

  @Permissions('recipe.manage') @Get('menu/items/:id/recipe')
  recipe(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.getRecipe(x, id); }

  @Permissions('recipe.manage') @Get('menu/addons/:id/recipe')
  addonRecipe(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.getAddonRecipe(x, id); }

  @Permissions('recipe.manage') @Put('menu/addons/:id/recipe')
  setAddonRecipe(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Recipe)) b: z.infer<typeof Recipe>) { return this.svc.setAddonRecipe(x, id, b.lines); }

  @Permissions('recipe.manage') @Get('menu/variants/:id/recipe')
  variantRecipe(@Cx() x: Ctx, @Param('id', uid) id: string) { return this.svc.getVariantRecipe(x, id); }

  @Permissions('recipe.manage') @Put('menu/variants/:id/recipe')
  setVariantRecipe(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(VariantRecipe)) b: z.infer<typeof VariantRecipe>) { return this.svc.setVariantRecipe(x, id, b.lines); }

  @Permissions('recipe.manage') @Put('menu/items/:id/recipe')
  setRecipe(@Cx() x: Ctx, @Param('id', uid) id: string, @Body(zp(Recipe)) b: z.infer<typeof Recipe>) { return this.svc.setRecipe(x, id, b.lines); }
}
