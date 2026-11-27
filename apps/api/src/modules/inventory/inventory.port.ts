import type { BranchCtx } from '../../platform/tenancy/types';

export interface StockWarning { ingredient: string; unit: string; balance: number }

/**
 * Inventory's public API for other bounded contexts. Ordering knows nothing about recipes or ledgers:
 * it says "this line was sent" / "this line was cancelled" and inventory decides what that means for stock.
 * When inventory becomes a service, these calls become consumers of the outbox events `order.line_sent` / `order.line_cancelled`.
 */
/** What caused a consumption, kept on the ledger row so per-material reports stay readable after the menu changes. */
export interface ConsumeRef { orderId: string; orderNumber: number; itemName: string; variantName: string; addons: string[] }

export abstract class InventoryPort {
  /** Draw down stock for one sent order line, exactly once per (source, ingredient). Returns negative-balance warnings. */
  abstract consume(x: BranchCtx, a: { sourceId: string; sourceLabel: string; menuItemId: string; qty: number; recipeFactor?: number; variantId?: string | null; addons?: { addonId: string; qty: number }[]; ref?: ConsumeRef }): Promise<StockWarning[]>;
  /**
   * Take the ingredient locks for several lines at once, in one globally sorted order. Callers that send many lines in one
   * transaction MUST call this first (after locking their own rows): acquiring ingredient locks line by line lets two
   * transactions on different tables that share ingredients deadlock.
   */
  abstract lockIngredients(x: BranchCtx, lines: { menuItemId: string; variantId?: string | null; addonIds: string[] }[]): Promise<void>;
  /** Return exactly what `consume` took for that source (idempotent). */
  abstract reverse(x: BranchCtx, a: { sourceId: string; sourceLabel: string }): Promise<void>;
}
