'use client';
import { BarChart } from '@mantine/charts';
import Link from 'next/link';
import { Alert, Badge, Card, Group, Progress, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { UNIT_LABEL, formatDate, formatDateTime, formatDay, formatNumber, formatToman, type StaffReportRow } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useStock } from '@/lib/hooks';
import { DayClose } from '@/components/DayClose';
import { OverviewCard } from '@/components/OverviewCard';

interface Summary { daily: { day: string; orders: number; revenue: number }[]; top: { name: string; qty: number; gross: number }[] }
interface AuditRow { id: number; action: string; entity: string; at: string; by: string | null; detail: Record<string, unknown> }
const ACTION_LABEL: Record<string, string> = {
  'order.close': 'بستن سفارش', 'order.discount': 'تخفیف', 'order.cancel': 'لغو سفارش', 'order.customer': 'ثبت مشخصات مشتری روی سفارش', 'line.cancel': 'لغو قلم', 'line.cancel_started': 'لغو قلم در حال پخت',
  'item.price_change': 'تغییر قیمت', 'item.update': 'ویرایش آیتم', 'item.create': 'آیتم جدید', 'item.options': 'ویرایش اندازه‌ها و افزودنی‌ها', 'category.create': 'دستهٔ جدید منو', 'category.rename': 'تغییر نام دستهٔ منو', 'category.reorder': 'تغییر ترتیب دسته‌های منو', 'category.delete': 'حذف دستهٔ منو',
  'recipe.update': 'ویرایش دستور پخت', 'variant_recipe.update': 'مصرف انبار اندازه', 'addon_recipe.update': 'مصرف انبار افزودنی',
  'branch_item.price': 'قیمت ویژهٔ شعبه', 'branch_item.availability': 'موجود/ناموجود کردن آیتم',
  'ingredient.create': 'ماده جدید در انبار', 'ingredient.update': 'ویرایش ماده انبار', 'cash.count': 'ثبت شمارش صندوق',
  'attribute.create': 'ویژگی جدید برای آیتم‌ها', 'attribute.update': 'ویرایش ویژگی آیتم‌ها', 'branding.update': 'تغییر ظاهر منوی مشتری',
  'notify.rule': 'تغییر قواعد اعلان', 'notify.channel_create': 'افزودن مقصد بیرونی اعلان', 'notify.channel_update': 'ویرایش مقصد بیرونی اعلان', 'notify.channel_delete': 'حذف مقصد بیرونی اعلان',
  'role.create': 'نقش جدید', 'role.update': 'ویرایش نقش', 'role.delete': 'حذف نقش', 'role.permissions': 'تغییر دسترسی‌های نقش',
  'branch.create': 'شعبهٔ جدید', 'branch.rename': 'تغییر نام شعبه',
  'user.create': 'کارمند جدید', 'user.invite': 'دعوت به مجموعه', 'user.password_change': 'تغییر گذرواژهٔ خود', 'user.password_reset': 'تعیین گذرواژهٔ جدید برای کارمند',
};

export default function DashboardPage() {
  const { branchId, branchName, can } = useSession();
  const { data, isError } = useQuery({ queryKey: ['summary', branchId], queryFn: () => api<Summary>('/reports/summary?days=14'), refetchInterval: 30_000 });
  const audit = useQuery({ queryKey: ['audit'], queryFn: () => api<AuditRow[]>('/audit?limit=25'), refetchInterval: 30_000, enabled: can('audit.view') });
  const staff = useQuery({ queryKey: ['staff-report', branchId], queryFn: () => api<StaffReportRow[]>('/reports/staff?days=14'), refetchInterval: 30_000 });
  const { data: stock = [] } = useStock();
  const daily = data?.daily ?? [];
  const total = daily.reduce((s, d) => s + d.revenue, 0), orders = daily.reduce((s, d) => s + d.orders, 0);
  const last = daily[daily.length - 1];

  return (
    <Stack>
      <OverviewCard />
      <DayClose />
      <Title order={3} mt="md">گزارش شعبهٔ {branchName} — ۱۴ روز اخیر</Title>
      {isError && <Alert color="red" title="گزارش بارگذاری نشد">اتصال را بررسی کنید؛ هر چند ثانیه دوباره تلاش می‌شود. تا آن موقع عددها خالی‌اند، نه صفر واقعی.</Alert>}
      {!data && !isError && <Text c="dimmed" size="sm">در حال بارگذاری…</Text>}
      <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="xs">
        <Card withBorder><Text c="dimmed" size="sm">فروش ۱۴ روز</Text><Text fw={800} fz={22}>{formatToman(total)}</Text></Card>
        <Card withBorder><Text c="dimmed" size="sm">تعداد سفارش بسته‌شده</Text><Text fw={800} fz={22}>{formatNumber(orders)}</Text></Card>
        <Card withBorder><Text c="dimmed" size="sm">میانگین هر سفارش</Text><Text fw={800} fz={22}>{formatToman(orders ? Math.round(total / orders) : 0)}</Text></Card>
      </SimpleGrid>
      <Card withBorder>
        <Text fw={600} mb="xs">فروش روزانه (تومان) {last && <Text span c="dimmed" size="xs">· آخرین روز ثبت‌شده: {formatDate(last.day)}</Text>}</Text>
        <BarChart h={220} dir="ltr" data={daily.map((d) => ({ روز: formatDay(d.day), فروش: d.revenue }))} dataKey="روز" series={[{ name: 'فروش', color: 'orange.6' }]}
          valueFormatter={(v) => formatNumber(v)} tickLine="y" />
      </Card>
      <Card withBorder><Text fw={600} mb="xs">عملکرد هر کارمند (۱۴ روز)</Text>
        {(staff.data ?? []).length === 0 && <Text c="dimmed" size="sm">در این بازه سفارشی بسته نشده است</Text>}
        <Stack gap="xs">{(staff.data ?? []).map((r) => (
          <Group key={r.userId} justify="space-between" wrap="nowrap" align="flex-start">
            <div><Text fw={600}>{r.name}</Text><Text size="xs" c="dimmed">{formatNumber(r.orders)} سفارش · میانگین {formatToman(r.avgTicket)}</Text></div>
            <div style={{ textAlign: 'end' }}><Text fw={700}>{formatToman(r.revenue)}</Text><Text size="xs" c="dimmed">تخفیف {formatToman(r.discounts)} · {formatNumber(r.cancels)} لغو</Text></div>
          </Group>))}</Stack></Card>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder><Text fw={600} mb="xs">پرفروش‌ترین‌ها</Text>
          {(data?.top ?? []).length === 0 && <Text c="dimmed" size="sm">هنوز فروشی ثبت نشده است</Text>}
          <Table verticalSpacing={4}><Table.Tbody>{(data?.top ?? []).map((t) => <Table.Tr key={t.name}><Table.Td>{t.name}</Table.Td><Table.Td ta="end">{formatNumber(t.qty)} عدد</Table.Td><Table.Td ta="end" c="dimmed">{formatToman(t.gross)}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Card>
        <Card withBorder><Text fw={600}>کم‌موجودی‌ها</Text><Text size="xs" c="dimmed" mb="xs">موادی که موجودی‌شان به «حد سفارش» رسیده یا کمتر شده است؛ وقت خرید است.</Text>
          {stock.filter((s) => s.low).length === 0 && <Text c="dimmed" size="sm">همه چیز بالاتر از حد سفارش است</Text>}
          <Stack gap="sm">{[...stock].filter((s) => s.low).sort((a, b) => a.balance / (a.parLevel || 1) - b.balance / (b.parLevel || 1)).map((s) => {
            const out = s.balance <= 0, unit = UNIT_LABEL[s.unit], pct = s.parLevel > 0 ? Math.max(0, Math.min(100, (s.balance / s.parLevel) * 100)) : 0;
            return (
              <div key={s.id}>
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Text size="sm" fw={600} component={Link} href={`/stock/${s.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>{s.name}</Text>
                  <Badge color={out ? 'red' : 'orange'} variant="light" style={{ flex: 'none' }}>{s.negative ? 'منفی؛ ثبت ورود کالا لازم است' : out ? 'تمام شد' : 'کم است'}</Badge>
                </Group>
                <Progress value={pct} color={out ? 'red' : 'orange'} size="sm" my={4} aria-label={`موجودی ${s.name} نسبت به حد سفارش`} />
                <Text size="xs" c="dimmed">موجودی: <b>{formatNumber(s.balance, 1)}</b> {unit} · حد سفارش: {formatNumber(s.parLevel)} {unit}</Text>
              </div>);
          })}</Stack></Card>
      </SimpleGrid>
      {can('audit.view') && <Card withBorder><Text fw={600} mb="xs">رویدادهای حساس اخیر (قیمت، تخفیف، لغو، دستور پخت)</Text>
        {(audit.data ?? []).length === 0 && <Text c="dimmed" size="sm">رویداد حساسی ثبت نشده است</Text>}
        <Table.ScrollContainer minWidth={520}><Table verticalSpacing={4}><Table.Tbody>
          {(audit.data ?? []).map((a) => <Table.Tr key={a.id}><Table.Td><Text size="xs" c="dimmed">{formatDateTime(a.at)}</Text></Table.Td><Table.Td>{a.by ?? '—'}</Table.Td><Table.Td><Badge variant="light" color="gray">{ACTION_LABEL[a.action] ?? 'تغییر در سامانه'}</Badge></Table.Td></Table.Tr>)}
        </Table.Tbody></Table></Table.ScrollContainer></Card>}
    </Stack>
  );
}
