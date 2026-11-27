'use client';
import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Indicator, Stack, Text } from '@mantine/core';
import { IconBell } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { formatDateTime, type AppNotification } from '@narenj/contracts';
import { api } from '@/lib/api';
import { usePoll } from '@/lib/realtime';
import { Sheet } from '@/components/Sheet';

const COLOR = { info: 'blue', warn: 'orange', critical: 'red' } as const;
const LABEL = { info: 'اطلاع', warn: 'هشدار', critical: 'مهم' } as const;

/** Where an alert should take the person: shortages go to the warehouse, order/cash alerts to the reports. */
const target = (n: AppNotification) => (n.rule.startsWith('stock.') ? (n.ref.ingredientId ? `/stock/${n.ref.ingredientId}` : '/stock') : n.rule === 'cash.mismatch' ? '/dashboard' : '/pos');

/** The inbox: a bell with the number of unread messages. New ones arrive live over the WebSocket; the list is each person's own. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  const every = usePoll(30_000);
  const count = useQuery({ queryKey: ['notifications', 'count'], queryFn: () => api<{ count: number }>('/notifications/unread-count'), refetchInterval: every });
  const list = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => api<AppNotification[]>('/notifications?limit=40'), enabled: open, refetchInterval: open ? every : false });
  const read = useMutation({
    mutationFn: (b: { ids?: string[]; all?: boolean }) => api('/notifications/read', { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = count.data?.count ?? 0;
  return (
    <>
      <Indicator label={unread > 9 ? '۹+' : unread} disabled={unread === 0} size={18} color="red" offset={4} processing={unread > 0}>
        <ActionIcon variant="default" size="lg" aria-label={unread ? `اعلان‌ها، ${unread} خوانده‌نشده` : 'اعلان‌ها'} onClick={() => setOpen(true)}><IconBell size={20} /></ActionIcon>
      </Indicator>
      <Sheet opened={open} onClose={() => setOpen(false)} title="اعلان‌ها" size="md">
        <Stack gap="xs">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">{unread ? `${unread} خوانده‌نشده` : 'همه خوانده شده‌اند'}</Text>
            <Button size="compact-sm" variant="subtle" disabled={!unread} onClick={() => read.mutate({ all: true })}>همه را خوانده کن</Button>
          </Group>
          {list.isLoading && <Text c="dimmed" ta="center" py="md">در حال بارگذاری…</Text>}
          {list.data?.length === 0 && <Text c="dimmed" ta="center" py="lg">هنوز اعلانی ندارید. کمبود موجودی و رویدادهای مهم اینجا می‌آید.</Text>}
          {list.data?.map((n) => (
            <Stack key={n.id} gap={2} py={8} style={{ borderTop: '1px solid var(--mantine-color-default-border)', opacity: n.read ? 0.65 : 1 }}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Text fw={n.read ? 500 : 700} size="sm">{n.title}</Text>
                <Badge color={COLOR[n.severity]} variant={n.read ? 'light' : 'filled'} size="sm">{LABEL[n.severity]}</Badge>
              </Group>
              {n.body && <Text size="xs" c="dimmed">{n.body}</Text>}
              <Group justify="space-between">
                <Text size="xs" c="dimmed">{formatDateTime(n.at)}{n.branch ? ` · ${n.branch}` : ''}</Text>
                <Group gap={4}>
                  <Button size="compact-xs" variant="subtle" onClick={() => { if (!n.read) read.mutate({ ids: [n.id] }); setOpen(false); router.push(target(n)); }}>مشاهده</Button>
                  {!n.read && <Button size="compact-xs" variant="subtle" color="gray" onClick={() => read.mutate({ ids: [n.id] })}>خوانده شد</Button>}
                </Group>
              </Group>
            </Stack>
          ))}
        </Stack>
      </Sheet>
    </>
  );
}
