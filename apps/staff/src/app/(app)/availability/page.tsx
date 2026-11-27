'use client';
import { Badge, Card, Group, Stack, Switch, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { formatToman } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useMenu } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { toastError } from '@/lib/notify';

/** Shared, branch-wide switch (cashier / manager): sold out for everyone, on the POS and on the customers' QR menu. Prices are not editable here. */
export default function AvailabilityPage() {
  const { data } = useMenu();
  const { branchName } = useSession();
  const qc = useQueryClient();
  async function set(id: string, available: boolean) {
    try { await api(`/menu/branch-items/${id}`, { method: 'PUT', body: { available } }); qc.invalidateQueries({ queryKey: ['menu'] }); } catch (e) { toastError(e); }
  }
  return (
    <Stack>
      <Title order={3}>موجود / ناموجود — شعبهٔ {branchName}</Title>
      <Text size="sm" c="dimmed">تغییر اینجا برای همهٔ همکاران و منوی QR مشتری فوراً اعمال می‌شود. قیمت‌ها از اینجا قابل تغییر نیست.</Text>
      {data?.categories.map((c) => (
        <Stack key={c.id} gap="xs">
          <Text fw={700}>{c.name}</Text>
          {data.items.filter((i) => i.categoryId === c.id && i.active).map((i) => (
            <Card key={i.id} withBorder padding="sm">
              <Group justify="space-between" wrap="nowrap">
                <div><Text fw={600}>{i.name}</Text><Text size="xs" c="dimmed">{formatToman(i.price)}</Text></div>
                <Group gap="sm" wrap="nowrap">{!i.available && <Badge color="red" variant="light">ناموجود</Badge>}<Switch size="lg" checked={i.available} onChange={(e) => set(i.id, e.currentTarget.checked)} aria-label={`موجود بودن ${i.name}`} /></Group>
              </Group>
            </Card>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}
