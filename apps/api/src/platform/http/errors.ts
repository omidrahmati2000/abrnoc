import { HttpException } from '@nestjs/common';
export const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): never => {
  throw new HttpException({ code, message, ...extra }, status);
};
export const notFound = (what = 'مورد') => fail(404, 'not_found', `${what} پیدا نشد`);
export const forbidden = (message = 'دسترسی مجاز نیست') => fail(403, 'forbidden', message);
export const conflict = (code: string, message: string, extra: Record<string, unknown> = {}) => fail(409, code, message, extra);
