import { Injectable } from '@nestjs/common';
import type { Ctx } from '../tenancy/types';

export interface TenantSettings {
  cashierMaxDiscountPercent: number;
  allowNegativeStock: boolean;
  features: Record<string, boolean>;
  timezone: string;
  currency: string;
}

/** Per-restaurant policy (decided by the owner, not by code). New policies = new columns/keys, not new deploys. */
@Injectable()
export class TenantSettingsService {
  async get(x: Pick<Ctx, 'c'>): Promise<TenantSettings> {
    const r = (await x.c.query('SELECT * FROM tenant_settings')).rows[0]; // RLS: exactly the caller's row
    return {
      cashierMaxDiscountPercent: r?.cashier_max_discount_percent ?? 10,
      allowNegativeStock: r?.allow_negative_stock ?? true,
      features: r?.features ?? {},
      timezone: r?.timezone ?? 'Asia/Tehran',
      currency: r?.currency ?? 'IRT',
    };
  }
}
