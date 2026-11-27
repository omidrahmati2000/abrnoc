'use client';
import { useQuery } from '@tanstack/react-query';
import { Badge, Group, Loader, Stack, Text } from '@mantine/core';
import { formatDateTime, formatToman } from '@narenj/contracts';
import { api } from '@/lib/api';

interface Entry { id: string; scope: 'item' | 'branch' | 'size' | 'addon'; label: string; branch: string | null; oldPrice: number | null; newPrice: number | null; changedAt: string; by: string | null }

const WHAT = (e: Entry) => e.scope === 'item' ? 'قیمت پایه' : e.scope === 'branch' ? `قیمت شعبهٔ ${e.branch ?? ''}` : e.scope === 'size' ? `اندازهٔ «${e.label}» (تفاوت با قیمت آیتم)` : `افزودنی «${e.label}»`;
const money = (n: number | null, e: Entry) => n === null ? (e.scope === 'branch' ? 'قیمت پایه' : '—') : (e.scope === 'size' && n > 0 ? '+' : '') + formatToman(n);

/** Every price this item ever had, newest first. Records are never edited: a change adds a line. */
export function PriceHistory({ itemId, open }: { itemId: string; open: boolean }) {
  const q = useQuery({ queryKey: ['price-history', itemId], queryFn: () => api<Entry[]>(`/menu/items/${itemId}/price-history`), enabled: open });
  if (!open) return null;
  if (q.isLoading) return <Group gap="xs"><Loader size="xs" /><Text size="sm" c="dimmed">در حال بارگذاری…</Text></Group>;
  if (q.isError) return <Text size="sm" c="red">دریافت تاریخچه ممکن نشد.</Text>;
  const rows = q.data ?? [];
  if (!rows.length) return <Text size="sm" c="dimmed">هنوز سابقه‌ای ثبت نشده است.</Text>;
  return (
    <Stack gap={0} role="list" aria-label="تاریخچهٔ قیمت">
      {rows.map((e) => (
        <Group key={e.id} role="listitem" justify="space-between" align="flex-start" wrap="nowrap" py={8} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
          <div style={{ minWidth: 0 }}>
            <Text size="sm" fw={600}>{WHAT(e)}</Text>
            <Text size="xs" c="dimmed">{formatDateTime(e.changedAt)}{e.by ? ` · ${e.by}` : ' · سیستم'}</Text>
          </div>
          <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
            {e.oldPrice === null && e.newPrice !== null && e.scope !== 'branch' ? <Badge variant="light" color="gray">ثبت اولیه</Badge> : <Text size="sm" c="dimmed" td="line-through">{money(e.oldPrice, e)}</Text>}
            <Text size="sm" fw={700}>{money(e.newPrice, e)}</Text>
          </Group>
        </Group>
      ))}
    </Stack>
  );
}
