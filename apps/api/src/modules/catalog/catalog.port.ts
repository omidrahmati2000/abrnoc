import type { Ctx } from '../../platform/tenancy/types';

export interface VariantRef { id: string; name: string; priceDelta: number; recipeFactor: number; isDefault: boolean }
export interface AddonRef { id: string; name: string; price: number; maxQty: number }
export interface SellableItem { id: string; name: string; price: number; active: boolean; available: boolean; prepMinutes: number | null; variants: VariantRef[]; addons: AddonRef[] }

/**
 * Catalog's public API for other bounded contexts. Other modules never read catalog tables;
 * if catalog becomes its own service, only the implementation of this port changes (to an HTTP/gRPC client).
 */
export abstract class CatalogPort {
  /** Item as sellable in a branch (branch price/availability applied). Null if it does not exist for this tenant. */
  abstract findSellable(x: Pick<Ctx, 'c'>, menuItemId: string, branchId: string): Promise<SellableItem | null>;
  /** Active and currently available items of a branch. */
  abstract listSellable(x: Pick<Ctx, 'c'>, branchId: string): Promise<{ id: string; name: string }[]>;
  abstract exists(x: Pick<Ctx, 'c'>, menuItemId: string): Promise<boolean>;
  abstract addonExists(x: Pick<Ctx, 'c'>, addonId: string): Promise<boolean>;
  abstract variantExists(x: Pick<Ctx, 'c'>, variantId: string): Promise<boolean>;
}
