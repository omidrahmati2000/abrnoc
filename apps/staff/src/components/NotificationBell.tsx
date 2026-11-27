'use client';
import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Indicator, Stack, Text } from '@mantine/core';
import { IconBell } from '@tabler/icons-react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { formatDateTime, type AppNotification } from '@narenj/contracts';
import { api } from '@/lib/api';
import { usePoll } from '@/lib/realtime';
import { Sheet } from '@/components/Sheet';
import { InfiniteSentinel } from '@/components/InfiniteSentinel';
import { usePush } from '@/lib/push';
import { toastError, toastOk } from '@/lib/notify';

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
  const PAGE = 20;
  // the inbox is read a page at a time as the person scrolls; only the first page is refreshed while it is open
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list'], enabled: open, staleTime: 15_000,
    initialPageParam: null as { at: string; id: string } | null,
    queryFn: ({ pageParam }) => api<AppNotification[]>(`/notifications?limit=${PAGE}${pageParam ? `&before=${encodeURIComponent(pageParam.at)}&beforeId=${pageParam.id}` : ''}`),
    getNextPageParam: (last) => (last.length === PAGE ? { at: last[last.length - 1].at, id: last[last.length - 1].id } : undefined),
  });
  const items = list.data?.pages.flat() ?? [];
  const read = useMutation({
    mutationFn: (b: { ids?: string[]; all?: boolean }) => api('/notifications/read', { body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = count.data?.count ?? 0;
  const push = usePush();
  return (
    <>
      <Indicator label={unread > 9 ? '۹+' : unread} disabled={unread === 0} size={18} color="red" offset={4} processing={unread > 0}>
        <ActionIcon variant="default" size="lg" aria-label={unread ? `اعلان‌ها، ${unread} خوانده‌نشده` : 'اعلان‌ها'} onClick={() => setOpen(true)}><IconBell size={20} /></ActionIcon>
      </Indicator>
      <Sheet opened={open} onClose={() => setOpen(false)} title="اعلان‌ها" size="md">
        <Stack gap="xs">
          <Stack gap={4} p="sm" style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 8 }}>
            <Text size="sm" fw={600}>اعلان روی همین دستگاه</Text>
            {push.state === 'unsupported' && <Text size="xs" c="dimmed">این مرورگر اعلان پس‌زمینه را پشتیبانی نمی‌کند. روی آیفون ابتدا برنامه را به صفحهٔ اصلی اضافه کنید (iOS ۱۶٫۴ به بالا). اعلان‌ها همچنان همین‌جا در زنگ می‌آیند.</Text>}
            {push.state === 'denied' && <Text size="xs" c="dimmed">اجازهٔ اعلان در مرورگر بسته است. از تنظیمات سایت در مرورگر، اعلان را «مجاز» کنید.</Text>}
            {push.state === 'off' && <Text size="xs" c="dimmed">با روشن کردن، کمبود موجودی و رویدادهای مهم حتی وقتی برنامه بسته است روی این گوشی یا رایانه می‌آید.</Text>}
            {push.state === 'on' && <Text size="xs" c="dimmed">روشن است؛ هشدارها روی این دستگاه نمایش داده می‌شوند.</Text>}
            <Group gap="xs">
              {push.state === 'off' && <Button size="compact-sm" loading={push.busy} onClick={() => push.enable().then(() => toastOk('اعلان این دستگاه روشن شد')).catch(toastError)}>روشن کردن اعلان</Button>}
              {push.state === 'on' && <>
                <Button size="compact-sm" variant="light" onClick={() => push.test().then(() => toastOk('اعلان آزمایشی فرستاده شد؛ چند ثانیه صبر کنید')).catch(toastError)}>فرستادن اعلان آزمایشی</Button>
                <Button size="compact-sm" variant="subtle" color="gray" loading={push.busy} onClick={() => push.disable().catch(toastError)}>خاموش کردن</Button>
              </>}
            </Group>
          </Stack>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">{unread ? `${unread} خوانده‌نشده` : 'همه خوانده شده‌اند'}</Text>
            <Button size="compact-sm" variant="subtle" disabled={!unread} onClick={() => read.mutate({ all: true })}>همه را خوانده کن</Button>
          </Group>
          {list.isLoading && <Text c="dimmed" ta="center" py="md">در حال بارگذاری…</Text>}
          {list.isError && items.length === 0 && <Text c="red.7" ta="center" py="md">اعلان‌ها بارگذاری نشد؛ اتصال را بررسی کنید.</Text>}
          {!list.isLoading && !list.isError && items.length === 0 && <Text c="dimmed" ta="center" py="lg">هنوز اعلانی ندارید. کمبود موجودی و رویدادهای مهم اینجا می‌آید.</Text>}
          {items.map((n) => (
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
          <InfiniteSentinel hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} count={items.length} endText="همهٔ اعلان‌ها دیده شد" />
        </Stack>
      </Sheet>
    </>
  );
}
