import { notifications } from '@mantine/notifications';
import { HttpError } from './api';
export const toastOk = (message: string) => notifications.show({ message, color: 'teal', autoClose: 2500 });
export const toastError = (e: unknown) => notifications.show({ title: 'خطا', message: e instanceof HttpError ? e.message : 'خطا در انجام عملیات', color: 'red' });
