'use client';
import { useState } from 'react';
import { ActionIcon, Alert, Badge, Box, Button, Card, Divider, Group, NumberInput, SegmentedControl, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconAlertTriangle, IconCash, IconChevronRight, IconMinus, IconPlus, IconSend, IconToolsKitchen2, IconTrash, IconUser } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { LINE_LABEL, PAY_LABEL, PHASE_LABEL, formatNumber, formatTime, formatToman, type LineAction, type MenuItem, type Order, type OrderLine } from '@narenj/contracts';
import { api, newKey, HttpError } from '@/lib/api';
import { useMenu, useOrder } from '@/lib/hooks';
import { dequeue, submit, useQueue } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { notifications } from '@mantine/notifications';
import { Sheet } from '@/components/Sheet';
import { MenuPicker } from './MenuPicker';
import { OptionSheet, type Picked } from './OptionSheet';
import { CloseSheet, type CloseBody } from './CloseSheet';
import { PHASE_COLOR } from './OrderList';

const LINE_COLOR = { new: 'blue', sent: 'yellow', preparing: 'orange', ready: 'teal', served: 'green', cancelled: 'gray' } as const;

export function OrderEditor({ id: idProp, onBack }: { id: string; onBack?: () => void }) {
  const { can, me, branchId } = useSession();
  const { online } = useQueue();
  const { data: menu } = useMenu();
  const mobile = useIsMobile();
  const qc = useQueryClient();
  const { data: order, refetch } = useOrder(idProp);
  const [closing, setClosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [choosing, setChoosing] = useState<MenuItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');

  if (!order) return null;
  const id = order.id;                                               // the real id once the server knows the order, the local one before that
  const isLocal = id.startsWith('local-');
  const ctx = { userId: me.user.id, branchId };
  const open = order.status === 'open';
  const live = order.lines.filter((l) => l.status !== 'cancelled');
  const counts = live.reduce<Record<string, number>>((m, l) => { m[l.menuItemId] = (m[l.menuItemId] ?? 0) + l.qty; return m; }, {});
  const newCount = live.filter((l) => l.status === 'new').length;
  const refresh = () => { qc.invalidateQueries({ queryKey: ['order', id] }); qc.invalidateQueries({ queryKey: ['orders'] }); qc.invalidateQueries({ queryKey: ['stock'] }); };

  /** Run one mutation; on a conflict show what happened and reload the truth instead of leaving a stale screen. */
  async function act<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
    setBusy(true);
    try { const r = await fn(); if (ok) toastOk(ok); return r; }
    catch (e) { toastError(e); return undefined; }
    finally { setBusy(false); refresh(); }
  }
  /** Queued when offline (or the answer got lost), sent right away otherwise. The line's price here is a preview; the server prices it. */
  const addLine = async (item: { id: string }, qty = 1, note = '', opts: { variantId?: string; addons?: { id: string; qty: number }[] } = {}) => {
    const m = menu?.items.find((i) => i.id === item.id);
    const v = m?.variants.find((x) => x.id === (opts.variantId ?? m.variants.find((d) => d.isDefault)?.id ?? m.variants[0]?.id));
    const adds = (opts.addons ?? []).map((a) => { const d = m?.addons.find((x) => x.id === a.id); return { id: a.id, name: d?.name ?? '', price: d?.price ?? 0, qty: a.qty }; });
    const price = Math.max(0, (m?.price ?? 0) + (v?.priceDelta ?? 0)) + adds.reduce((t, a) => t + a.price * a.qty, 0);
    return submit({ t: 'addLine', order: id, body: { menuItemId: item.id, qty, note, variantId: opts.variantId, addons: opts.addons ?? [] }, preview: { name: m?.name ?? '', price, variantName: v?.name ?? '', addons: adds } }, ctx);
  };
  const addedText = (name: string, r: unknown) => `${name} ${(r as { status?: string })?.status === 'queued' ? 'در صف ثبت شد' : 'اضافه شد'}`;
  /** Items with sizes/extras open the option sheet; plain items are added with one tap. */
  const pick = (item: MenuItem) => (item.variants.length || item.addons.length ? setChoosing(item) : act(() => addLine(item)));
  async function addPicked(p: Picked) {
    const r = await act(() => addLine({ id: p.menuItemId }, p.qty, p.note, { variantId: p.variantId, addons: p.addons }));
    if (r !== undefined) { notifications.show({ message: addedText(choosing?.name ?? '', r), color: 'teal', autoClose: 900, withCloseButton: false }); setChoosing(null); }
  }
  async function saveGuest() {
    const r = await act(() => api(`/orders/${id}/customer`, { method: 'PATCH', body: { customerName: gName, customerPhone: gPhone } }), 'مشخصات مشتری ثبت شد');
    if (r !== undefined) setGuestOpen(false);
  }
  const transition = (line: OrderLine, action: LineAction, reason?: string) => act(() => api(`/order-lines/${line.id}/transition`, { body: { action, reason } }));

  function cancelLine(line: OrderLine) {
    const started = line.status === 'preparing' || line.status === 'ready' || line.status === 'served';
    if (started && !can('order.cancel.started')) { toastError(new HttpError(403, { code: 'forbidden', message: 'این قلم در حال پخت است؛ لغو برای نقش شما مجاز نیست' })); return; }
    if (line.status === 'new') { transition(line, 'cancel'); return; }
    let reason = '';
    modals.openConfirmModal({
      title: `لغو «${line.name}»`, centered: true, zIndex: 400, labels: { confirm: 'لغو قلم', cancel: 'بازگشت' }, confirmProps: { color: 'red' },
      children: (<Stack gap="xs">
        <Text size="sm">{started ? 'این غذا در حال پخت یا آماده است؛ مواد برگردانده نمی‌شود و به‌عنوان ضایعات می‌ماند.' : 'مواد مصرف‌شده به انبار برگردانده می‌شود.'}</Text>
        {started && <Textarea label="دلیل (الزامی)" onChange={(e) => { reason = e.currentTarget.value; }} />}
      </Stack>),
      onConfirm: () => transition(line, 'cancel', reason || undefined),
    });
  }
  async function sendAll() {
    const r = await act(() => submit<{ sent: number; warnings: { ingredient: string }[] }>({ t: 'send', order: id }, ctx));
    if (!r) return;
    if (r.status === 'queued') { notifications.show({ message: 'ارسال در صف است؛ با وصل شدن اینترنت به آشپزخانه می‌رود', color: 'yellow', autoClose: 4000 }); return; }
    toastOk('به آشپزخانه ارسال شد');
    if (r.data?.warnings?.length) toastError(new HttpError(0, { code: 'low', message: `موجودی منفی شد: ${[...new Set(r.data.warnings.map((w) => w.ingredient))].join('، ')}` }));
  }
  // "handed to the guest": a ready dish is marked served by the kitchen or by whoever carries it; once everything is ready or served the bill can be closed
  const canServe = can('order.edit') || can('kitchen.work');
  const ready = live.filter((l) => l.status === 'ready' && !l.pending);
  const serveOne = (line: OrderLine) => transition(line, 'serve');
  const serveAll = () => act(async () => { for (const l of ready) await api(`/order-lines/${l.id}/transition`, { body: { action: 'serve' } }); }, 'تحویل ثبت شد');
  const setQty = (line: OrderLine, qty: number) => qty >= 1 ? act(() => api(`/order-lines/${line.id}`, { method: 'PATCH', body: { qty, expectedVersion: line.version } })) : undefined;
  const discount = (percent: number) => act(() => api(`/orders/${id}/discount`, { body: { percent, expectedVersion: order!.version } }), 'تخفیف اعمال شد');
  function cancelOrder() {
    let reason = '';
    modals.openConfirmModal({
      title: 'لغو کل سفارش', centered: true, zIndex: 400, labels: { confirm: 'لغو سفارش', cancel: 'بازگشت' }, confirmProps: { color: 'red' },
      children: <Textarea label="دلیل لغو" onChange={(e) => { reason = e.currentTarget.value; }} />,
      onConfirm: () => act(() => api(`/orders/${id}/cancel`, { body: { reason: reason || 'لغو توسط صندوق' } }), 'سفارش لغو شد'),
    });
  }
  async function close(pay: CloseBody) {
    const r = await act(() => api<Order>(`/orders/${id}/close`, { body: { expectedTotal: order!.total, force: false, ...pay } }), 'صورتحساب بسته شد');
    if (r) setClosing(false);
  }
  const quickAdd = async (item: MenuItem) => { if (item.variants.length || item.addons.length) { setChoosing(item); return; } const r = await act(() => addLine(item)); if (r !== undefined) notifications.show({ message: addedText(item.name, r), color: 'teal', autoClose: 900, withCloseButton: false }); };

  const actions = open && (
    <Stack gap={4}>
    {!online && <Text size="xs" c="dimmed" ta="center">آفلاین: ثبت و ارسال در صف می‌ماند. بستن صورتحساب، تخفیف و لغو فقط وقتی اینترنت وصل است.</Text>}
    {canServe && ready.length > 0 && <Button size={mobile ? 'lg' : 'md'} color="green" variant="light" leftSection={<IconToolsKitchen2 size={18} />} loading={busy} onClick={serveAll}>{ready.length > 1 ? `همه تحویل داده شد (${formatNumber(ready.length)})` : 'تحویل داده شد'}</Button>}
    <Group grow wrap="nowrap" gap="xs">
      {can('order.send') && <Button size={mobile ? 'lg' : 'md'} leftSection={<IconSend size={18} />} disabled={!newCount || busy || !!order.queued?.send} loading={busy} onClick={sendAll}>{order.queued?.send ? 'ارسال در صف' : `ارسال ${newCount ? `(${formatNumber(newCount)})` : ''}`}</Button>}
      {can('order.close') && <Button size={mobile ? 'lg' : 'md'} color="teal" variant="light" leftSection={<IconCash size={18} />} disabled={!live.length || busy || isLocal || !!order.queued || !online} onClick={() => { refetch(); setClosing(true); }}>{mobile ? 'بستن حساب' : 'بستن صورتحساب'}</Button>}
    </Group>
    </Stack>
  );

  return (
    <Stack gap="sm" style={mobile && open ? { paddingBottom: 150 } : undefined}>
      {onBack && <Button variant="subtle" color="gray" justify="flex-start" leftSection={<IconChevronRight size={18} />} onClick={onBack} px={4}>سفارش‌ها</Button>}
      <Card withBorder padding="sm">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="wrap">
            <Text fw={800} size="lg">{order.service === 'takeaway' ? 'بیرون‌بر' : `میز ${order.tableLabel || '—'}`}</Text>
            <Text c="dimmed" size="sm">#{formatNumber(order.number)}</Text>
            <Badge color={PHASE_COLOR[order.phase]} variant="light">{PHASE_LABEL[order.phase]}</Badge>
            {order.etaAt && <Badge color={new Date(order.etaAt).getTime() < Date.now() ? 'red' : 'teal'} variant="light">تحویل حدود {formatTime(order.etaAt)}</Badge>}
          </Group>
          {open && !isLocal && can('order.cancel') && <Button size="compact-sm" color="red" variant="subtle" onClick={cancelOrder}>لغو</Button>}
        </Group>
        {(order.customerName || order.customerPhone || (open && !isLocal && can('order.edit'))) && (
          <Group gap="xs" mt={6} wrap="nowrap" justify="space-between">
            <Group gap={6} wrap="wrap" style={{ minWidth: 0 }}>
              <IconUser size={16} />
              {order.customerName || order.customerPhone
                ? <><Text size="sm" fw={600}>{order.customerName || 'مشتری'}</Text>{order.customerPhone && <Text size="sm" c="dimmed" dir="ltr">{order.customerPhone}</Text>}</>
                : <Text size="sm" c="dimmed">مشتری ثبت نشده</Text>}
            </Group>
            {open && !isLocal && can('order.edit') && <Button size="compact-sm" variant="subtle" onClick={() => { setGName(order.customerName); setGPhone(order.customerPhone ?? ''); setGuestOpen(true); }}>ویرایش</Button>}
          </Group>
        )}
        <Divider my="xs" />
        <Stack gap="sm">
          {order.lines.length === 0 && <Text c="dimmed" ta="center" py="sm">با دکمهٔ «افزودن آیتم» شروع کنید</Text>}
          {order.lines.map((l) => (
            <Box key={l.id} style={{ opacity: l.status === 'cancelled' ? 0.45 : 1 }}>
              <Group wrap="nowrap" justify="space-between" align="flex-start">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Text fw={600} td={l.status === 'cancelled' ? 'line-through' : undefined}>{l.name}{!open && !l.pending && <Text span c="dimmed" size="sm" fw={500}>  ×{formatNumber(l.qty)}</Text>}</Text>
                  <Group gap={6} mt={2}>
                    {l.variantName && <Badge size="sm" variant="outline" color="grape">{l.variantName}</Badge>}
                    {l.pending ? <Badge size="sm" variant="filled" color={l.pendingState === 'failed' ? 'red' : 'gray'}>{l.pendingState === 'failed' ? 'ارسال نشد' : 'در صف'}</Badge> : <Badge size="sm" variant="light" color={LINE_COLOR[l.status]}>{LINE_LABEL[l.status]}</Badge>}
                    {l.addons.map((a) => <Badge key={a.id} size="sm" variant="light" color="orange">+ {a.name}{a.qty > 1 ? ` ×${formatNumber(a.qty)}` : ''}</Badge>)}
                    {l.note && <Text size="xs" c="orange.8" fw={500}>{l.note}</Text>}
                  </Group>
                </div>
                <Text size="sm" fw={600} ta="end" style={{ whiteSpace: 'nowrap' }}>{formatToman(l.price * l.qty)}</Text>
              </Group>
              {(open || l.pending) && <Group justify="space-between" mt={6} wrap="nowrap">
                {l.pending ? <Text fw={700}>×{formatNumber(l.qty)}</Text> : open && l.status === 'new' && can('order.edit') ? (
                  <Group gap={6} wrap="nowrap">
                    <ActionIcon size="lg" variant="default" aria-label="کم" disabled={busy || l.qty <= 1} onClick={() => setQty(l, l.qty - 1)}><IconMinus size={16} /></ActionIcon>
                    <Text w={28} ta="center" fw={700}>{formatNumber(l.qty)}</Text>
                    <ActionIcon size="lg" variant="default" aria-label="زیاد" disabled={busy} onClick={() => setQty(l, l.qty + 1)}><IconPlus size={16} /></ActionIcon>
                  </Group>
                ) : <Text fw={700}>×{formatNumber(l.qty)}</Text>}
                {open && canServe && l.status === 'ready' && !l.pending && <Button size="compact-sm" color="green" variant="light" disabled={busy} onClick={() => serveOne(l)}>تحویل شد</Button>}
                {l.pending ? <ActionIcon size="lg" color="red" variant="subtle" aria-label="حذف از صف" onClick={() => dequeue(l.id.slice(8))}><IconTrash size={18} /></ActionIcon> : open && l.status !== 'cancelled' && l.status !== 'served' && can('order.cancel') && <ActionIcon size="lg" color="red" variant="subtle" aria-label="لغو قلم" disabled={busy} onClick={() => cancelLine(l)}><IconTrash size={18} /></ActionIcon>}
              </Group>}
              <Divider mt={open ? 'sm' : 'xs'} />
            </Box>
          ))}
        </Stack>
        <Group justify="space-between"><Text c="dimmed">جمع اقلام</Text><Text>{formatToman(order.subtotal)}</Text></Group>
        {open && !isLocal && can('order.discount') ? (
          <Group justify="space-between" my={6}>
            <Text c="dimmed">تخفیف</Text>
            {can('order.discount.unlimited')
              ? <NumberInput size="sm" w={110} min={0} max={100} suffix="٪" inputMode="numeric" value={order.discountPercent} onBlur={(e) => { const v = Number(e.currentTarget.value.replace(/[^\d]/g, '')); if (v !== order.discountPercent) discount(v); }} />
              : <SegmentedControl value={String(order.discountPercent)} onChange={(v) => discount(Number(v))} data={[{ value: '0', label: '۰' }, { value: '5', label: '۵٪' }, { value: '10', label: '۱۰٪' }]} />}
          </Group>
        ) : order.discount > 0 && <Group justify="space-between"><Text c="dimmed">تخفیف ({formatNumber(order.discountPercent)}٪)</Text><Text>−{formatToman(order.discount)}</Text></Group>}
        <Group justify="space-between" mt={4}><Text fw={800} size="lg">قابل پرداخت</Text><Text fw={800} size="lg" c="orange.8">{formatToman(order.total)}</Text></Group>
        {order.status === 'closed' && !!order.payments?.length && <Stack gap={2} mt={4} aria-label="پرداخت‌ها">{order.payments.map((p) => <Group key={p.id} justify="space-between"><Text size="sm" c="dimmed">{PAY_LABEL[p.method]}{p.tip > 0 ? ` · انعام ${formatToman(p.tip)}` : ''}</Text><Text size="sm">{formatToman(p.amount)}</Text></Group>)}</Stack>}
        <Text size="xs" c="dimmed" mt={6}>برگهٔ داخلی، نه فاکتور رسمی. روش پرداخت هنگام بستن ثبت می‌شود؛ پرداخت با کارت‌خوان خودش جداگانه انجام می‌شود و به آن وصل نیست.</Text>
      </Card>

      {open && can('order.edit') && (mobile
        ? <Button size="lg" variant="light" leftSection={<IconPlus size={20} />} onClick={() => setAdding(true)} disabled={busy}>افزودن آیتم</Button>
        : <>
            <Card withBorder padding="sm"><MenuPicker disabled={busy} onPick={pick} counts={counts} /></Card>
          </>)}

      {mobile && open && <Box pos="fixed" left={0} right={0} p="sm" bg="var(--mantine-color-body)" style={{ bottom: 'calc(60px + env(safe-area-inset-bottom))', zIndex: 110, borderTop: '1px solid var(--mantine-color-default-border)' }}>{actions}</Box>}
      {!mobile && actions}

      <Sheet opened={adding} onClose={() => setAdding(false)} title="افزودن آیتم" full>
        <Stack>
          <MenuPicker disabled={busy} onPick={quickAdd} counts={counts} />
          <Button size="lg" onClick={() => setAdding(false)}>تمام ({formatNumber(newCount)} قلم جدید)</Button>
        </Stack>
      </Sheet>

      <OptionSheet item={choosing} onClose={() => setChoosing(null)} onAdd={addPicked} busy={busy} />

      <Sheet opened={guestOpen} onClose={() => setGuestOpen(false)} title="مشخصات مشتری" size="sm">
        <Stack>
          <TextInput label="نام مشتری" size="md" value={gName} onChange={(e) => setGName(e.currentTarget.value)} maxLength={60} autoComplete="off" />
          <TextInput label="موبایل" size="md" type="tel" inputMode="tel" placeholder="۰۹۱۲۳۴۵۶۷۸۹" value={gPhone} onChange={(e) => setGPhone(e.currentTarget.value)} maxLength={24} autoComplete="off" dir="ltr" styles={{ input: { textAlign: 'right' } }} />
          <Button size="md" onClick={saveGuest} loading={busy}>ذخیره</Button>
        </Stack>
      </Sheet>

      <CloseSheet opened={closing} onClose={() => setClosing(false)} total={order.total} notReady={live.some((l) => l.status !== 'ready' && l.status !== 'served')} busy={busy} onSubmit={close} />
    </Stack>
  );
}
