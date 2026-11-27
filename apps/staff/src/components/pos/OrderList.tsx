'use client';
import { useState } from 'react';
import { Badge, Button, Card, Collapse, Group, SegmentedControl, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconHistory, IconListDetails, IconPlus, IconSearch, IconUser } from '@tabler/icons-react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { PHASE_LABEL, formatNumber, formatToman, formatTime, type OrderPhase, type OrderSummary } from '@narenj/contracts';
import { api, HttpError } from '@/lib/api';
import { submit } from '@/lib/offline';
import { notifications } from '@mantine/notifications';
import { useOrders } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { toastError } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';
import { InfiniteSentinel } from '@/components/InfiniteSentinel';
import { JalaliDateInput } from '@/components/JalaliDateInput';

export const PHASE_COLOR: Record<OrderPhase, string> = { empty: 'gray', draft: 'blue', sent: 'yellow', preparing: 'orange', ready: 'teal', served: 'green', closed: 'gray', cancelled: 'red' };

export function OrderList({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const { can, me, branchId } = useSession();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const canHistory = can('order.history') || can('order.view.all');
  const open = useOrders('open');
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const PAGE = 25;
  const hist = useInfiniteQuery({
    queryKey: ['orders', branchId, 'closed', q, from, to], enabled: canHistory && tab === 'closed', staleTime: 30_000,        // closed orders do not change: no timer that would re-read every page that was scrolled in
    initialPageParam: null as { at: string; id: string } | null,
    queryFn: ({ pageParam }) => api<OrderSummary[]>(`/orders?status=closed&limit=${PAGE}${q ? `&q=${encodeURIComponent(q)}` : ''}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}${pageParam ? `&before=${encodeURIComponent(pageParam.at)}&beforeId=${pageParam.id}` : ''}`),
    getNextPageParam: (last) => (last.length === PAGE ? { at: last[last.length - 1].createdAt, id: last[last.length - 1].id } : undefined),
  });
  const needle = search.trim().toLowerCase();
  const data: OrderSummary[] = tab === 'closed' && canHistory
    ? (hist.data?.pages.flat() ?? [])
    : (open.data ?? []).filter((o) => !needle || o.tableLabel.toLowerCase().includes(needle) || String(o.number) === needle || (o.customerName ?? '').toLowerCase().includes(needle));
  const qc = useQueryClient();
  const [modal, setModal] = useState(false);
  const [table, setTable] = useState('');
  const [service, setService] = useState<'dine_in' | 'takeaway'>('dine_in');
  const [guest, setGuest] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      // offline-safe: the order is written to this device first (with its own idempotency key), then sent; if the network is down it waits in the queue
      const r = await submit<{ id: string }>({ t: 'createOrder', localId: '', body: { tableLabel: service === 'takeaway' ? '' : table, service, customerName: name, customerPhone: phone } }, { userId: me.user.id, branchId });
      setModal(false); setTable(''); setName(''); setPhone(''); setGuest(false); qc.invalidateQueries({ queryKey: ['orders'] });
      if (r.status === 'queued') notifications.show({ message: 'آفلاین هستید؛ سفارش در گوشی ذخیره شد و با وصل شدن اینترنت ثبت می‌شود', color: 'yellow', autoClose: 4500 });
      onSelect(r.status === 'done' ? r.data.id : r.orderRef);
    } catch (e) {
      // one open tab per table: jump to the existing one instead of creating a duplicate
      if (e instanceof HttpError && e.body.code === 'table_has_open_order' && typeof e.body.orderId === 'string') {
        setModal(false); setTable(''); onSelect(e.body.orderId);
        notifications.show({ message: e.message + ' — همان باز شد', color: 'blue' });
      } else if (e instanceof HttpError && e.body.code === 'table_has_open_order') {
        // a waiter is not allowed to open a colleague's tab: say so plainly instead of silently failing
        notifications.show({ message: e.message + ' — توسط همکار دیگری ثبت شده است', color: 'yellow' });
      } else toastError(e);
    } finally { setBusy(false); }
  }

  return (
    <Stack gap="xs" className="sticky-col">
      {can('order.create') && <Button size="md" fullWidth leftSection={<IconPlus size={18} />} onClick={() => setModal(true)}>سفارش جدید</Button>}
      {can('order.history') || can('order.view.all')
        ? <SegmentedControl size="sm" fullWidth aria-label="نوع سفارش‌ها" value={tab} onChange={(v) => setTab(v as 'open' | 'closed')} data={[{ value: 'open', label: <Group gap={6} justify="center" wrap="nowrap"><IconListDetails size={16} /><span>باز ({formatNumber(open.data?.length ?? 0)})</span></Group> }, { value: 'closed', label: <Group gap={6} justify="center" wrap="nowrap"><IconHistory size={16} /><span>تاریخچه</span></Group> }]} />
        : <Text fw={700}>سفارش‌های باز</Text>}   {/* waiters have no history at all */}
      <TextInput size="sm" aria-label="جستجو در سفارش‌ها" placeholder="جستجو: میز، شماره یا نام مهمان" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
      {tab === 'closed' && canHistory && (
        <Group grow gap="xs">
          <JalaliDateInput label="از روز" clearable value={from} max={to || undefined} onChange={setFrom} />
          <JalaliDateInput label="تا روز" clearable value={to} min={from || undefined} onChange={setTo} />
        </Group>
      )}
      {data.length === 0 && <Text c="dimmed" size="sm" ta="center" py="xl">{(tab === 'closed' && hist.isLoading) ? 'در حال بارگذاری…' : (q || needle || from || to) ? 'سفارشی با این فیلتر پیدا نشد' : 'سفارشی نیست'}</Text>}
      {data.map((o: OrderSummary) => (
        <UnstyledButton key={o.id} onClick={() => onSelect(o.id)} style={{ minHeight: 64 }}>
          <Card withBorder padding="sm" style={{ borderColor: selected === o.id ? 'var(--mantine-color-orange-6)' : undefined, borderWidth: selected === o.id ? 2 : 1 }}>
            <Group justify="space-between" wrap="nowrap">
              <Text fw={700} fz="lg">{o.service === 'takeaway' ? 'بیرون‌بر' : o.tableLabel ? `میز ${o.tableLabel}` : 'بدون میز'} {o.number > 0 && <Text span c="dimmed" size="xs">#{formatNumber(o.number)}</Text>}</Text>
              <Group gap={4} wrap="nowrap">{o.queued && <Badge size="md" variant="filled" color={o.queued.failed ? 'red' : 'gray'}>{o.queued.failed ? 'ارسال نشد' : 'در صف'}</Badge>}<Badge size="md" color={PHASE_COLOR[o.phase]} variant="light">{PHASE_LABEL[o.phase]}</Badge></Group>
            </Group>
            {o.createdByName && o.createdByName !== me.user.displayName && <Text size="xs" c="dimmed" mt={2}>ثبت: {o.createdByName}</Text>}
            <Group justify="space-between" mt={4}>
              <Text size="sm" c="dimmed">{formatNumber(o.lineCount)} قلم · {formatTime(o.createdAt)}{o.customerName ? ` · ${o.customerName}` : ''}</Text>
              <Text fw={700}>{formatToman(o.total)}</Text>
            </Group>
          </Card>
        </UnstyledButton>
      ))}
      {tab === 'closed' && canHistory && <InfiniteSentinel hasMore={!!hist.hasNextPage} loading={hist.isFetchingNextPage || hist.isLoading} onMore={() => hist.fetchNextPage()} count={data.length} />}
      <Sheet opened={modal} onClose={() => setModal(false)} title="سفارش جدید" size="sm">
        <Stack>
          <SegmentedControl size="md" fullWidth value={service} onChange={(v) => setService(v as 'dine_in' | 'takeaway')} data={[{ value: 'dine_in', label: 'سالن' }, { value: 'takeaway', label: 'بیرون‌بر' }]} />
          {service === 'dine_in' && <TextInput label="شمارهٔ میز" size="md" inputMode="numeric" value={table} onChange={(e) => setTable(e.currentTarget.value)} maxLength={20} data-autofocus />}
          <Button variant="subtle" color="gray" justify="flex-start" px={4} leftSection={<IconUser size={18} />} onClick={() => setGuest((g) => !g)}>
            {guest ? 'بدون مشخصات مشتری' : 'افزودن نام و موبایل مشتری (اختیاری)'}
          </Button>
          <Collapse expanded={guest}>
            <Stack gap="xs">
              <TextInput label="نام مشتری" size="md" value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={60} autoComplete="off" />
              <TextInput label="موبایل" size="md" type="tel" inputMode="tel" placeholder="۰۹۱۲۳۴۵۶۷۸۹" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} maxLength={24} autoComplete="off" dir="ltr" styles={{ input: { textAlign: 'right' } }} />
            </Stack>
          </Collapse>
          <Button size="md" onClick={create} loading={busy}>ایجاد سفارش</Button>
        </Stack>
      </Sheet>
    </Stack>
  );
}
