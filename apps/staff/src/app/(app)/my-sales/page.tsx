'use client';
import { BarChart } from '@mantine/charts';
import { Badge, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { formatDay, formatNumber, formatTime, formatToman, type MyReport, type OrderSummary } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { DayClose } from '@/components/DayClose';

/** A cashier's own performance: only orders this account closed. Shared floor data lives elsewhere. */
export default function MySalesPage() {
  const { branchId, me } = useSession();
  const { data } = useQuery({ queryKey: ['my-report', branchId], queryFn: () => api<MyReport>('/reports/me?days=14'), refetchInterval: 30_000 });
  const closed = useQuery({ queryKey: ['orders', branchId, 'closed'], queryFn: () => api<OrderSummary[]>('/orders?status=closed&limit=40'), refetchInterval: 15_000 });
  const t = data?.totals;
  return (
    <Stack>
      <Title order={3}>فروش من — {me.user.displayName}</Title>
      <DayClose />
      <Text size="sm" c="dimmed">فقط سفارش‌هایی که با حساب شما بسته شده‌اند. ۱۴ روز اخیر.</Text>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
        <Card withBorder padding="sm"><Text size="xs" c="dimmed">فروش</Text><Text fw={800} fz={18}>{formatToman(t?.revenue ?? 0)}</Text></Card>
        <Card withBorder padding="sm"><Text size="xs" c="dimmed">سفارش بسته‌شده</Text><Text fw={800} fz={18}>{formatNumber(t?.orders ?? 0)}</Text></Card>
        <Card withBorder padding="sm"><Text size="xs" c="dimmed">میانگین هر سفارش</Text><Text fw={800} fz={18}>{formatToman(t?.avgTicket ?? 0)}</Text></Card>
        <Card withBorder padding="sm"><Text size="xs" c="dimmed">تخفیف داده‌شده · لغو</Text><Text fw={800} fz={18}>{formatToman(t?.discounts ?? 0)}</Text><Text size="xs" c="dimmed">{formatNumber(t?.cancels ?? 0)} لغو</Text></Card>
      </SimpleGrid>
      <Card withBorder padding="sm">
        <Text fw={600} mb="xs">فروش روزانهٔ من</Text>
        <BarChart h={200} dir="ltr" data={(data?.daily ?? []).map((d) => ({ روز: formatDay(d.day), فروش: d.revenue }))} dataKey="روز" series={[{ name: 'فروش', color: 'orange.6' }]} valueFormatter={(v) => formatNumber(v)} tickLine="y" />
      </Card>
      <Text fw={600}>آخرین سفارش‌های من</Text>
      <Stack gap="xs">
        {(closed.data ?? []).map((o) => (
          <Card key={o.id} withBorder padding="sm">
            <Group justify="space-between" wrap="nowrap"><Text fw={600}>{o.tableLabel ? `میز ${o.tableLabel}` : o.service === 'takeaway' ? 'بیرون‌بر' : '—'} <Text span c="dimmed" size="xs">#{formatNumber(o.number)}</Text></Text><Text fw={700}>{formatToman(o.total)}</Text></Group>
            <Group gap={6} mt={2}><Badge variant="light" color="gray" size="sm">{o.closedAt ? formatTime(o.closedAt) : '—'}</Badge>{o.discountPercent > 0 && <Badge variant="light" color="orange" size="sm">تخفیف {formatNumber(o.discountPercent)}٪</Badge>}</Group>
          </Card>
        ))}
        {closed.data && closed.data.length === 0 && <Text c="dimmed" ta="center" py="md">هنوز سفارشی نبسته‌اید</Text>}
      </Stack>
    </Stack>
  );
}
