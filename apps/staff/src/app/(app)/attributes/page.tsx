'use client';
import { useState } from 'react';
import { Badge, Button, Card, Group, Select, SimpleGrid, Stack, Switch, TagsInput, Text, TextInput, Title } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AttrDef, AttrOption, AttrType } from '@narenj/contracts';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

const TYPE_LABEL: Record<AttrType, string> = { text: 'متن', number: 'عدد', boolean: 'بله/خیر', select: 'انتخاب یکی', multiselect: 'چند برچسب' };
type Preset = Omit<AttrDef, 'id' | 'active' | 'sort'>;

/**
 * The restaurant's own item attributes: calories, spice level, "halal", house tags, an internal kitchen note... Each one has a type, an optional unit,
 * options (for choices and tags) and whether customers see it. Switching one off hides it without losing what items already hold.
 */
export default function AttributesPage() {
  const qc = useQueryClient();
  const defs = useQuery({ queryKey: ['attr-defs'], queryFn: () => api<AttrDef[]>('/menu/attributes') });
  const presets = useQuery({ queryKey: ['attr-presets'], queryFn: () => api<Preset[]>('/menu/attributes/presets') });
  const [form, setForm] = useState<{ key: string; label: string; type: AttrType; unit: string; options: string[]; customerVisible: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['attr-defs'] });
  const have = new Set((defs.data ?? []).map((d) => d.key));
  const run = async (f: () => Promise<unknown>, ok = 'ذخیره شد') => { try { await f(); toastOk(ok); refresh(); } catch (e) { toastError(e); } };
  const patch = (d: AttrDef, body: object) => run(() => api(`/menu/attributes/${d.id}`, { method: 'PATCH', body }));
  /** Option values are internal (Latin); the owner only types the labels. */
  const toOptions = (labels: string[], old: AttrOption[] = []): AttrOption[] => labels.map((l, i) => old.find((o) => o.label === l) ?? { value: `o${Date.now().toString(36)}${i}`, label: l });

  async function create() {
    if (!form) return;
    setBusy(true);
    await run(() => api('/menu/attributes', { body: { key: form.key, label: form.label, type: form.type, unit: form.unit, options: ['select', 'multiselect'].includes(form.type) ? toOptions(form.options) : [], customerVisible: form.customerVisible } }), 'ویژگی اضافه شد');
    setBusy(false); setForm(null);
  }

  return (
    <Stack>
      <Group justify="space-between"><Title order={3}>ویژگی‌ها و برچسب‌های آیتم</Title><Button leftSection={<IconPlus size={18} />} onClick={() => setForm({ key: '', label: '', type: 'text', unit: '', options: [], customerVisible: true })}>ویژگی جدید</Button></Group>
      <Text size="sm" c="dimmed">هر مجموعه ویژگی‌های خودش را تعریف می‌کند؛ بعد در ویرایش هر آیتم پر می‌شود و (اگر بخواهید) به مشتری هم نشان داده می‌شود. نوع و کلید ویژگی بعد از ساخت عوض نمی‌شود چون آیتم‌ها به آن وابسته‌اند؛ برای کنار گذاشتن آن را غیرفعال کنید.</Text>
      {(defs.data ?? []).length === 0 && <Text c="dimmed" ta="center" py="md">هنوز ویژگی‌ای تعریف نشده. از آماده‌ها شروع کنید یا ویژگی جدید بسازید.</Text>}
      {(defs.data ?? []).map((d) => (
        <Card key={d.id} withBorder padding="sm" style={{ opacity: d.active ? 1 : 0.6 }}>
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <div>
              <Group gap={8}><Text fw={700}>{d.label}</Text><Badge size="sm" variant="light" color="gray">{TYPE_LABEL[d.type]}{d.unit ? ` · ${d.unit}` : ''}</Badge><Text size="xs" c="dimmed" dir="ltr">{d.key}</Text></Group>
              {d.options.length > 0 && <Group gap={4} mt={4}>{d.options.map((o) => <Badge key={o.value} variant="outline" color="teal" size="sm">{o.label}</Badge>)}</Group>}
            </div>
            <Stack gap={4} align="flex-end">
              <Switch size="md" label="فعال" checked={d.active} onChange={(e) => patch(d, { active: e.currentTarget.checked })} />
              <Switch size="md" label="نمایش به مشتری" checked={d.customerVisible} onChange={(e) => patch(d, { customerVisible: e.currentTarget.checked })} />
            </Stack>
          </Group>
          {(d.type === 'select' || d.type === 'multiselect') && (
            <TagsInput mt="xs" size="md" label="گزینه‌ها" description="گزینه‌ای که آیتم‌ها دارند را نمی‌شود برداشت" value={d.options.map((o) => o.label)}
              onChange={(v) => { if (v.length) run(() => api(`/menu/attributes/${d.id}`, { method: 'PATCH', body: { options: toOptions(v, d.options) } })); }} />
          )}
        </Card>
      ))}
      {(presets.data ?? []).some((p) => !have.has(p.key)) && (
        <Stack gap="xs">
          <Text fw={600}>آماده‌ها (با یک کلیک)</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            {(presets.data ?? []).filter((p) => !have.has(p.key)).map((p) => (
              <Card key={p.key} withBorder padding="xs"><Group justify="space-between" wrap="nowrap"><div><Text fw={600} size="sm">{p.label}</Text><Text size="xs" c="dimmed">{TYPE_LABEL[p.type]}{p.unit ? ` · ${p.unit}` : ''}{p.options.length ? ` · ${p.options.map((o) => o.label).join('، ')}` : ''}</Text></div>
                <Button size="compact-sm" variant="light" onClick={() => run(() => api('/menu/attributes', { body: p }), 'اضافه شد')}>افزودن</Button></Group></Card>
            ))}
          </SimpleGrid>
        </Stack>
      )}
      <Sheet opened={!!form} onClose={() => setForm(null)} title="ویژگی جدید">
        {form && <Stack>
          <TextInput size="md" label="نام (فارسی)" value={form.label} onChange={(e) => setForm({ ...form, label: e.currentTarget.value })} maxLength={40} />
          <TextInput size="md" label="کلید لاتین" description="فقط حرف کوچک، عدد و _ ؛ بعداً عوض نمی‌شود" dir="ltr" value={form.key} onChange={(e) => setForm({ ...form, key: e.currentTarget.value.toLowerCase() })} maxLength={30} autoCapitalize="none" autoComplete="off" />
          <Select size="md" label="نوع" allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={(Object.keys(TYPE_LABEL) as AttrType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }))} value={form.type} onChange={(v) => setForm({ ...form, type: (v as AttrType) ?? 'text' })} />
          {form.type === 'number' && <TextInput size="md" label="واحد (اختیاری)" placeholder="مثلاً mg یا g" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.currentTarget.value })} maxLength={12} />}
          {(form.type === 'select' || form.type === 'multiselect') && <TagsInput size="md" label="گزینه‌ها" description="بعد از هر گزینه Enter بزنید" value={form.options} onChange={(v) => setForm({ ...form, options: v })} />}
          <Switch size="md" label="به مشتری نشان داده شود" checked={form.customerVisible} onChange={(e) => setForm({ ...form, customerVisible: e.currentTarget.checked })} />
          <Button size="md" onClick={create} loading={busy} disabled={!form.label.trim() || !/^[a-z][a-z0-9_]{1,29}$/.test(form.key) || (['select', 'multiselect'].includes(form.type) && form.options.length === 0)}>ساخت</Button>
        </Stack>}
      </Sheet>
    </Stack>
  );
}
