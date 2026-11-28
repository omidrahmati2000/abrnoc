'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Alert, Anchor, Badge, Button, Card, Group, NumberInput, Progress, Select, Stack, Table, Tabs, Text, TextInput, Title } from '@mantine/core';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { MOVEMENT_LABEL, UNIT_LABEL, formatDateTime, formatNumber, type StockMovement, type StockRow, type Unit } from '@narenj/contracts';
import { api, newKey } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useStock } from '@/lib/hooks';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';
import { InfiniteSentinel } from '@/components/InfiniteSentinel';
import { JalaliDateInput } from '@/components/JalaliDateInput';

type Kind = 'receipt' | 'waste' | 'adjustment';
const KIND_TITLE: Record<Kind, string> = { receipt: 'ثبت ورود کالا', waste: 'ثبت ضایعات', adjustment: 'اصلاح موجودی (شمارش)' };
const KIND_PERM: Record<Kind, string> = { receipt: 'stock.receive', waste: 'stock.waste', adjustment: 'stock.adjust' };

export default function StockPage() {
  const { can, branchId } = useSession();
  const mobile = useIsMobile();
  const { data: rows = [], isLoading: stockLoading, isError: stockError } = useStock();
  const qc = useQueryClient();
  const [form, setForm] = useState<{ row?: StockRow; kind: Kind } | null>(null);
  const [qty, setQty] = useState<number | string>('');
  const [reason, setReason] = useState('');
  const [key, setKey] = useState(newKey());
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState(false);
  const canHistory = can('stock.history');
  const [newIng, setNewIng] = useState<{ name: string; unit: Unit; parLevel: number | string } | null>(null);
  const nameOf = (r: StockRow) => (canHistory ? <Anchor component={Link} href={`/stock/${r.id}`} fw={600} underline="hover" aria-label={`گزارش ${r.name}`}>{r.name}</Anchor> : r.name);
  async function createIng() {
    if (!newIng) return;
    setBusy(true);
    try { await api('/ingredients', { body: { name: newIng.name, unit: newIng.unit, parLevel: Number(newIng.parLevel) || 0 } }); toastOk('ماده تعریف شد؛ حالا می‌توانید آن را در دستور پخت آیتم‌ها استفاده کنید'); setNewIng(null); qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['ingredients'] }); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  }
  const [search, setSearch] = useState('');
  const [hIng, setHIng] = useState<string | null>(null);
  const [hKind, setHKind] = useState<string | null>(null);
  const [hFrom, setHFrom] = useState('');
  const [hTo, setHTo] = useState('');
  const [tab, setTab] = useState('balances');                         // the history is read (and re-read) only while its tab is open
  const PAGE = 40;
  const history = useInfiniteQuery({
    queryKey: ['movements', branchId, hIng, hKind, hFrom, hTo], enabled: canHistory && tab === 'history', staleTime: 30_000,          // old movements do not change: no timer that would re-read every page that was scrolled in
    initialPageParam: null as { at: string; id: string } | null,
    queryFn: ({ pageParam }) => api<StockMovement[]>(`/stock/movements?limit=${PAGE}${hIng ? `&ingredientId=${hIng}` : ''}${hKind ? `&kind=${hKind}` : ''}${hFrom ? `&from=${hFrom}` : ''}${hTo ? `&to=${hTo}` : ''}${pageParam ? `&before=${encodeURIComponent(pageParam.at)}&beforeId=${pageParam.id}` : ''}`),
    getNextPageParam: (last) => (last.length === PAGE ? { at: last[last.length - 1].at, id: last[last.length - 1].id } : undefined),
  });
  const moves = history.data?.pages.flat() ?? [];

  const open = (kind: Kind, row?: StockRow) => { setForm({ kind, row }); setQty(''); setReason(''); setKey(newKey()); };
  async function submit() {
    if (!form?.row || qty === '' || Number(qty) < 0) return;
    setBusy(true);
    try {
      const r = await api<{ noop: boolean }>('/stock/movements', { body: { ingredientId: form.row.id, kind: form.kind, qty: Number(qty), reason, clientKey: key } });
      toastOk(r.noop ? 'موجودی با شمارش یکسان بود؛ تغییری ثبت نشد' : 'ثبت شد');
      setForm(null); qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['movements'] });
    } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  const low = rows.filter((r) => r.low);
  const needle = search.trim().toLowerCase();
  const shown = (only ? low : rows).filter((r) => !needle || r.name.toLowerCase().includes(needle));
  const buttons = (r: StockRow) => (
    <Group gap={6} wrap="nowrap">
      {can('stock.receive') && <Button size={mobile ? 'sm' : 'compact-xs'} variant="light" onClick={() => open('receipt', r)}>ورود</Button>}
      {can('stock.waste') && <Button size={mobile ? 'sm' : 'compact-xs'} variant="light" color="red" onClick={() => open('waste', r)}>ضایعات</Button>}
      {can('stock.adjust') && <Button size={mobile ? 'sm' : 'compact-xs'} variant="default" onClick={() => open('adjustment', r)}>شمارش</Button>}
    </Group>
  );
  const status = (r: StockRow) => r.negative ? <Badge size="sm" color="red">منفی</Badge> : r.low ? <Badge size="sm" color="orange" variant="light">کم</Badge> : null;

  return (
    <Stack>
      <Group justify="space-between"><Title order={3}>موجودی انبار</Title><Group gap="xs">{can('ingredient.manage') && <Button leftSection={<IconPlus size={18} />} onClick={() => setNewIng({ name: '', unit: 'g', parLevel: '' })}>ماده جدید</Button>}{low.length > 0 && <Badge component="button" type="button" color="red" size="lg" variant={only ? 'filled' : 'light'} aria-pressed={only} aria-label={`${only ? 'نمایش همهٔ اقلام' : 'فقط اقلام کم‌موجود'} (${formatNumber(low.length)} قلم)`} style={{ cursor: 'pointer' }} onClick={() => setOnly(!only)}>{formatNumber(low.length)} قلم کم‌موجود</Badge>}</Group></Group>
      <Tabs value={tab} onChange={(v) => setTab(v ?? 'balances')}>
        <Tabs.List><Tabs.Tab value="balances">موجودی</Tabs.Tab>{canHistory && <Tabs.Tab value="history">تاریخچه</Tabs.Tab>}</Tabs.List>
        <Tabs.Panel value="balances" pt="sm">
          <TextInput mb="sm" aria-label="جستجوی ماده" placeholder="جستجوی ماده در انبار" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
          {stockLoading && <Text c="dimmed" ta="center" py="lg">در حال بارگذاری…</Text>}
          {stockError && <Alert color="red" mb="sm">موجودی بارگذاری نشد؛ دوباره تلاش می‌شود.</Alert>}
          {!stockLoading && !stockError && shown.length === 0 && <Text c="dimmed" ta="center" py="lg">{needle ? 'ماده‌ای با این نام پیدا نشد' : only ? 'هیچ قلمی زیر حد سفارش نیست' : 'هنوز ماده‌ای تعریف نشده است'}</Text>}
          {mobile ? (
            <Stack gap="xs">{shown.map((r) => (
              <Card key={r.id} withBorder padding="sm">
                <Group justify="space-between" wrap="nowrap"><Text fw={700}>{nameOf(r)}</Text>{status(r)}</Group>
                <Group justify="space-between" mt={2}><Text c={r.negative ? 'red.7' : r.low ? 'orange.8' : undefined} fw={700} fz="lg">{formatNumber(r.balance, 2)} <Text span size="sm" c="dimmed">{UNIT_LABEL[r.unit]}</Text></Text><Text size="xs" c="dimmed">حد سفارش {formatNumber(r.parLevel)}</Text></Group>
                <Progress size="sm" my={8} value={Math.min(100, r.parLevel ? (r.balance / r.parLevel) * 100 : 100)} color={r.negative ? 'red' : r.low ? 'orange' : 'teal'} />
                {buttons(r)}
              </Card>))}</Stack>
          ) : (
            <Card withBorder padding={0}><Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead><Table.Tr><Table.Th>ماده</Table.Th><Table.Th>موجودی</Table.Th><Table.Th w={160}>نسبت به حد سفارش</Table.Th><Table.Th /></Table.Tr></Table.Thead>
              <Table.Tbody>{shown.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td fw={600}>{nameOf(r)}</Table.Td>
                  <Table.Td><Text span c={r.negative ? 'red.7' : r.low ? 'orange.8' : undefined} fw={600}>{formatNumber(r.balance, 2)}</Text> <Text span size="xs" c="dimmed">{UNIT_LABEL[r.unit]}</Text> {status(r)}</Table.Td>
                  <Table.Td><Progress size="sm" value={Math.min(100, r.parLevel ? (r.balance / r.parLevel) * 100 : 100)} color={r.negative ? 'red' : r.low ? 'orange' : 'teal'} /></Table.Td>
                  <Table.Td><Group justify="flex-end">{buttons(r)}</Group></Table.Td>
                </Table.Tr>))}</Table.Tbody>
            </Table></Card>
          )}
        </Tabs.Panel>
        {canHistory && <Tabs.Panel value="history" pt="sm">
          <Group gap="xs" mb="sm" align="flex-end" wrap="wrap">
            <Select size="sm" searchable clearable aria-label="فیلتر ماده" placeholder="همهٔ مواد" comboboxProps={{ zIndex: 400 }} data={rows.map((r) => ({ value: r.id, label: r.name }))} value={hIng} onChange={setHIng} />
            <Select size="sm" clearable aria-label="فیلتر نوع حرکت" placeholder="همهٔ حرکت‌ها" comboboxProps={{ zIndex: 400 }} data={Object.entries(MOVEMENT_LABEL).map(([value, label]) => ({ value, label }))} value={hKind} onChange={setHKind} />
            <JalaliDateInput label="از روز" clearable value={hFrom} max={hTo || undefined} onChange={setHFrom} />
            <JalaliDateInput label="تا روز" clearable value={hTo} min={hFrom || undefined} onChange={setHTo} />
          </Group>
          {moves.length === 0 && <Text c="dimmed" ta="center" py="lg">{history.isLoading ? 'در حال بارگذاری…' : 'حرکتی با این فیلتر پیدا نشد'}</Text>}
          {mobile ? (
            <Stack gap="xs">{moves.map((m) => (
              <Card key={m.id} withBorder padding="sm">
                <Group justify="space-between" wrap="nowrap"><Text fw={600}>{m.ingredient}</Text><Text fw={700} dir="ltr" c={m.delta > 0 ? 'teal.7' : 'red.7'}>{m.delta > 0 ? '+' : ''}{formatNumber(m.delta, 2)} {UNIT_LABEL[m.unit]}</Text></Group>
                <Group gap={6} mt={4}><Badge variant="light" color={m.delta > 0 ? 'teal' : 'gray'}>{MOVEMENT_LABEL[m.kind] ?? m.kind}</Badge><Text size="xs" c="dimmed">{m.by} · {formatDateTime(m.at)}</Text></Group>
                {m.reason && <Text size="xs" c="dimmed" mt={2}>{m.reason}</Text>}
              </Card>))}</Stack>
          ) : (
            <Card withBorder padding={0}><Table verticalSpacing="xs">
              <Table.Thead><Table.Tr><Table.Th>زمان</Table.Th><Table.Th>ماده</Table.Th><Table.Th>نوع</Table.Th><Table.Th>مقدار</Table.Th><Table.Th>توسط</Table.Th><Table.Th>توضیح</Table.Th></Table.Tr></Table.Thead>
              <Table.Tbody>{moves.map((m) => (
                <Table.Tr key={m.id}>
                  <Table.Td><Text size="xs">{formatDateTime(m.at)}</Text></Table.Td><Table.Td>{m.ingredient}</Table.Td>
                  <Table.Td><Badge variant="light" color={m.delta > 0 ? 'teal' : 'gray'}>{MOVEMENT_LABEL[m.kind] ?? m.kind}</Badge></Table.Td>
                  <Table.Td dir="ltr" ta="end"><Text span c={m.delta > 0 ? 'teal.7' : 'red.7'}>{m.delta > 0 ? '+' : ''}{formatNumber(m.delta, 2)}</Text> <Text span size="xs" c="dimmed">{UNIT_LABEL[m.unit]}</Text></Table.Td>
                  <Table.Td>{m.by}</Table.Td><Table.Td><Text size="xs" c="dimmed">{m.reason}</Text></Table.Td>
                </Table.Tr>))}</Table.Tbody></Table></Card>
          )}
          <InfiniteSentinel hasMore={!!history.hasNextPage} loading={history.isFetchingNextPage} onMore={() => history.fetchNextPage()} count={moves.length} />
        </Tabs.Panel>}
      </Tabs>
      <Sheet opened={!!newIng} onClose={() => setNewIng(null)} title="ماده جدید در انبار" size="sm">
        {newIng && <Stack>
          <Text size="sm" c="dimmed">هر مجموعه انبار خودش را تعریف می‌کند: فقط موادی را اضافه کنید که می‌خواهید زیر نظر باشند. بعد در «منو و دستور پخت» مشخص می‌کنید هر آیتم چقدر از آن مصرف می‌کند.</Text>
          <TextInput size="md" label="نام ماده" placeholder="مثلاً زعفران" value={newIng.name} onChange={(e) => setNewIng({ ...newIng, name: e.currentTarget.value })} maxLength={60} data-autofocus={mobile ? undefined : true} />
          <Select size="md" label="واحد شمارش" allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={(Object.keys(UNIT_LABEL) as Unit[]).map((u) => ({ value: u, label: UNIT_LABEL[u] }))} value={newIng.unit} onChange={(v) => v && setNewIng({ ...newIng, unit: v as Unit })} />
          <NumberInput size="md" inputMode="decimal" label="حد سفارش" description="زیر این مقدار «کم‌موجود» نشان داده می‌شود" value={newIng.parLevel} onChange={(v) => setNewIng({ ...newIng, parLevel: v })} min={0} decimalScale={3} />
          <Button size="md" onClick={createIng} loading={busy} disabled={!newIng.name.trim()}>تعریف ماده</Button>
        </Stack>}
      </Sheet>
      <Sheet opened={!!form} onClose={() => setForm(null)} title={form && `${KIND_TITLE[form.kind]} — ${form.row?.name}`} size="sm">
        {form?.row && can(KIND_PERM[form.kind]) && <Stack>
          <NumberInput size="md" inputMode="decimal" label={form.kind === 'adjustment' ? `مقدار شمارش‌شده روی قفسه (${UNIT_LABEL[form.row.unit]})` : `مقدار (${UNIT_LABEL[form.row.unit]})`} value={qty} onChange={setQty} min={0} decimalScale={3} data-autofocus />
          {form.kind === 'adjustment' && <Text size="xs" c="dimmed">موجودی فعلی سیستم: {formatNumber(form.row.balance, 2)}. تفاوت به‌صورت یک حرکت اصلاحی ثبت می‌شود.</Text>}
          <TextInput size="md" label={form.kind === 'receipt' ? 'توضیح (اختیاری، مثلاً شمارهٔ فاکتور)' : 'دلیل (الزامی)'} value={reason} onChange={(e) => setReason(e.currentTarget.value)} maxLength={200} />
          <Button size="md" onClick={submit} loading={busy} disabled={qty === '' || (form.kind !== 'receipt' && !reason.trim())}>ثبت</Button>
        </Stack>}
      </Sheet>
    </Stack>
  );
}
