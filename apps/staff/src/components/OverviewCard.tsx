'use client';
import { Alert, Badge, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { formatNumber, formatToman, type Overview } from '@narenj/contracts';
import { api } from '@/lib/api';
import { usePoll } from '@/lib/realtime';

/** The owner who is not on the premises: every branch they may see on one screen, with what needs attention first. */
export function OverviewCard() {
  const every = usePoll(30_000);
  const { data, isError } = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/reports/overview?days=7'), refetchInterval: every });
  if (isError) return <Alert color="red" variant="light">نمای کلی شعبه‌ها بارگذاری نشد.</Alert>;
  if (!data) return null;
  const t = data.totals;
  return (
    <Stack gap="xs">
      <Group justify="space-between" align="flex-end">
        <Title order={4}>نمای کلی همهٔ شعبه‌ها — ۷ روز اخیر</Title>
        <Group gap={6}>
          {t.openAlerts > 0 && <Badge color="red" variant="filled">{formatNumber(t.openAlerts)} هشدار باز</Badge>}
          {t.stockOut > 0 && <Badge color="red" variant="light">{formatNumber(t.stockOut)} قلم تمام‌شده</Badge>}
          {t.stockLow > 0 && <Badge color="orange" variant="light">{formatNumber(t.stockLow)} قلم کم</Badge>}
        </Group>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: Math.min(3, Math.max(1, data.branches.length)) }} spacing="xs">
        {data.branches.map((b) => (
          <Card key={b.branchId} withBorder padding="sm">
            <Group justify="space-between"><Text fw={700}>شعبه {b.name}</Text>{b.openAlerts > 0 && <Badge color="red" variant="light" size="sm">{formatNumber(b.openAlerts)} هشدار</Badge>}</Group>
            <Text fw={800} fz={20}>{formatToman(b.net)}</Text>
            <Text size="xs" c="dimmed">{formatNumber(b.orders)} سفارش · میانگین {formatToman(b.avgTicket)} · لغو {formatNumber(b.cancelled)} · تخفیف {formatToman(b.discounts)}</Text>
            <Group gap={6} mt={6}>
              <Badge size="sm" variant="light" color={b.stockOut ? 'red' : 'gray'}>تمام‌شده {formatNumber(b.stockOut)}</Badge>
              <Badge size="sm" variant="light" color={b.stockLow ? 'orange' : 'gray'}>کم {formatNumber(b.stockLow)}</Badge>
              <Badge size="sm" variant="light" color={b.counted.yesterday ? 'teal' : 'yellow'}>{b.counted.yesterday ? 'صندوق دیروز شمرده شد' : 'صندوق دیروز شمرده نشده'}</Badge>
            </Group>
          </Card>
        ))}
      </SimpleGrid>
      {data.branches.length > 1 && <Text size="xs" c="dimmed">جمع همهٔ شعبه‌ها: {formatToman(t.net)} از {formatNumber(t.orders)} سفارش.</Text>}
    </Stack>
  );
}
