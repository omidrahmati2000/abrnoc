import { PipeTransform, BadRequestException } from '@nestjs/common';
import type { ZodType } from 'zod';

/** Validation at the boundary: unknown keys are stripped, bad input => 400 with field paths. */
export class ZodPipe<T> implements PipeTransform {
  constructor(private schema: ZodType<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      throw new BadRequestException({
        code: 'validation_error',
        message: 'ورودی نامعتبر است',
        issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return r.data;
  }
}
export const zp = <T>(s: ZodType<T>) => new ZodPipe(s);
