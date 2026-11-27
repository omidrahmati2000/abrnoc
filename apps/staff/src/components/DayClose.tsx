'use client';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, NumberInput, SimpleGrid, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAY_LABEL, formatNumber, formatTime, formatToman, type DayClose as Report, type PaidByMethod } from '@narenj/contracts';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { useSession } from '@/lib/session';

const METHODS = ['cash', 'card', 'other', 'legacy'] as const;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());   // YYYY-MM-DD, Tehran calendar day

/** End-of-day cash-up: what was sold and how it was collected. A manager sees every cashier, a cashier only their own bills. */
export function DayClose() {
  const { branchId, branchName } = useSession();
  const [day, setDay] = useState(today());
  const [cash, setCash] = useState<number | string>('');
  const [terminal, setTerminal] = useState<number | string>('');
  const [note, setNote] = useState('');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['day-close', branchId, day], queryFn: () => api<Report>(`/reports/day-close?day=${day}`), refetchInterval: 30_000 });
  const r = q.data;
  const save = useMutation({
    mutationFn: () => api('/cash-counts', { body: { day, ...(cash !== '' ? { cash: Number(cash) } : {}), ...(terminal !== '' ? { card: Number(terminal) } : {}), note } }),
    onSuccess: () => { toastOk('شمارش ثبت شد'); setCash(''); setTerminal(''); setNote(''); void qc.invalidateQueries({ queryKey: ['day-close'] }); },
    onError: toastError,
  });
  const cells = (p: PaidByMethod) => METHODS.filter((m) => m !== 'legacy' || p.legacy > 0).map((m) => (
    <Card key={m} withBorder padding="sm"><Text size="xs" c="dimmed">{PAY_LABEL[m]}</Text><Text fw={800} fz={18}>{formatToman(p[m])}</Text></Card>));
  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-end">
        <div><Title order={4}>بستن صندوق — {branchName}</Title><Text size="xs" c="dimmed">{r?.scope === 'mine' ? 'فقط صورتحساب‌هایی که با حساب شما بسته شده‌اند' : 'همهٔ صندوق‌داران این شعبه'}</Text></div>
        <TextInput type="date" size="sm" aria-label="روز" value={day} max={today()} onChange={(e) => e.currentTarget.value && setDay(e.currentTarget.value)} />
      </Group>
      {q.isError && <Alert color="red" variant="light">گزارش بارگذاری نشد.</Alert>}
      {r && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
            <Card withBorder padding="sm"><Text size="xs" c="dimmed">فروش خالص ({formatNumber(r.orders)} سفارش)</Text><Text fw={800} fz={18}>{formatToman(r.net)}</Text></Card>
            {cells(r.paid)}
            <Card withBorder padding="sm"><Text size="xs" c="dimmed">انعام (جدا از فروش)</Text><Text fw={800} fz={18}>{formatToman(r.tips)}</Text></Card>
          </SimpleGrid>
          {r.difference !== 0 ? <Alert color="red" variant="light">اختلاف فروش و دریافتی: {formatToman(r.difference)}</Alert>
            : r.orders > 0 && <Text size="xs" c="teal.8">فروش و دریافتی برابرند.</Text>}
          {r.orders === 0 && <Text size="sm" c="dimmed" ta="center" py="sm">در این روز صورتحسابی بسته نشده است.</Text>}
          {r.orders > 0 && (
            <Card withBorder padding="sm">
              <Text fw={600}>مقایسه با شمارش واقعی</Text>
              <Text size="xs" c="dimmed" mb="xs">این گزارش فقط آنچه صندوق‌دار «ثبت» کرده را نشان می‌دهد، نه پولی که در کشو هست. شمارش خودتان را بنویسید و ثبت کنید؛ اختلاف همراه آن ذخیره می‌شود (ثبت دوباره = اصلاح؛ آخرین شمارش معتبر است و قبلی‌ها در تاریخچه می‌مانند).</Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <div>
                  <NumberInput hideControls size="md" inputMode="numeric" label="نقد شمرده‌شده در کشو" suffix=" تومان" thousandSeparator="٬" min={0} value={cash} onChange={setCash} />
                  {cash !== '' && <Diff counted={Number(cash)} expected={r.paid.cash} />}
                </div>
                <div>
                  <NumberInput hideControls size="md" inputMode="numeric" label="جمع کارت‌خوان (رسید پایان روز)" suffix=" تومان" thousandSeparator="٬" min={0} value={terminal} onChange={setTerminal} />
                  {terminal !== '' && <Diff counted={Number(terminal)} expected={r.paid.card} />}
                </div>
              </SimpleGrid>
              <TextInput size="md" mt="xs" label="توضیح (اختیاری)" maxLength={200} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
              <Group justify="space-between" mt="xs" align="center">
                <Text size="xs" c="dimmed">انعام نقدی در سیستم ثبت نمی‌شود؛ اگر در کشو هست، از شمارش کم کنید.</Text>
                <Button size="md" onClick={() => save.mutate()} loading={save.isPending} disabled={cash === '' && terminal === ''}>ثبت شمارش</Button>
              </Group>
              {r.counts.length > 0 && (
                <Stack gap={4} mt="sm" aria-label="شمارش‌های ثبت‌شده">
                  <Text size="sm" fw={600}>شمارش‌های ثبت‌شده</Text>
                  {r.counts.map((c) => (
                    <Group key={`${c.userId}-${c.scope}`} justify="space-between" wrap="nowrap" align="flex-start" style={{ borderTop: '1px solid var(--mantine-color-default-border)', paddingTop: 6 }}>
                      <Text size="xs" c="dimmed">{c.name} · {c.scope === 'branch' ? 'کل شعبه' : 'کشوی خودش'} · {formatTime(c.at)}{c.note ? ` · ${c.note}` : ''}</Text>
                      <Group gap={8} wrap="nowrap">
                        {c.diff.cash !== null && <Badge variant="light" color={c.diff.cash === 0 ? 'teal' : 'red'}>نقد {c.diff.cash === 0 ? 'برابر' : `${c.diff.cash > 0 ? '+' : '−'}${formatToman(Math.abs(c.diff.cash))}`}</Badge>}
                        {c.diff.card !== null && <Badge variant="light" color={c.diff.card === 0 ? 'teal' : 'red'}>کارت {c.diff.card === 0 ? 'برابر' : `${c.diff.card > 0 ? '+' : '−'}${formatToman(Math.abs(c.diff.card))}`}</Badge>}
                      </Group>
                    </Group>
                  ))}
                </Stack>
              )}
            </Card>
          )}
          {r.scope === 'branch' && r.cashiers.length > 0 && (
            <Table.ScrollContainer minWidth={480}>
              <Table verticalSpacing="xs" striped><Table.Thead><Table.Tr><Table.Th>صندوق‌دار</Table.Th><Table.Th>سفارش</Table.Th><Table.Th>فروش</Table.Th><Table.Th>نقد</Table.Th><Table.Th>کارت</Table.Th><Table.Th>سایر</Table.Th><Table.Th>انعام</Table.Th></Table.Tr></Table.Thead>
                <Table.Tbody>{r.cashiers.map((c) => (
                  <Table.Tr key={c.userId}><Table.Td>{c.name || '—'}</Table.Td><Table.Td>{formatNumber(c.orders)}</Table.Td><Table.Td>{formatToman(c.net)}</Table.Td>
                    <Table.Td>{formatToman(c.paid.cash)}</Table.Td><Table.Td>{formatToman(c.paid.card)}</Table.Td><Table.Td>{formatToman(c.paid.other + c.paid.legacy)}{c.paid.legacy > 0 && <Badge ms={4} size="xs" variant="light" color="gray">قدیمی</Badge>}</Table.Td><Table.Td>{formatToman(c.tips)}</Table.Td></Table.Tr>))}
                </Table.Tbody></Table>
            </Table.ScrollContainer>
          )}
        </>
      )}
    </Stack>
  );
}

function Diff({ counted, expected }: { counted: number; expected: number }) {
  const d = counted - expected;
  return <Text size="sm" fw={600} mt={4} c={d === 0 ? 'teal.8' : 'red.7'} aria-live="polite">{d === 0 ? 'برابر است' : d > 0 ? `${formatToman(d)} بیشتر از ثبت‌شده` : `${formatToman(-d)} کمتر از ثبت‌شده`} <Text span size="xs" c="dimmed">(ثبت‌شده: {formatToman(expected)})</Text></Text>;
}
