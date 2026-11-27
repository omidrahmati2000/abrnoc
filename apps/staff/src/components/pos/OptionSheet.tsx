'use client';
import { useMemo, useState } from 'react';
import { ActionIcon, Badge, Button, Card, Group, NumberInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconMinus, IconPlus } from '@tabler/icons-react';
import { formatNumber, formatToman, type MenuItem } from '@narenj/contracts';
import { Sheet } from '@/components/Sheet';

export interface Picked { menuItemId: string; qty: number; note: string; variantId?: string; addons: { id: string; qty: number }[] }

/** Choose size + extras for an item that has options. The final price shown here is a preview; the server re-prices the line. */
export function OptionSheet({ item, onClose, onAdd, busy }: { item: MenuItem | null; onClose: () => void; onAdd: (p: Picked) => Promise<void> | void; busy?: boolean }) {
  return (
    <Sheet opened={!!item} onClose={onClose} title={item?.name} size="md" full={false}>
      {item && <Body key={item.id} item={item} onAdd={onAdd} busy={busy} />}
    </Sheet>
  );
}

function Body({ item, onAdd, busy }: { item: MenuItem; onAdd: (p: Picked) => Promise<void> | void; busy?: boolean }) {
  const def = item.variants.find((v) => v.isDefault) ?? item.variants[0];
  const [variantId, setVariantId] = useState<string | undefined>(def?.id);
  const [addons, setAddons] = useState<Record<string, number>>({});
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const variant = item.variants.find((v) => v.id === variantId);
  const unit = useMemo(() => Math.max(0, item.price + (variant?.priceDelta ?? 0)) + item.addons.reduce((s, a) => s + a.price * (addons[a.id] ?? 0), 0), [item, variant, addons]);

  return (
    <Stack>
      {item.variants.length > 0 && (
        <div>
          <Text fw={600} mb={6}>اندازه</Text>
          <SegmentedControl fullWidth size="md" orientation={item.variants.length > 3 ? 'vertical' : 'horizontal'} value={variantId} onChange={setVariantId}
            data={item.variants.map((v) => ({ value: v.id, label: `${v.name} · ${formatNumber(Math.max(0, item.price + v.priceDelta))}` }))} />
        </div>
      )}
      {item.addons.length > 0 && (
        <div>
          <Text fw={600} mb={6}>افزودنی‌ها <Text span size="xs" c="dimmed">(اختیاری)</Text></Text>
          <Stack gap="xs">
            {item.addons.map((a) => {
              const n = addons[a.id] ?? 0;
              return (
                <Card key={a.id} withBorder padding="xs" style={{ borderColor: n ? 'var(--mantine-color-orange-6)' : undefined }}>
                  <Group justify="space-between" wrap="nowrap">
                    <div><Text fw={600} size="sm">{a.name}</Text><Text size="xs" c="dimmed">+{formatToman(a.price)}</Text></div>
                    <Group gap={6} wrap="nowrap">
                      <ActionIcon size="lg" variant="default" aria-label={`کم ${a.name}`} disabled={n === 0} onClick={() => setAddons({ ...addons, [a.id]: n - 1 })}><IconMinus size={16} /></ActionIcon>
                      <Text w={24} ta="center" fw={700}>{formatNumber(n)}</Text>
                      <ActionIcon size="lg" variant="default" aria-label={`زیاد ${a.name}`} disabled={n >= a.maxQty} onClick={() => setAddons({ ...addons, [a.id]: n + 1 })}><IconPlus size={16} /></ActionIcon>
                    </Group>
                  </Group>
                </Card>
              );
            })}
          </Stack>
        </div>
      )}
      <Group justify="space-between" align="flex-end">
        <div><Text fw={600} size="sm" mb={4}>تعداد</Text>
          <Group gap={6}><ActionIcon size="lg" variant="default" aria-label="کم" onClick={() => setQty(Math.max(1, qty - 1))}><IconMinus size={16} /></ActionIcon><Text w={28} ta="center" fw={700}>{formatNumber(qty)}</Text><ActionIcon size="lg" variant="default" aria-label="زیاد" onClick={() => setQty(Math.min(20, qty + 1))}><IconPlus size={16} /></ActionIcon></Group></div>
        <TextInput flex={1} size="md" placeholder="توضیح (مثلاً بدون شکر)" maxLength={120} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
      </Group>
      <Button size="lg" loading={busy} onClick={() => onAdd({ menuItemId: item.id, qty, note, variantId, addons: Object.entries(addons).filter(([, n]) => n > 0).map(([id, n]) => ({ id, qty: n })) })}>
        افزودن به سفارش · {formatToman(unit * qty)}
      </Button>
    </Stack>
  );
}
