'use client';
import { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconCheck, IconPlus, IconTrash } from '@tabler/icons-react';
import { formatNumber } from '@narenj/contracts';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from './Sheet';

interface Cat { id: string; name: string }

/** The restaurant's own menu categories: a ready-made set to start with, then rename, reorder, add or remove them freely (a category with dishes cannot be removed). */
export function CategoryManager({ opened, onClose, categories, counts, onChanged }: { opened: boolean; onClose: () => void; categories: Cat[]; counts: Record<string, number>; onChanged: () => void }) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [fresh, setFresh] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (opened) setNames(Object.fromEntries(categories.map((c) => [c.id, c.name]))); }, [opened, categories]);
  const run = async (f: () => Promise<unknown>, ok: string) => { setBusy(true); try { await f(); toastOk(ok); onChanged(); } catch (e) { toastError(e); } finally { setBusy(false); } };
  const move = (i: number, d: -1 | 1) => {
    const ids = categories.map((c) => c.id); const j = i + d; if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => api('/menu/categories/order', { method: 'PUT', body: { ids } }), 'ترتیب دسته‌ها ذخیره شد');
  };
  return (
    <Sheet opened={opened} onClose={onClose} title="دسته‌های منو" size="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">دسته‌ها پیش‌فرض‌اند ولی مال خود شما: نامشان را عوض کنید، جابه‌جا کنید، دستهٔ تازه بسازید یا دستهٔ خالی را حذف کنید. ترتیب اینجا همان ترتیب منوی مشتری و ثبت سفارش است.</Text>
        {categories.map((c, i) => {
          const n = counts[c.id] ?? 0, edited = (names[c.id] ?? c.name).trim() !== c.name && (names[c.id] ?? '').trim().length > 0;
          return (
            <Group key={c.id} gap={6} wrap="nowrap" align="center">
              <Stack gap={0}>
                <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`بالا بردن ${c.name}`} disabled={busy || i === 0} onClick={() => move(i, -1)}><IconArrowUp size={16} /></ActionIcon>
                <ActionIcon size="sm" variant="subtle" color="gray" aria-label={`پایین بردن ${c.name}`} disabled={busy || i === categories.length - 1} onClick={() => move(i, 1)}><IconArrowDown size={16} /></ActionIcon>
              </Stack>
              <TextInput flex={1} size="md" aria-label={`نام دستهٔ ${c.name}`} maxLength={60} value={names[c.id] ?? c.name} onChange={(e) => setNames({ ...names, [c.id]: e.currentTarget.value })}
                onKeyDown={(e) => { if (e.key === 'Enter' && edited) void run(() => api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { name: names[c.id].trim() } }), 'نام دسته عوض شد'); }}
                description={`${formatNumber(n)} غذا`} />
              {edited && <ActionIcon size="lg" color="teal" variant="light" aria-label="ذخیرهٔ نام" loading={busy} onClick={() => run(() => api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { name: names[c.id].trim() } }), 'نام دسته عوض شد')}><IconCheck size={18} /></ActionIcon>}
              <Tooltip label={n > 0 ? 'اول غذاهای این دسته را به دستهٔ دیگری ببرید' : 'حذف دستهٔ خالی'}>
                <span><ActionIcon size="lg" color="red" variant="subtle" aria-label={`حذف دستهٔ ${c.name}`} disabled={busy || n > 0} onClick={() => run(() => api(`/menu/categories/${c.id}`, { method: 'DELETE' }), 'دسته حذف شد')}><IconTrash size={18} /></ActionIcon></span>
              </Tooltip>
            </Group>);
        })}
        <Group gap="xs" wrap="nowrap" align="flex-end" mt="xs">
          <TextInput flex={1} size="md" label="دستهٔ تازه" placeholder="مثلاً صبحانه یا پیتزا" maxLength={60} value={fresh} onChange={(e) => setFresh(e.currentTarget.value)} />
          <Button size="md" leftSection={<IconPlus size={16} />} loading={busy} disabled={fresh.trim().length === 0} onClick={() => run(async () => { await api('/menu/categories', { body: { name: fresh.trim() } }); setFresh(''); }, 'دسته ساخته شد')}>افزودن</Button>
        </Group>
      </Stack>
    </Sheet>
  );
}
