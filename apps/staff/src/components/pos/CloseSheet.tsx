'use client';
import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Button, Group, NumberInput, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconPlus, IconTrash } from '@tabler/icons-react';
import { PAY_LABEL, formatToman, type PayMethod } from '@narenj/contracts';
import { Sheet } from '@/components/Sheet';

export interface CloseBody { method?: PayMethod; tip?: number; payments?: { method: PayMethod; amount: number; tip?: number }[] }
type Row = { method: PayMethod; amount: number | string; tip: number | string };
const METHODS = (['cash', 'card', 'other'] as const).map((m) => ({ value: m, label: PAY_LABEL[m] }));
const n = (v: number | string) => (v === '' ? 0 : Number(v) || 0);

/** How was the bill paid? One tap for a single method, or split it across methods; the parts must add up to the total exactly. */
export function CloseSheet({ opened, onClose, total, notReady, busy, onSubmit }: { opened: boolean; onClose: () => void; total: number; notReady: boolean; busy: boolean; onSubmit: (b: CloseBody) => void }) {
  const [mode, setMode] = useState<'cash' | 'card' | 'split'>('cash');
  const [tip, setTip] = useState<number | string>('');
  const [given, setGiven] = useState<number | string>('');
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { if (opened) { setMode('cash'); setTip(''); setGiven(''); setRows([{ method: 'cash', amount: '', tip: '' }, { method: 'card', amount: '', tip: '' }]); } }, [opened]);

  const paid = rows.reduce((s, r) => s + n(r.amount), 0), left = total - paid;
  const change = mode === 'cash' && n(given) > total ? n(given) - total : 0;
  const ok = total === 0 || mode !== 'split' || (left === 0 && rows.every((r) => n(r.amount) > 0));
  const setRow = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const submit = () => {
    if (total === 0) return onSubmit({});
    if (mode === 'split') return onSubmit({ payments: rows.map((r) => ({ method: r.method, amount: n(r.amount), tip: n(r.tip) })) });
    onSubmit({ method: mode, tip: n(tip) });
  };

  return (
    <Sheet opened={opened} onClose={onClose} title="بستن صورتحساب" size="sm">
      <Stack>
        {notReady && <Alert color="orange" icon={<IconAlertTriangle />} variant="light">همهٔ اقلام هنوز آماده نشده‌اند؛ سیستم بستن را رد می‌کند مگر دسترسی ویژه داشته باشید.</Alert>}
        <Text c="dimmed" size="sm">مبلغ قابل دریافت از مشتری</Text>
        <Text fw={800} fz={32} ta="center" c="orange.8" mt={-8}>{formatToman(total)}</Text>
        {total === 0 ? <Text size="sm" c="dimmed" ta="center">این صورتحساب رایگان است و پرداختی ندارد.</Text> : (
          <>
            <SegmentedControl fullWidth size="md" value={mode} onChange={(v) => setMode(v as typeof mode)} aria-label="روش پرداخت"
              data={[{ value: 'cash', label: 'نقد' }, { value: 'card', label: 'کارت' }, { value: 'split', label: 'تقسیم' }]} />
            {mode !== 'split' ? (
              <Stack gap="xs">
                {mode === 'cash' && <NumberInput hideControls size="md" inputMode="numeric" label="مبلغ دریافتی از مشتری (اختیاری)" description={change ? undefined : 'برای محاسبهٔ باقی‌مانده'} suffix=" تومان" thousandSeparator="٬" min={0} value={given} onChange={setGiven} />}
                {change > 0 && <Text fw={700} c="teal.8">باقی‌مانده برای مشتری: {formatToman(change)}</Text>}
                <NumberInput hideControls size="md" inputMode="numeric" label="انعام (اختیاری)" description="جدا از فروش ثبت می‌شود" suffix=" تومان" thousandSeparator="٬" min={0} value={tip} onChange={setTip} />
              </Stack>
            ) : (
              <Stack gap="xs">
                {rows.map((r, i) => (
                  <Stack key={i} gap={4}>
                  <Group gap="xs" align="flex-end" wrap="nowrap">
                    <Select w={96} size="md" aria-label="روش" data={METHODS} allowDeselect={false} comboboxProps={{ zIndex: 400 }} value={r.method} onChange={(v) => setRow(i, { method: (v as PayMethod) ?? 'cash' })} />
                    <NumberInput hideControls style={{ flex: 1 }} size="md" inputMode="numeric" aria-label={`مبلغ ${i + 1}`} placeholder="مبلغ" thousandSeparator="٬" min={0} value={r.amount} onChange={(v) => setRow(i, { amount: v })} />
                    {rows.length > 2 && <ActionIcon size={42} variant="subtle" color="red" aria-label="حذف" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><IconTrash size={18} /></ActionIcon>}
                  </Group>
                  <NumberInput hideControls size="sm" inputMode="numeric" aria-label={`انعام ${i + 1}`} placeholder="انعام این پرداخت (اختیاری)" suffix=" تومان" thousandSeparator="٬" min={0} value={r.tip} onChange={(v) => setRow(i, { tip: v })} />
                  </Stack>
                ))}
                <Group justify="space-between">
                  {rows.length < 6 ? <Button variant="subtle" size="compact-md" leftSection={<IconPlus size={16} />} onClick={() => setRows((rs) => [...rs, { method: 'cash', amount: '', tip: '' }])}>روش دیگر</Button> : <span />}
                  <Button variant="subtle" size="compact-md" disabled={left <= 0} onClick={() => { const i = rows.findIndex((r) => n(r.amount) === 0); if (i >= 0) setRow(i, { amount: left }); }}>پر کردن باقی‌مانده</Button>
                </Group>
                <Text fw={600} c={left === 0 ? 'teal.8' : 'red.7'} aria-live="polite">{left === 0 ? 'جمع پرداخت‌ها برابر است' : left > 0 ? `${formatToman(left)} باقی مانده` : `${formatToman(-left)} بیشتر از مبلغ`}</Text>
              </Stack>
            )}
          </>
        )}
        <Text size="xs" c="dimmed">اگر در همین لحظه قلمی اضافه یا تخفیف عوض شود، سیستم بستن را رد می‌کند تا مبلغ اشتباه ثبت نشود. بعد از بستن، پرداخت قابل ویرایش نیست.</Text>
        <Button size="lg" onClick={submit} loading={busy} disabled={!ok} color="teal">ثبت پرداخت و بستن</Button>
      </Stack>
    </Sheet>
  );
}
