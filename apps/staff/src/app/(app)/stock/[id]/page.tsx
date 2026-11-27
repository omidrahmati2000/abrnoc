'use client';
import { useState, use } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, Card, Group, NumberInput, Progress, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Table, Tabs, Text, TextInput, Title } from '@mantine/core';
import { BarChart } from '@mantine/charts';
import { IconArrowRight, IconPencil } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MOVEMENT_LABEL, UNIT_LABEL, formatDateTime, formatNumber, type StockInsights, type Unit } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

const fa = (n: number, d = 1) => formatNumber(Math.round(n * 10 ** d) / 10 ** d, d);
const PART_LABEL = { base: 'دستور پخت پایه', size: 'تفاوت اندازه', addon: 'افزودنی‌ها' } as const;
const PART_COLOR = { base: 'orange.6', size: 'grape.6', addon: 'teal.6' } as const;

function Kpi({ label, value, hint, color }: { label: string; value: string; hint?: string; color?: string }) {
  return <Card withBorder padding="sm"><Text size="xs" c="dimmed">{label}</Text><Text fw={800} fz={22} c={color}>{value}</Text>{hint && <Text size="xs" c="dimmed">{hint}</Text>}</Card>;
}

export default function IngredientReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can, branchId, branchName } = useSession();
  const mobile = useIsMobile();
  const qc = useQueryClient();
  const [days, setDays] = useState('30');
  const [shown, setShown] = useState(20);
  const [edit, setEdit] = useState<{ name: string; unit: Unit; parLevel: number | string } | null>(null);
  const { data, isLoading, isError } = useQuery({ queryKey: ['insights', id, days, branchId], queryFn: () => api<StockInsights>(`/stock/ingredients/${id}/insights?days=${days}`), refetchInterval: 20_000 });

  if (isError) return <Alert color="red" title="گزارش این ماده بارگذاری نشد">شاید ماده بایگانی شده یا دسترسی «تاریخچهٔ انبار» ندارید. <Button component={Link} href="/stock" variant="subtle" size="compact-sm">بازگشت به انبار</Button></Alert>;
  if (isLoading || !data) return <Text c="dimmed" ta="center" py="xl">در حال بارگذاری…</Text>;
  const { ingredient: ing, totals: t } = data;
  const unit = UNIT_LABEL[ing.unit];
  const partTotal = Math.max(0.0001, data.byPart.base + data.byPart.size + data.byPart.addon);
  const status = ing.balance < 0 ? { c: 'red', l: 'منفی' } : ing.balance < ing.parLevel ? { c: 'orange', l: 'کم‌موجود' } : { c: 'teal', l: 'عادی' };
  const topUsed = Math.max(0.0001, ...data.byItem.map((r) => r.used));

  async function save() {
    if (!edit) return;
    try {
      await api(`/ingredients/${id}`, { method: 'PATCH', body: { name: edit.name, unit: edit.unit, parLevel: Number(edit.parLevel) || 0 } });
      toastOk('ذخیره شد'); setEdit(null); qc.invalidateQueries({ queryKey: ['insights'] }); qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['ingredients'] });
    } catch (e) { toastError(e); }
  }
  async function archive() {
    try { await api(`/ingredients/${id}`, { method: 'PATCH', body: { active: false } }); toastOk('ماده بایگانی شد'); qc.invalidateQueries({ queryKey: ['stock'] }); window.location.assign('/stock'); }
    catch (e) { toastError(e); }
  }

  return (
    <Stack>
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div>
          <Button component={Link} href="/stock" variant="subtle" color="gray" size="compact-sm" leftSection={<IconArrowRight size={14} />} mb={4}>انبار</Button>
          <Group gap="xs"><Title order={3}>{ing.name}</Title><Badge color={status.c} variant="light">{status.l}</Badge></Group>
          <Text size="sm" c="dimmed">شعبهٔ {branchName} · موجودی فعلی <b>{fa(ing.balance, 2)} {unit}</b> · حد سفارش {fa(ing.parLevel, 0)} {unit}</Text>
        </div>
        <Group gap="xs">
          <SegmentedControl aria-label="بازهٔ گزارش" value={days} onChange={setDays} data={[{ value: '7', label: '۷ روز' }, { value: '30', label: '۳۰ روز' }, { value: '90', label: '۹۰ روز' }]} />
          {can('ingredient.manage') && <Button variant="default" leftSection={<IconPencil size={16} />} onClick={() => setEdit({ name: ing.name, unit: ing.unit, parLevel: ing.parLevel })}>ویرایش ماده</Button>}
        </Group>
      </Group>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="xs">
        <Kpi label="مصرف از سفارش‌ها" value={`${fa(t.consumed, 1)} ${unit}`} hint="خالص، بعد از لغوها" />
        <Kpi label="ورود کالا" value={`${fa(t.received, 1)} ${unit}`} />
        <Kpi label="ضایعات" value={`${fa(t.wasted, 1)} ${unit}`} hint={t.consumed + t.wasted > 0 ? `${fa(t.wastePct, 1)}٪ از کل خروجی` : undefined} color={t.wastePct > 8 ? 'red.7' : undefined} />
        <Kpi label="اصلاح شمارش" value={`${t.adjusted > 0 ? '+' : ''}${fa(t.adjusted, 1)} ${unit}`} hint="اختلاف شمارش با سیستم" color={t.adjusted < 0 ? 'red.7' : undefined} />
        <Kpi label="میانگین مصرف روزانه" value={`${fa(t.avgDaily, 1)} ${unit}`} />
        <Kpi label="کفایت موجودی" value={t.daysLeft === null ? 'نامشخص' : `${fa(t.daysLeft, 1)} روز`} hint="با میانگین بالا" color={t.daysLeft !== null && t.daysLeft < 3 ? 'red.7' : undefined} />
      </SimpleGrid>

      <Card withBorder>
        <Text fw={600} mb="xs">حرکت روزانه ({unit})</Text>
        {data.daily.length === 0 ? <Text c="dimmed" size="sm">در این بازه حرکتی نیست.</Text> :
          <BarChart h={220} dir="ltr" data={data.daily.map((d) => ({ روز: d.day.slice(5).replace('-', '/'), مصرف: Math.round(d.consumed * 10) / 10, ضایعات: Math.round(d.wasted * 10) / 10, ورود: Math.round(d.received * 10) / 10 }))} dataKey="روز" type="stacked"
            series={[{ name: 'مصرف', color: 'orange.6' }, { name: 'ضایعات', color: 'red.6' }, { name: 'ورود', color: 'teal.6' }]} tickLine="y" withLegend />}
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder>
          <Text fw={600}>مصرف به تفکیک روش</Text>
          <Text size="xs" c="dimmed" mb="sm">مقدار مصرف از کدام بخش دستور پخت آمده است.</Text>
          {t.consumed <= 0 ? <Text c="dimmed" size="sm">هنوز مصرفی از سفارش‌ها ثبت نشده.</Text> : (<>
            <Progress.Root size={22} mb="sm" aria-label="سهم هر بخش دستور پخت">{(['base', 'size', 'addon'] as const).map((k) => data.byPart[k] > 0 && <Progress.Section key={k} value={(data.byPart[k] / partTotal) * 100} color={PART_COLOR[k]} />)}</Progress.Root>
            <Stack gap={4}>{(['base', 'size', 'addon'] as const).map((k) => (
              <Group key={k} justify="space-between"><Group gap={6}><Badge size="xs" circle color={PART_COLOR[k]} /><Text size="sm">{PART_LABEL[k]}</Text></Group><Text size="sm" fw={600}>{fa(data.byPart[k], 1)} {unit} · {fa((data.byPart[k] / partTotal) * 100, 0)}٪</Text></Group>))}</Stack>
          </>)}
        </Card>
        <Card withBorder>
          <Text fw={600} mb="xs">مصرف به تفکیک آیتم و اندازه</Text>
          {data.byItem.length === 0 ? <Text c="dimmed" size="sm">هنوز آیتمی این ماده را مصرف نکرده.</Text> : (
            <Stack gap="xs">{data.byItem.slice(0, 8).map((r) => (
              <div key={r.item + r.variant}>
                <Group justify="space-between" wrap="nowrap"><Text size="sm" fw={600} truncate>{r.item}{r.variant && <Text span c="dimmed"> · {r.variant}</Text>}</Text><Text size="sm" style={{ whiteSpace: 'nowrap' }}>{fa(r.used, 1)} {unit}</Text></Group>
                <Progress size={6} value={(r.used / topUsed) * 100} color="orange" aria-label={`سهم ${r.item}`} />
                <Text size="xs" c="dimmed">{formatNumber(r.units)} عدد فروخته‌شده · {formatNumber(r.orders)} سفارش</Text>
              </div>))}</Stack>)}
        </Card>
      </SimpleGrid>

      <Tabs defaultValue="orders">
        <Tabs.List><Tabs.Tab value="orders">سفارش‌های اثرگذار</Tabs.Tab><Tabs.Tab value="other">ورود، ضایعات و شمارش</Tabs.Tab></Tabs.List>
        <Tabs.Panel value="orders" pt="sm">
          {data.orders.length === 0 ? <Text c="dimmed" ta="center" py="lg">در این بازه سفارشی این ماده را مصرف نکرده.</Text> : (
            <Card withBorder padding={0}><ScrollArea><Table verticalSpacing="xs" miw={mobile ? 640 : undefined}>
              <Table.Thead><Table.Tr><Table.Th>سفارش</Table.Th><Table.Th>زمان</Table.Th><Table.Th>آیتم</Table.Th><Table.Th>از کجا آمد</Table.Th><Table.Th>مقدار</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{data.orders.slice(0, shown).map((o) => (
                <Table.Tr key={o.id}>
                  <Table.Td><Text fw={600}>{o.orderNumber !== null ? `#${formatNumber(o.orderNumber)}` : '—'}</Text><Text size="xs" c="dimmed">{o.by}</Text></Table.Td>
                  <Table.Td><Text size="xs">{formatDateTime(o.at)}</Text></Table.Td>
                  <Table.Td>{o.item ?? o.label}{o.units ? <Text span size="xs" c="dimmed"> × {formatNumber(o.units)}</Text> : null}{o.variant && <Text size="xs" c="dimmed">{o.variant}</Text>}{o.addons.length > 0 && <Text size="xs" c="dimmed">+ {o.addons.join('، ')}</Text>}</Table.Td>
                  <Table.Td>{o.parts ? <Text size="xs" c="dimmed">{(['base', 'size', 'addon'] as const).filter((k) => o.parts![k] !== 0).map((k) => `${PART_LABEL[k]}: ${fa(o.parts![k], 1)}`).join(' · ')}</Text> : <Text size="xs" c="dimmed">—</Text>}</Table.Td>
                  <Table.Td dir="ltr" ta="end">{o.kind === 'reversal' ? <Badge variant="light" color="gray" mr={6}>برگشت</Badge> : null}<Text span fw={600} c={o.kind === 'reversal' ? 'teal.7' : 'red.7'}>{o.kind === 'reversal' ? '+' : '-'}{fa(Math.abs(o.used), 1)}</Text> <Text span size="xs" c="dimmed">{unit}</Text></Table.Td>
                </Table.Tr>))}</Table.Tbody></Table></ScrollArea>{data.orders.length > shown && <Group justify="center" p="sm"><Button variant="subtle" onClick={() => setShown(shown + 20)}>نمایش بیشتر ({formatNumber(data.orders.length - shown)} مورد دیگر)</Button></Group>}</Card>)}
        </Tabs.Panel>
        <Tabs.Panel value="other" pt="sm">
          {data.other.length === 0 ? <Text c="dimmed" ta="center" py="lg">در این بازه ورود، ضایعات یا شمارشی ثبت نشده.</Text> : (
            <Card withBorder padding={0}><ScrollArea><Table verticalSpacing="xs" miw={mobile ? 560 : undefined}>
              <Table.Thead><Table.Tr><Table.Th>زمان</Table.Th><Table.Th>نوع</Table.Th><Table.Th>مقدار</Table.Th><Table.Th>توسط</Table.Th><Table.Th>توضیح</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{data.other.map((m) => (
                <Table.Tr key={m.id}>
                  <Table.Td><Text size="xs">{formatDateTime(m.at)}</Text></Table.Td>
                  <Table.Td><Badge variant="light" color={m.delta > 0 ? 'teal' : 'gray'}>{MOVEMENT_LABEL[m.kind] ?? m.kind}</Badge></Table.Td>
                  <Table.Td dir="ltr" ta="end"><Text span fw={600} c={m.delta > 0 ? 'teal.7' : 'red.7'}>{m.delta > 0 ? '+' : ''}{fa(m.delta, 1)}</Text> <Text span size="xs" c="dimmed">{unit}</Text></Table.Td>
                  <Table.Td>{m.by}</Table.Td><Table.Td><Text size="xs" c="dimmed">{m.reason}</Text></Table.Td>
                </Table.Tr>))}</Table.Tbody></Table></ScrollArea></Card>)}
        </Tabs.Panel>
      </Tabs>

      <Sheet opened={!!edit} onClose={() => setEdit(null)} title="ویرایش ماده" size="sm">
        {edit && <Stack>
          <TextInput size="md" label="نام" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.currentTarget.value })} maxLength={60} data-autofocus={mobile ? undefined : true} />
          <Select size="md" label="واحد" description="بعد از اولین حرکت یا دستور پخت قابل تغییر نیست" allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={(Object.keys(UNIT_LABEL) as Unit[]).map((u) => ({ value: u, label: UNIT_LABEL[u] }))} value={edit.unit} onChange={(v) => v && setEdit({ ...edit, unit: v as Unit })} />
          <NumberInput size="md" inputMode="decimal" label="حد سفارش" description="زیر این مقدار «کم‌موجود» نشان داده می‌شود" value={edit.parLevel} onChange={(v) => setEdit({ ...edit, parLevel: v })} min={0} decimalScale={3} />
          <Button size="md" onClick={save} disabled={!edit.name.trim()}>ذخیره</Button>
          <Button size="md" variant="subtle" color="red" onClick={archive}>بایگانی این ماده</Button>
          <Text size="xs" c="dimmed">بایگانی فقط وقتی ممکن است که ماده در هیچ دستور پخت استفاده نشود. تاریخچه‌اش می‌ماند.</Text>
        </Stack>}
      </Sheet>
    </Stack>
  );
}
