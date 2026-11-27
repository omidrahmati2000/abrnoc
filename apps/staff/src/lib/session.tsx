'use client';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { permissionsAt, type Me } from '@narenj/contracts';
import { api, HttpError, setActiveBranch } from './api';
import { startQueue, stopQueue } from './offline';
import { startRealtime, stopRealtime } from './realtime';
import { cached, snapClear } from './snapshot';

interface Session {
  me: Me; can: (permission: string) => boolean; permissions: string[]; branchId: string; branchName: string; setBranch: (id: string) => void; logout: () => Promise<void>;
  /** Move to another restaurant this person belongs to (a different role, different data), or answer an invitation. */
  switchRestaurant: (userId: string) => Promise<void>; answerInvitation: (userId: string, accept: boolean) => Promise<void>;
}
const Ctx = createContext<Session | null>(null);
export const useSession = () => { const s = useContext(Ctx); if (!s) throw new Error('no session'); return s; };

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: me, error } = useQuery({ queryKey: ['me'], queryFn: () => cached<Me>('me', '/auth/me'), retry: false, staleTime: 60_000 });
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => { if (me) startQueue(me.user.id); }, [me]);          // replay what this person queued while offline

  useEffect(() => { try { setChosen(localStorage.getItem('branch')); } catch { /* storage may be blocked */ } }, []);
  useEffect(() => { if (error instanceof HttpError && error.status === 401) router.replace('/login'); }, [error, router]);

  const value = useMemo<Session | null>(() => {
    if (!me) return null;
    const branch = me.branches.find((b) => b.id === chosen) ?? me.branches[0];
    if (!branch) return null;
    setActiveBranch(branch.id);
    const perms = permissionsAt(me.user.assignments, branch.id);              // roles at THIS branch (or everywhere), like the server
    return {
      me, can: (p) => perms.includes(p), permissions: perms, branchId: branch.id, branchName: branch.name,
      switchRestaurant: async (userId) => { await api('/auth/switch', { body: { userId } }); snapClear(); stopRealtime(); qc.clear(); window.location.assign('/'); },
      answerInvitation: async (userId, accept) => { await api(`/auth/invitations/${userId}/${accept ? 'accept' : 'decline'}`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['me'] }); },
      setBranch: (id) => { try { localStorage.setItem('branch', id); } catch { /* ignore */ } setActiveBranch(id); setChosen(id); qc.invalidateQueries(); },
      logout: async () => { await api('/auth/logout', { method: 'POST' }).catch(() => undefined); setActiveBranch(null); try { localStorage.removeItem('branch'); } catch { /* ignore */ } snapClear(); stopQueue(); stopRealtime(); qc.clear(); router.replace('/login'); },
    };
  }, [me, chosen, qc, router]);

  const liveBranch = value?.branchId;
  useEffect(() => { if (liveBranch) startRealtime(qc, liveBranch); }, [liveBranch, qc]);        // live updates over a WebSocket (falls back to polling by itself)
  useEffect(() => () => stopRealtime(), []);
  if (!value) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
