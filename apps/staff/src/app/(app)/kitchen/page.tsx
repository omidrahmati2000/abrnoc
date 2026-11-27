'use client';
import { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Card, Group, SegmentedControl, SimpleGrid, Stack, Text, Title, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconBan, IconCheck, IconFlame } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { formatNumber, formatTime, type KitchenLine, type LineAction } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useKitchen } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';

const COLS: { status: KitchenLine['status']; title: string; color: string }[] = [
  { status: 'sent', title: 'جدید', color: 'yellow' }, { status: 'preparing', title: 'در حال آماده‌سازی', color: 'orange' }, { status: 'ready', title: 'آماده تحویل', color: 'teal' },
];
function useNow() { const [n, setN] = useState(() => Date.now()); useEffect(() => { const t = setInterval(() => setN(Date.now()), 15_000); return () => clearInterval(t); }, []); return n; }

export default function KitchenPage() {
  const { data = [], isLoading } = useKitchen();
  const { can } = useSession();
  const mobile = useIsMobile();
  const qc = useQueryClient();
  const now = useNow();
  const [tab, setTab] = useState<KitchenLine['status']>('sent');
  const work = can('kitchen.work');

  async function go(l: KitchenLine, action: LineAction) {
    try { await api(`/order-lines/${l.id}/transition`, { body: { action } }); }
    catch (e) { toastError(e); } // e.g. cashier cancelled it a second ago: the board reloads and shows the truth
    finally { qc.invalidateQueries({ queryKey: ['kitchen'] }); }
  }
  async function soldOut(l: KitchenLine) {
    try { await api(`/menu/branch-items/${l.menuItemId}`, { method: 'PUT', body: { available: false } }); toastOk(`«${l.name}» ناموجود شد`); qc.invalidateQueries({ queryKey: ['menu'] }); }
    catch (e) { toastError(e); }
  }
  const column = (c: (typeof COLS)[number]) => {
    const lines = data.filter((l) => l.status === c.status);
    return (
      <Stack key={c.status} gap="xs">
        {!mobile && <Group justify="space-between"><Title order={4}>{c.title}</Title><Badge color={c.color} size="lg" variant="light">{formatNumber(lines.length)}</Badge></Group>}
        {!isLoading && !lines.length && <Text c="dimmed" size="sm" ta="center" py="xl">—</Text>}
        {lines.map((l) => {
          const mins = l.sentAt ? Math.max(0, Math.round((now - new Date(l.sentAt).getTime()) / 60000)) : 0;
          return (
            <Card key={l.id} withBorder padding="md" style={{ borderInlineStartWidth: 6, borderInlineStartColor: `var(--mantine-color-${c.color}-6)` }}>
              <Group justify="space-between" wrap="nowrap">
                <Text fw={800} fz={mobile ? 20 : 18}>{formatNumber(l.qty)}× {l.name}</Text>
                <Badge color={(l.estimatedMin != null ? mins > l.estimatedMin : mins > 20) ? 'red' : 'gray'} variant="light" size="lg">{formatNumber(mins)}′{l.estimatedMin != null ? ` از ${formatNumber(l.estimatedMin)}′` : ''}</Badge>
              </Group>
              {l.etaAt && <Text size="sm" fw={600} c={new Date(l.etaAt).getTime() < now ? 'red.7' : 'teal.8'}>{new Date(l.etaAt).getTime() < now ? 'دیرتر از وعده' : 'باید آماده شود تا'} {formatTime(l.etaAt)}</Text>}
              <Text size="sm" c="dimmed">{l.service === 'takeaway' ? 'بیرون‌بر' : `میز ${l.tableLabel || '—'}`} · سفارش {formatNumber(l.orderNumber)}{l.customerName ? ` · ${l.customerName}` : ''}</Text>
              {(l.variantName || l.addons.length > 0) && <Group gap={6} mt={4}>{l.variantName && <Badge variant="outline" color="grape">{l.variantName}</Badge>}{l.addons.map((a) => <Badge key={a.id} variant="filled" color="orange">+ {a.name}{a.qty > 1 ? ` ×${formatNumber(a.qty)}` : ''}</Badge>)}</Group>}
              {l.note && <Text fw={700} c="red.7" mt={2}>⚠ {l.note}</Text>}
              {work && <Group mt="sm" gap="xs" justify="space-between" wrap="nowrap">
                <Group gap="xs" wrap="nowrap" grow style={{ flex: 1 }}>
                  {l.status === 'sent' && <Button size={mobile ? 'lg' : 'sm'} leftSection={<IconFlame size={18} />} onClick={() => go(l, 'prepare')}>شروع</Button>}
                  {l.status !== 'ready' && <Button size={mobile ? 'lg' : 'sm'} color="teal" leftSection={<IconCheck size={18} />} onClick={() => go(l, 'ready')}>آماده</Button>}
                </Group>
                {l.status !== 'sent' && <Tooltip label="برگشت به مرحلهٔ قبل"><ActionIcon size={mobile ? 'xl' : 'lg'} variant="default" onClick={() => go(l, 'back')} aria-label="برگشت"><IconArrowBackUp size={18} /></ActionIcon></Tooltip>}
                {can('menu.availability') && <Tooltip label="تمام شد (ناموجود در این شعبه)"><ActionIcon size={mobile ? 'xl' : 'lg'} variant="subtle" color="red" onClick={() => soldOut(l)} aria-label="ناموجود"><IconBan size={18} /></ActionIcon></Tooltip>}
              </Group>}
            </Card>
          );
        })}
      </Stack>
    );
  };
  if (mobile) {
    return (
      <Stack gap="sm">
        <SegmentedControl fullWidth size="md" value={tab} onChange={(v) => setTab(v as KitchenLine['status'])}
          data={COLS.map((c) => ({ value: c.status, label: `${c.title.replace('در حال آماده‌سازی', 'در حال پخت').replace('آماده تحویل', 'آماده')} (${formatNumber(data.filter((l) => l.status === c.status).length)})` }))} />
        {column(COLS.find((c) => c.status === tab)!)}
      </Stack>
    );
  }
  return <SimpleGrid cols={3} spacing="md">{COLS.map(column)}</SimpleGrid>;
}
