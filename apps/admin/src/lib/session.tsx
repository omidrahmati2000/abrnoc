'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api, HttpError } from './api';

export interface Admin { id: string; username: string; displayName: string; role: string; roleName: string; permissions: string[] }
interface Session { admin: Admin; can: (p: string) => boolean; logout: () => Promise<void> }
const Ctx = createContext<Session | null>(null);
export const useSession = () => { const s = useContext(Ctx); if (!s) throw new Error('no session'); return s; };

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data, error, isLoading } = useQuery({ queryKey: ['admin-me'], queryFn: () => api<{ admin: Admin }>('/auth/me'), retry: false, staleTime: 30_000 });
  if (error instanceof HttpError && error.status === 401) { router.replace('/login'); return null; }
  if (isLoading || !data) return null;
  const admin = data.admin;
  const logout = async () => { await api('/auth/logout', { body: {} }).catch(() => undefined); router.replace('/login'); };
  return <Ctx.Provider value={{ admin, can: (p) => admin.permissions.includes(p), logout }}>{children}</Ctx.Provider>;
}
