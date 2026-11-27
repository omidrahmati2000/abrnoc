import type { Ctx } from '../../platform/tenancy/types';
import type { NotifyEvent } from './rules';

/**
 * What other contexts say to the notification engine: "this happened" (with the facts, so notifications never reads their tables).
 * Rules, thresholds and recipients are the restaurant's; the caller does not know who gets told.
 */
export abstract class NotifyPort {
  abstract emit(x: Pick<Ctx, 'c' | 'user'>, e: NotifyEvent): Promise<void>;
}
