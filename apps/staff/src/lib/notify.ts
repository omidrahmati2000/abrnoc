import { notifications } from '@mantine/notifications';
import { HttpError } from './api';

export const toastOk = (message: string) => notifications.show({ message, color: 'teal', autoClose: 2500 });
export function toastError(e: unknown, fallback = 'خطا در انجام عملیات') {
  const err = e instanceof HttpError ? e : null;
  const conflict = err?.status === 409;
  notifications.show({
    title: conflict ? 'تغییر همزمان' : err?.status === 0 ? 'قطع اتصال' : 'خطا',
    message: err?.message ?? fallback,
    color: conflict ? 'orange' : 'red',
    autoClose: conflict ? 6000 : 5000,
  });
}
