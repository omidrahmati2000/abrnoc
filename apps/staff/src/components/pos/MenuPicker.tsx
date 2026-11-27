'use client';
import { useMemo, useState } from 'react';
import { Badge, Card, Group, Loader, ScrollArea, SimpleGrid, Tabs, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { formatNumber, formatToman, type MenuItem } from '@narenj/contracts';
import { useMenu } from '@/lib/hooks';

/** `counts` = how many of each item the open order already holds (shown as a badge so staff never double-add blindly). */
export function MenuPicker({ onPick, disabled, counts }: { onPick: (item: MenuItem) => void; disabled?: boolean; counts?: Record<string, number> }) {
  const { data, isLoading } = useMenu();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const items = useMemo(() => (data?.items ?? []).filter((i) => i.active), [data]);
  if (isLoading || !data) return <Loader />;
  const active = cat ?? data.categories[0]?.id;
  const shown = q.trim() ? items.filter((i) => i.name.includes(q.trim())) : items.filter((i) => i.categoryId === active);

  return (
    <div>
      <TextInput size="md" leftSection={<IconSearch size={18} />} placeholder="جستجوی غذا یا نوشیدنی…" value={q} onChange={(e) => setQ(e.currentTarget.value)} mb="xs" />
      {!q && (
        <ScrollArea type="never" mb="xs">
          <Tabs value={active} onChange={setCat} variant="pills"><Tabs.List style={{ flexWrap: 'nowrap' }}>
            {data.categories.map((c) => <Tabs.Tab key={c.id} value={c.id} style={{ whiteSpace: 'nowrap', minHeight: 40 }}>{c.name}</Tabs.Tab>)}
          </Tabs.List></Tabs>
        </ScrollArea>
      )}
      <SimpleGrid cols={{ base: 2, sm: 3, lg: 4 }} spacing="xs">
        {shown.map((i) => (
          <UnstyledButton key={i.id} disabled={disabled || !i.available} onClick={() => onPick(i)} aria-label={`افزودن ${i.name}`}>
            <Card withBorder padding="sm" h="100%" style={{ opacity: i.available ? 1 : 0.5, minHeight: 84 }}>
              <Group justify="space-between" wrap="nowrap" align="flex-start" gap={4}><Text fw={600} size="sm" lineClamp={2} mih={40}>{i.name}</Text>{!!counts?.[i.id] && <Badge size="lg" circle color="teal" aria-label={`${formatNumber(counts[i.id])} عدد در سفارش`}>{formatNumber(counts[i.id])}</Badge>}</Group>
              <Group justify="space-between" mt={4} wrap="nowrap">
                <Text size="xs" c="dimmed">{i.variants.length > 1 ? 'از ' : ''}{formatToman(Math.max(0, i.price + (i.variants.length ? Math.min(...i.variants.map((v) => v.priceDelta)) : 0)))}</Text>
                {!i.available ? <Badge size="xs" color="red" variant="light">ناموجود</Badge> : (i.variants.length > 0 || i.addons.length > 0) && <Badge size="xs" color="grape" variant="light">گزینه‌ها</Badge>}
              </Group>
            </Card>
          </UnstyledButton>
        ))}
      </SimpleGrid>
      {!shown.length && <Text c="dimmed" ta="center" py="md">موردی پیدا نشد</Text>}
    </div>
  );
}
