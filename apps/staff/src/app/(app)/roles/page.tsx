'use client';
import { useMemo, useState } from 'react';
import { Accordion, Alert, Badge, Button, Checkbox, Group, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconLock, IconPlus, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatNumber, type PermissionInfo, type RoleInfo } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

function PermissionPicker({ catalog, value, onChange, disabled, mine }: { catalog: PermissionInfo[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; mine: Set<string> }) {
  const groups = useMemo(() => { const m = new Map<string, PermissionInfo[]>(); catalog.forEach((p) => m.set(p.module, [...(m.get(p.module) ?? []), p]));
    const ORDER = ['سفارش', 'منو', 'آشپزخانه', 'انبار', 'گزارش', 'هوش مصنوعی', 'مدیریت'];   // by how often owners touch them
    return [...m.entries()].sort((a, b) => (ORDER.indexOf(a[0]) + 1 || 99) - (ORDER.indexOf(b[0]) + 1 || 99)); }, [catalog]);
  const set = new Set(value);
  const flip = (code: string, on: boolean) => onChange(on ? [...value, code] : value.filter((c) => c !== code));
  return (
    <Stack gap="md">
      {groups.map(([module, perms]) => (
        <div key={module}>
          <Group justify="space-between" mb={4}><Text fw={700} size="sm">{module}</Text>
            {!disabled && <Button size="compact-xs" variant="subtle" onClick={() => { const codes = perms.filter((p) => mine.has(p.code)).map((p) => p.code); const all = codes.every((c) => set.has(c)); onChange(all ? value.filter((v) => !codes.includes(v)) : [...new Set([...value, ...codes])]); }}>همه/هیچ</Button>}
          </Group>
          <Stack gap={10}>{perms.map((p) => (
            <Checkbox key={p.code} size="md" checked={set.has(p.code)} disabled={disabled || (!set.has(p.code) && !mine.has(p.code))}
              onChange={(e) => flip(p.code, e.currentTarget.checked)} label={p.description}
              description={!mine.has(p.code) && !set.has(p.code) ? 'شما این دسترسی را ندارید' : undefined} />
          ))}</Stack>
        </div>
      ))}
    </Stack>
  );
}

export default function RolesPage() {
  const { me, can, permissions } = useSession();
  const qc = useQueryClient();
  const manage = can('role.manage');
  const mine = useMemo(() => new Set(permissions), [permissions]);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleInfo[]>('/roles') });
  const catalog = useQuery({ queryKey: ['permissions'], queryFn: () => api<PermissionInfo[]>('/permissions') });
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [creating, setCreating] = useState<{ name: string; description: string; requiresBranch: boolean; permissions: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['roles'] }); setDrafts({}); };

  async function save(r: RoleInfo) {
    setBusy(true);
    try { await api(`/roles/${r.id}`, { method: 'PATCH', body: { permissions: drafts[r.id] } }); toastOk('دسترسی‌ها ذخیره شد؛ از همین لحظه اعمال می‌شود'); refresh(); } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  async function create() {
    if (!creating) return;
    setBusy(true);
    try { await api('/roles', { body: creating }); toastOk('نقش ساخته شد'); setCreating(null); refresh(); } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  function remove(r: RoleInfo) {
    modals.openConfirmModal({ title: `حذف نقش «${r.name}»`, centered: true, zIndex: 400, labels: { confirm: 'حذف', cancel: 'بازگشت' }, confirmProps: { color: 'red' },
      children: <Text size="sm">این کار برگشت‌پذیر نیست. نقشی که کارمندی دارد حذف نمی‌شود.</Text>,
      onConfirm: async () => { try { await api(`/roles/${r.id}`, { method: 'DELETE' }); toastOk('حذف شد'); refresh(); } catch (e) { toastError(e); } } });
  }

  return (
    <Stack>
      <Group justify="space-between"><Title order={3}>نقش‌ها و دسترسی</Title>{manage && <Button leftSection={<IconPlus size={18} />} onClick={() => setCreating({ name: '', description: '', requiresBranch: false, permissions: [] })}>نقش جدید</Button>}</Group>
      <Alert variant="light" color="orange">هر نقش مجموعه‌ای از دسترسی‌هاست و هر کارمند می‌تواند چند نقش داشته باشد (حتی در شعبه‌های مختلف)؛ دسترسی او مجموع نقش‌های همان شعبه است. تغییر دسترسی‌ها فوراً اعمال می‌شود. نقش «مدیر» ثابت است و همیشه همهٔ دسترسی‌ها را دارد. هیچ‌کس نمی‌تواند دسترسی‌ای بدهد که خودش ندارد.</Alert>
      <Accordion variant="separated" radius="md" chevronPosition="left">
        {(roles.data ?? []).map((r) => {
          const draft = drafts[r.id] ?? r.permissions;
          const dirty = drafts[r.id] !== undefined && [...drafts[r.id]].sort().join() !== [...r.permissions].sort().join();
          return (
            <Accordion.Item key={r.id} value={r.id}>
              <Accordion.Control>
                <Group justify="space-between" wrap="nowrap" pe="xs">
                  <div style={{ minWidth: 0 }}><Group gap={6}>{r.locked && <IconLock size={16} />}<Text fw={700}>{r.name}</Text></Group><Text size="xs" c="dimmed" lineClamp={1}>{r.description || (r.isSystem ? 'نقش پایه' : 'نقش سفارشی')}</Text></div>
                  <Group gap={6} wrap="nowrap"><Badge variant="light" color="gray" style={{ flexShrink: 0 }}>{formatNumber(r.users)} نفر</Badge></Group>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack>
                  {r.locked && <Text size="sm" c="dimmed">نقش مدیر همیشه همهٔ دسترسی‌ها را دارد و قابل تغییر نیست.</Text>}
                  <PermissionPicker catalog={catalog.data ?? []} value={draft} mine={mine} disabled={!manage || r.locked} onChange={(v) => setDrafts({ ...drafts, [r.id]: v })} />
                  {manage && !r.locked && (
                    <Group justify="space-between">
                      <Button size="md" onClick={() => save(r)} loading={busy} disabled={!dirty}>ذخیرهٔ دسترسی‌ها</Button>
                      {!r.isSystem && <Button size="md" variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={() => remove(r)}>حذف نقش</Button>}
                    </Group>
                  )}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Accordion>
      <Sheet opened={!!creating} onClose={() => setCreating(null)} title="نقش جدید" full>
        {creating && <Stack>
          <TextInput size="md" label="نام نقش" placeholder="مثلاً مدیر سالن" value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.currentTarget.value })} maxLength={40} />
          <TextInput size="md" label="توضیح (اختیاری)" value={creating.description} onChange={(e) => setCreating({ ...creating, description: e.currentTarget.value })} maxLength={200} />
          <Switch size="md" label="کارمندان این نقش به یک شعبه محدود باشند" checked={creating.requiresBranch} onChange={(e) => setCreating({ ...creating, requiresBranch: e.currentTarget.checked })} />
          <PermissionPicker catalog={catalog.data ?? []} value={creating.permissions} mine={mine} onChange={(v) => setCreating({ ...creating, permissions: v })} />
          <Button size="lg" onClick={create} loading={busy} disabled={creating.name.trim().length < 2}>ساخت نقش</Button>
        </Stack>}
      </Sheet>
    </Stack>
  );
}
