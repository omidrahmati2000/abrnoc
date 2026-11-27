'use client';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconPlus, IconUser } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { useSession } from '@/lib/session';
import { OneTimeSecret } from '@/components/OneTimeSecret';

interface AdminRow { id: string; username: string; displayName: string; role: string; roleName: string; active: boolean }
interface Role { key: string; name: string; permissions: string[] }

export default function AdminsPage() {
  const { admin, can } = useSession();
  const router = useRouter();
  useEffect(() => { if (!can('admin.manage')) router.replace('/tenants'); }, [can, router]);
  const qc = useQueryClient();
  const enabled = can('admin.manage');
  const { data = [], isLoading, isError, refetch } = useQuery({ queryKey: ['admins'], queryFn: () => api<AdminRow[]>('/admins'), enabled });
  const { data: roles = [] } = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<Role[]>('/roles'), enabled });
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const [f, setF] = useState({ username: '', displayName: '', role: 'support' });
  const create = useMutation({
    mutationFn: () => api<{ username: string; temporaryPassword: string }>('/admins', { body: f }),
    onSuccess: (r) => { setOpen(false); setSecret({ username: r.username, password: r.temporaryPassword }); setF({ username: '', displayName: '', role: 'support' }); qc.invalidateQueries({ queryKey: ['admins'] }); },
    onError: toastError,
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; active: boolean }) => api(`/admins/${v.id}/active`, { body: { active: v.active } }),
    onSuccess: () => { toastOk('انجام شد'); qc.invalidateQueries({ queryKey: ['admins'] }); }, onError: toastError,
  });
  const confirmOff = (a: AdminRow) => modals.openConfirmModal({
    title: `غیرفعال‌سازی «${a.displayName}»`, centered: true, labels: { confirm: 'غیرفعال‌سازی', cancel: 'انصراف' }, confirmProps: { color: 'red' },
    children: <Text size="sm">این ادمین همین حالا از همهٔ دستگاه‌ها خارج می‌شود و دیگر نمی‌تواند وارد شود. هر زمان می‌توانید دوباره فعالش کنید.</Text>,
    onConfirm: () => toggle.mutate({ id: a.id, active: false }),
  });
  if (!enabled) return null;
  return (
    <Stack>
      <Group justify="space-between"><Title order={3}>ادمین‌های پلتفرم</Title><Button leftSection={<IconPlus size={18} />} onClick={() => setOpen(true)}>ادمین جدید</Button></Group>
      {secret && <OneTimeSecret username={secret.username} password={secret.password} onClose={() => setSecret(null)} />}
      {isLoading && <Group justify="center" py="xl"><Loader size="sm" /></Group>}
      {isError && <Alert color="red" title="بارگذاری ادمین‌ها ناموفق بود"><Button size="compact-sm" variant="light" color="red" onClick={() => refetch()}>تلاش دوباره</Button></Alert>}
      {!isLoading && !isError && data.length === 0 && <Text c="dimmed" ta="center" py="xl">ادمینی نیست</Text>}
      {data.length > 0 && <Card withBorder padding={0}>
        <Table.ScrollContainer minWidth={560}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead><Table.Tr><Table.Th>ادمین</Table.Th><Table.Th>وضعیت</Table.Th><Table.Th w={150}>عملیات</Table.Th><Table.Th>نقش</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {data.map((a) => (
                <Table.Tr key={a.id} data-testid={`admin-${a.username}`}>
                  <Table.Td><Group gap="xs" wrap="nowrap"><IconUser size={18} /><div><Text fw={600}>{a.displayName}</Text><Text size="xs" c="dimmed" dir="ltr" ta="start">{a.username}</Text></div></Group></Table.Td>
                  <Table.Td><Badge variant="light" color={a.active ? 'teal' : 'gray'}>{a.active ? 'فعال' : 'غیرفعال'}</Badge></Table.Td>
                  <Table.Td>{a.id === admin.id ? <Text size="sm" c="dimmed">حساب شما</Text> : <Button size="compact-sm" variant={a.active ? 'subtle' : 'light'} color={a.active ? 'red' : 'teal'} loading={toggle.isPending} onClick={() => (a.active ? confirmOff(a) : toggle.mutate({ id: a.id, active: true }))}>{a.active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}</Button>}</Table.Td>
                  <Table.Td>{a.roleName}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>}
      <Modal opened={open} onClose={() => setOpen(false)} title="ادمین جدید" centered>
        <Stack>
          <TextInput label="نام نمایشی" value={f.displayName} onChange={(e) => { const v = e.currentTarget.value; setF((s) => ({ ...s, displayName: v })); }} maxLength={60} required />
          <TextInput label="نام کاربری" dir="ltr" value={f.username} onChange={(e) => { const v = e.currentTarget.value.toLowerCase(); setF((s) => ({ ...s, username: v })); }} maxLength={41} required />
          <Select label="نقش" allowDeselect={false} data={roles.map((r) => ({ value: r.key, label: `${r.name} (${r.permissions.length} مجوز)` }))} value={f.role} onChange={(v) => v && setF((s) => ({ ...s, role: v }))} />
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={f.displayName.trim().length < 2 || !/^[a-z0-9][a-z0-9_.-]{2,40}$/.test(f.username)}>ساخت حساب</Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
