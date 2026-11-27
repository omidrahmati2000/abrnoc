'use client';
import { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, PasswordInput, Select, Stack, Switch, Table, Text, TextInput, Title } from '@mantine/core';
import { IconKey, IconMailPlus, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RoleInfo, StaffUser } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

interface Row { roleId: string | null; branchId: string | null }
interface Form { id?: string; mode: 'new' | 'invite' | 'edit'; username: string; displayName: string; rows: Row[]; password: string }

/**
 * Staff. One person can hold several roles, each at one branch or at all of them (a cashier here, the storekeeper there), and can also work for other
 * restaurants. You see and manage only people inside your own reach; an owner-level role manages the whole restaurant.
 */
export default function StaffPage() {
  const { me, can, permissions } = useSession();
  const mobile = useIsMobile();
  const qc = useQueryClient();
  const manage = can('staff.manage');
  const wide = me.user.allBranches;                                         // restaurant-wide reach (owner); a branch manager is limited to their branch
  const { data = [] } = useQuery({ queryKey: ['users'], queryFn: () => api<StaffUser[]>('/users') });
  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleInfo[]>('/roles'), enabled: can('staff.manage') });
  const [form, setForm] = useState<Form | null>(null);
  const [reset, setReset] = useState<{ user: StaffUser; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const branchName = (id: string | null) => (id ? me.branches.find((b) => b.id === id)?.name ?? '—' : 'همهٔ شعبه‌ها');
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const mine = new Set(permissions);
  // you may only hand out roles whose permissions you hold yourself (the server enforces the same rule)
  const assignable = roles.filter((r) => r.permissions.every((p) => mine.has(p)));
  const roleOf = (id: string | null) => roles.find((r) => r.id === id);
  const ready = (f: Form) => f.rows.length > 0 && f.rows.every((r) => r.roleId && (!roleOf(r.roleId)?.requiresBranch || r.branchId) && (wide || r.branchId));

  async function save() {
    if (!form) return;
    setBusy(true);
    const assignments = form.rows.map((r) => ({ roleId: r.roleId, branchId: r.branchId }));
    try {
      if (form.mode === 'edit') await api(`/users/${form.id}`, { method: 'PATCH', body: { displayName: form.displayName, assignments } });
      else if (form.mode === 'invite') await api('/users/invite', { body: { username: form.username, displayName: form.displayName, assignments } });
      else await api('/users', { body: { username: form.username, displayName: form.displayName, assignments, password: form.password } });
      toastOk(form.mode === 'invite' ? 'دعوت فرستاده شد؛ بعد از پذیرفتن او فعال می‌شود' : 'ذخیره شد'); setForm(null); refresh();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  async function toggle(u: StaffUser, active: boolean) {
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { active } }); toastOk(active ? 'فعال شد' : 'غیرفعال شد و از همهٔ دستگاه‌ها خارج شد'); refresh(); } catch (e) { toastError(e); }
  }
  async function doReset() {
    if (!reset) return;
    setBusy(true);
    try { await api(`/users/${reset.user.id}/password`, { body: { password: reset.password } }); toastOk('گذرواژه عوض شد؛ کاربر از همهٔ دستگاه‌ها خارج شد'); setReset(null); } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  const blank = (mode: 'new' | 'invite'): Form => ({ mode, username: '', displayName: '', password: '', rows: [{ roleId: assignable.find((r) => r.key === 'cashier')?.id ?? assignable[0]?.id ?? null, branchId: wide ? null : me.branches[0]?.id ?? null }] });
  const edit = (u: StaffUser) => setForm({ id: u.id, mode: 'edit', username: u.username, displayName: u.displayName, password: '', rows: (u.assignments ?? []).map((a) => ({ roleId: a.roleId, branchId: a.branchId })) });
  const setRow = (i: number, p: Partial<Row>) => form && setForm({ ...form, rows: form.rows.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const roleBadges = (u: StaffUser) => (u.assignments ?? []).map((a, i) => <Badge key={i} variant="light" color={a.role === 'owner' ? 'orange' : 'gray'}>{a.roleName} · {branchName(a.branchId)}</Badge>);
  const actions = (u: StaffUser) => manage && !u.invited && (
    <Group gap={6} wrap="nowrap">
      <ActionIcon size="lg" variant="light" aria-label="ویرایش" onClick={() => edit(u)}><IconPencil size={18} /></ActionIcon>
      <ActionIcon size="lg" variant="light" color="gray" aria-label="گذرواژه" onClick={() => setReset({ user: u, password: '' })}><IconKey size={18} /></ActionIcon>
    </Group>
  );
  const status = (u: StaffUser) => (u.invited ? <Badge color="blue" variant="light">دعوت‌شده، منتظر پذیرش</Badge> : null);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>کارکنان</Title>
        {manage && <Group gap="xs">
          <Button variant="default" leftSection={<IconMailPlus size={18} />} onClick={() => setForm(blank('invite'))}>دعوت از مجموعهٔ دیگر</Button>
          <Button leftSection={<IconPlus size={18} />} onClick={() => setForm(blank('new'))}>کارمند جدید</Button>
        </Group>}
      </Group>
      {!wide && <Alert variant="light" color="gray" p="xs">شما رئیس شعبه‌اید: فقط کارکنان شعبهٔ خودتان دیده و مدیریت می‌شوند.</Alert>}
      {mobile ? (
        <Stack gap="xs">{data.map((u) => (
          <Card key={u.id} withBorder padding="sm" style={{ opacity: u.active || u.invited ? 1 : 0.55 }}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <div><Text fw={700}>{u.displayName}{u.id === me.user.id && <Badge ml={6} size="xs" variant="light">شما</Badge>}</Text><Text size="xs" c="dimmed" dir="ltr" ta="end">{u.username}</Text></div>
              {manage && !u.invited && <Switch size="md" checked={u.active} disabled={u.id === me.user.id} onChange={(e) => toggle(u, e.currentTarget.checked)} aria-label={`فعال بودن حساب ${u.displayName}`} />}
            </Group>
            <Group gap={6} mt="xs">{roleBadges(u)}{status(u)}</Group>
            {actions(u) && <Group justify="flex-end" mt="xs">{actions(u)}</Group>}
          </Card>))}</Stack>
      ) : (
        <Card withBorder padding={0}><Table verticalSpacing="xs">
          <Table.Thead><Table.Tr><Table.Th>نام</Table.Th><Table.Th>نام کاربری</Table.Th><Table.Th>نقش‌ها و شعبه‌ها</Table.Th><Table.Th>فعال</Table.Th><Table.Th /></Table.Tr></Table.Thead>
          <Table.Tbody>{data.map((u) => (
            <Table.Tr key={u.id} style={{ opacity: u.active || u.invited ? 1 : 0.5 }}>
              <Table.Td fw={600}>{u.displayName}{u.id === me.user.id && <Badge ml={6} size="xs" variant="light">شما</Badge>}</Table.Td>
              <Table.Td><Text size="sm" dir="ltr" ta="end">{u.username}</Text></Table.Td>
              <Table.Td><Group gap={4}>{roleBadges(u)}{status(u)}</Group></Table.Td>
              <Table.Td><Switch checked={u.active} disabled={!manage || u.invited || u.id === me.user.id} onChange={(e) => toggle(u, e.currentTarget.checked)} aria-label={`فعال بودن حساب ${u.displayName}`} /></Table.Td>
              <Table.Td><Group justify="flex-end">{actions(u)}</Group></Table.Td>
            </Table.Tr>))}</Table.Tbody>
        </Table></Card>
      )}
      <Text size="xs" c="dimmed">تغییر نقش، شعبه، غیرفعال‌سازی یا گذرواژهٔ جدید، فوراً کاربر را از همهٔ دستگاه‌های همین مجموعه خارج می‌کند. یک نفر می‌تواند چند نقش داشته باشد و در چند مجموعه عضو باشد؛ گذرواژهٔ کسی را که در چند مجموعه عضو است فقط خودش عوض می‌کند. رستوران باید همیشه دست‌کم یک مدیر فعال داشته باشد.</Text>

      <Sheet opened={!!form} onClose={() => setForm(null)} title={form?.mode === 'edit' ? 'ویرایش کارمند' : form?.mode === 'invite' ? 'دعوت از مجموعهٔ دیگر' : 'کارمند جدید'}>
        {form && <Stack>
          {form.mode === 'invite' && <Alert variant="light" color="blue" p="xs">برای کسی که از قبل حساب دارد (مثلاً در مجموعهٔ دیگری کار می‌کند). او باید دعوت را بپذیرد و گذرواژه‌اش را خودش انتخاب کرده باشد.</Alert>}
          <TextInput size="md" label="نام نمایشی در این مجموعه" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.currentTarget.value })} maxLength={60} />
          {form.mode !== 'edit' && <TextInput size="md" label="نام کاربری (لاتین)" dir="ltr" value={form.username} onChange={(e) => setForm({ ...form, username: e.currentTarget.value })} autoCapitalize="none" autoCorrect="off" autoComplete="off" />}
          <Text fw={600} size="sm">نقش‌ها</Text>
          {form.rows.map((r, i) => {
            const needs = !!roleOf(r.roleId)?.requiresBranch;
            return (
              <Group key={i} gap="xs" align="flex-end" wrap="nowrap">
                <Select style={{ flex: 1 }} size="md" aria-label={`نقش ${i + 1}`} allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={(form.mode === 'edit' ? roles : assignable).map((x) => ({ value: x.id, label: x.name, disabled: !x.permissions.every((p) => mine.has(p)) }))} value={r.roleId} onChange={(v) => setRow(i, { roleId: v })} />
                <Select style={{ flex: 1 }} size="md" aria-label={`شعبهٔ نقش ${i + 1}`} allowDeselect={!needs && wide} clearable={!needs && wide} placeholder="همهٔ شعبه‌ها" comboboxProps={{ zIndex: 400 }} data={me.branches.map((b) => ({ value: b.id, label: b.name }))} value={r.branchId} onChange={(v) => setRow(i, { branchId: v })} />
                {form.rows.length > 1 && <ActionIcon size={42} variant="subtle" color="red" aria-label="حذف نقش" onClick={() => setForm({ ...form, rows: form.rows.filter((_, j) => j !== i) })}><IconTrash size={18} /></ActionIcon>}
              </Group>
            );
          })}
          <Button variant="subtle" size="compact-md" w="fit-content" leftSection={<IconPlus size={16} />} onClick={() => setForm({ ...form, rows: [...form.rows, { roleId: null, branchId: wide ? null : me.branches[0]?.id ?? null }] })}>نقش دیگر (برای همین شخص)</Button>
          {form.mode === 'new' && <PasswordInput size="md" label="گذرواژهٔ موقت (دست‌کم ۸ نویسه؛ خودش باید عوضش کند)" dir="ltr" value={form.password} onChange={(e) => setForm({ ...form, password: e.currentTarget.value })} autoComplete="new-password" />}
          <Button size="md" onClick={save} loading={busy} disabled={!ready(form) || form.displayName.trim().length < 2 || (form.mode !== 'edit' && form.username.length < 3) || (form.mode === 'new' && form.password.length < 8)}>{form.mode === 'invite' ? 'فرستادن دعوت' : 'ذخیره'}</Button>
        </Stack>}
      </Sheet>
      <Sheet opened={!!reset} onClose={() => setReset(null)} title={reset && `گذرواژهٔ جدید برای ${reset.user.displayName}`} size="sm">
        {reset && <Stack>
          <PasswordInput size="md" label="گذرواژهٔ جدید (دست‌کم ۸ نویسه)" dir="ltr" value={reset.password} onChange={(e) => setReset({ ...reset, password: e.currentTarget.value })} autoComplete="new-password" />
          <Button size="md" onClick={doReset} loading={busy} disabled={reset.password.length < 8}>تغییر گذرواژه</Button>
        </Stack>}
      </Sheet>
    </Stack>
  );
}
