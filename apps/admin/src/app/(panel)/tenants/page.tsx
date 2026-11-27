'use client';
import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Pagination, SegmentedControl, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { IconBuildingStore, IconPlayerPause, IconPlayerPlay, IconPlus, IconSearch } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { useSession } from '@/lib/session';
import { OneTimeSecret } from '@/components/OneTimeSecret';

interface Tenant { id: string; slug: string; name: string; status: 'active' | 'suspended'; createdAt: string; branches: number; users: number; activeUsers: number }
const fa = new Intl.NumberFormat('fa-IR');
const day = (iso: string) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(iso));

export default function TenantsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const [filter, setFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [page, setPage] = useState(1);
  const PAGE = 20;
  const { data: res, isLoading, isError, refetch } = useQuery({
    queryKey: ['tenants', q, filter, page],
    queryFn: () => api<{ total: number; items: Tenant[] }>(`/tenants?limit=${PAGE}&offset=${(page - 1) * PAGE}${q ? `&q=${encodeURIComponent(q)}` : ''}${filter !== 'all' ? `&status=${filter}` : ''}`),
    placeholderData: keepPreviousData,
  });
  const data = res?.items ?? [];
  const pages = Math.max(1, Math.ceil((res?.total ?? 0) / PAGE));
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const [f, setF] = useState({ name: '', slug: '', branchName: 'شعبهٔ اصلی', ownerDisplayName: '', ownerUsername: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setF((s) => ({ ...s, [k]: v })); };

  const create = useMutation({
    mutationFn: () => api<{ id: string; owner: { username: string; temporaryPassword: string } }>('/tenants', { body: f }),
    onSuccess: (r) => { setCreating(false); setSecret({ username: r.owner.username, password: r.owner.temporaryPassword }); setF({ name: '', slug: '', branchName: 'شعبهٔ اصلی', ownerDisplayName: '', ownerUsername: '' }); qc.invalidateQueries({ queryKey: ['tenants'] }); },
    onError: toastError,
  });
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: 'active' | 'suspended' }) => api(`/tenants/${v.id}/status`, { body: { status: v.status } }),
    onSuccess: (_r, v) => { toastOk(v.status === 'suspended' ? 'مجموعه تعلیق شد؛ همه خارج شدند' : 'مجموعه فعال شد'); qc.invalidateQueries({ queryKey: ['tenants'] }); },
    onError: toastError,
  });
  const confirmSuspend = (t: Tenant) => modals.openConfirmModal({
    title: `تعلیق «${t.name}»`, centered: true, labels: { confirm: 'تعلیق', cancel: 'انصراف' }, confirmProps: { color: 'red' },
    children: <Text size="sm">همهٔ کارکنان این مجموعه همین حالا خارج می‌شوند و منوی مشتری آن در دسترس نخواهد بود. داده‌ها حذف نمی‌شود و هر زمان می‌توانید فعالش کنید.</Text>,
    onConfirm: () => setStatus.mutate({ id: t.id, status: 'suspended' }),
  });
  const valid = f.name.trim().length >= 2 && /^[a-z0-9][a-z0-9_-]{1,40}$/.test(f.slug) && /^[a-z0-9][a-z0-9_.-]{2,40}$/.test(f.ownerUsername) && f.ownerDisplayName.trim().length >= 2;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>مجموعه‌ها</Title>
        {can('tenant.create') && <Button leftSection={<IconPlus size={18} />} onClick={() => setCreating(true)}>مجموعهٔ جدید</Button>}
      </Group>
      {secret && <OneTimeSecret username={secret.username} password={secret.password} onClose={() => setSecret(null)} />}
      <Group gap="sm" align="flex-end" wrap="wrap">
        <TextInput flex={1} miw={220} aria-label="جستجوی مجموعه" placeholder="جستجو در نام یا شناسه" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => { setSearch(e.currentTarget.value); setPage(1); }} />
        <SegmentedControl aria-label="وضعیت" value={filter} onChange={(v) => { setFilter(v as typeof filter); setPage(1); }} data={[{ value: 'all', label: 'همه' }, { value: 'active', label: 'فعال' }, { value: 'suspended', label: 'تعلیق‌شده' }]} />
      </Group>
      {isLoading && <Group justify="center" py="xl"><Loader size="sm" /></Group>}
      {isError && <Alert color="red" title="بارگذاری مجموعه‌ها ناموفق بود"><Button size="compact-sm" variant="light" color="red" onClick={() => refetch()}>تلاش دوباره</Button></Alert>}
      {!isLoading && !isError && data.length === 0 && <Text c="dimmed" ta="center" py="xl">{q || filter !== 'all' ? 'مجموعه‌ای با این جستجو پیدا نشد' : 'مجموعه‌ای نیست؛ با «مجموعهٔ جدید» اولی را بسازید'}</Text>}
      {data.length > 0 && (
        <Card withBorder padding={0}>
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr><Table.Th>مجموعه</Table.Th><Table.Th>وضعیت</Table.Th>{can('tenant.suspend') && <Table.Th w={130}>عملیات</Table.Th>}<Table.Th>شعب</Table.Th><Table.Th>کاربران فعال</Table.Th><Table.Th>تاریخ ساخت</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map((t) => (
                  <Table.Tr key={t.id} data-testid={`tenant-${t.slug}`}>
                    <Table.Td><Group gap="xs" wrap="nowrap"><IconBuildingStore size={18} /><div><Text fw={600}>{t.name}</Text><Text size="xs" c="dimmed" dir="ltr" ta="start">{t.slug}</Text></div></Group></Table.Td>
                    <Table.Td><Badge color={t.status === 'active' ? 'teal' : 'red'} variant="light">{t.status === 'active' ? 'فعال' : 'تعلیق‌شده'}</Badge></Table.Td>
                    {can('tenant.suspend') && (
                      <Table.Td>
                        {t.status === 'active'
                          ? <Button size="compact-sm" color="red" variant="subtle" leftSection={<IconPlayerPause size={14} />} onClick={() => confirmSuspend(t)}>تعلیق</Button>
                          : <Button size="compact-sm" color="teal" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={() => setStatus.mutate({ id: t.id, status: 'active' })}>فعال‌سازی</Button>}
                      </Table.Td>
                    )}
                    <Table.Td>{fa.format(t.branches)}</Table.Td>
                    <Table.Td>{fa.format(t.activeUsers)} از {fa.format(t.users)}</Table.Td>
                    <Table.Td>{day(t.createdAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {(res?.total ?? 0) > PAGE && <Group justify="space-between"><Text size="sm" c="dimmed">{fa.format(res!.total)} مجموعه</Text><Pagination total={pages} value={page} onChange={setPage} /></Group>}
      <Modal opened={creating} onClose={() => setCreating(false)} title="مجموعهٔ جدید" centered>
        <Stack>
          <TextInput label="نام مجموعه" value={f.name} onChange={set('name')} maxLength={80} required />
          <TextInput label="شناسه (slug)" description="حرف لاتین کوچک، عدد و خط تیره" dir="ltr" value={f.slug} onChange={(e) => { const v = e.currentTarget.value.toLowerCase(); setF((s) => ({ ...s, slug: v })); }} maxLength={41} required />
          <TextInput label="نام شعبهٔ اول" value={f.branchName} onChange={set('branchName')} maxLength={60} />
          <TextInput label="نام مدیر" value={f.ownerDisplayName} onChange={set('ownerDisplayName')} maxLength={60} required />
          <TextInput label="نام کاربری مدیر" description="لاتین؛ بین همهٔ مجموعه‌ها یکتاست" dir="ltr" value={f.ownerUsername} onChange={(e) => { const v = e.currentTarget.value.toLowerCase(); setF((s) => ({ ...s, ownerUsername: v })); }} maxLength={41} required />
          <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!valid}>ساخت مجموعه</Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
