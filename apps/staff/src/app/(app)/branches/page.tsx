'use client';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconExternalLink, IconPlus, IconPencil } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDate, formatNumber } from '@narenj/contracts';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

interface BranchRow { id: string; name: string; qrToken: string; createdAt: string; staff: number }

/** The owner grows the restaurant here: a new branch shares the menu and recipes, and has its own orders, stock, staff and QR link. */
export default function BranchesPage() {
  const qc = useQueryClient();
  const { data = [], isLoading, isError } = useQuery({ queryKey: ['branches'], queryFn: () => api<BranchRow[]>('/branches') });
  const [form, setForm] = useState<{ id: string | null; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!form) return;
    setBusy(true);
    try {
      if (form.id) await api(`/branches/${form.id}`, { method: 'PATCH', body: { name: form.name } });
      else await api('/branches', { body: { name: form.name } });
      toastOk(form.id ? 'نام شعبه عوض شد' : 'شعبهٔ تازه ساخته شد');
      setForm(null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['branches'] }), qc.invalidateQueries({ queryKey: ['me'] })]);      // the branch picker updates at once
    } catch (e) { toastError(e); } finally { setBusy(false); }
  }

  return (
    <Stack>
      <Group justify="space-between" wrap="nowrap">
        <Title order={3}>شعبه‌ها</Title>
        <Button leftSection={<IconPlus size={18} />} onClick={() => setForm({ id: null, name: '' })}>شعبهٔ جدید</Button>
      </Group>
      <Alert variant="light" color="orange" title="شعبهٔ تازه چه چیزی دارد؟">
        منو، قیمت‌ها و دستور پخت‌ها بین همهٔ شعبه‌ها مشترک است. اما <b>سفارش‌ها، شمارهٔ سفارش، انبار، کارکنان و لینک QR</b> هر شعبه جداست. بعد از ساختن شعبه: ۱) انباردار آن شعبه موجودی اولیه را با «شمارش» وارد کند، ۲) از «کارکنان» افراد را به شعبه نقش بدهید، ۳) QR شعبه را چاپ کنید. هشدارها و دسترسی مالک خودبه‌خود شعبهٔ تازه را هم می‌گیرند.
      </Alert>
      {isLoading && <Text c="dimmed">در حال بارگذاری…</Text>}
      {isError && <Alert color="red" variant="light">فهرست شعبه‌ها بارگذاری نشد؛ اتصال را بررسی کنید و صفحه را تازه کنید.</Alert>}
      {data.map((b) => (
        <Card key={b.id} withBorder padding="md">
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <div style={{ minWidth: 0 }}>
              <Text fw={700} size="lg">{b.name}</Text>
              <Group gap={6} mt={4}><Badge variant="light" color="gray">{formatNumber(b.staff)} نفر کارمند</Badge><Text size="xs" c="dimmed">ساخته شده {formatDate(b.createdAt)}</Text></Group>
            </div>
            <Group gap="xs" wrap="nowrap">
              <Button size="compact-sm" variant="default" leftSection={<IconPencil size={14} />} onClick={() => setForm({ id: b.id, name: b.name })}>تغییر نام</Button>
              <Button size="compact-sm" variant="light" component="a" href={`/m/${b.qrToken}`} target="_blank" leftSection={<IconExternalLink size={14} />}>منوی QR</Button>
            </Group>
          </Group>
        </Card>
      ))}
      <Sheet opened={!!form} onClose={() => setForm(null)} title={form?.id ? 'تغییر نام شعبه' : 'شعبهٔ جدید'} size="sm">
        <Stack>
          <TextInput size="md" label="نام شعبه" placeholder="مثلاً سعادت‌آباد" maxLength={60} value={form?.name ?? ''} onChange={(e) => setForm(form && { ...form, name: e.currentTarget.value })} data-autofocus />
          <Button size="md" loading={busy} disabled={(form?.name.trim().length ?? 0) < 2} onClick={save}>{form?.id ? 'ذخیره' : 'ساختن شعبه'}</Button>
        </Stack>
      </Sheet>
    </Stack>
  );
}
