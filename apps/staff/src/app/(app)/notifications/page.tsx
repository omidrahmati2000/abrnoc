'use client';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Checkbox, Collapse, Group, MultiSelect, NumberInput, Select, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { IconPlus, IconSend, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AlertChannel, AlertRule, AlertType, RoleInfo, StaffUser } from '@narenj/contracts';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';

const SEV = { info: 'اطلاع', warn: 'هشدار', critical: 'مهم' } as const;
const COLOR = { info: 'blue', warn: 'orange', critical: 'red' } as const;

/** Who is told about what. The defaults protect a new restaurant; every rule can be switched off, tuned, and pointed at other people. */
export default function NotificationSettings() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ['alert-rules'], queryFn: () => api<AlertType[]>('/notify/rules') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleInfo[]>('/roles') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<StaffUser[]>('/users') });
  const channels = useQuery({ queryKey: ['alert-channels'], queryFn: () => api<AlertChannel[]>('/notify/channels') });
  const who = [
    { group: 'نقش‌ها (همهٔ دارندگان آن نقش در شعبه)', items: (roles.data ?? []).map((r) => ({ value: `role:${r.id}`, label: r.name })) },
    { group: 'افراد مشخص', items: (users.data ?? []).filter((u) => u.active).map((u) => ({ value: `user:${u.id}`, label: u.displayName })) },
  ];
  return (
    <Stack>
      <Title order={3}>اعلان‌ها</Title>
      <Text size="sm" c="dimmed">هر کسی که لازم است، از کمبود کالا و رویدادهای مهم خبردار شود. پیام‌ها در صندوق اعلان‌های هر نفر (زنگ بالا) می‌آید و اگر بخواهید، به یک ربات یا گروه پیام‌رسان هم می‌رود.</Text>
      {(rules.data ?? []).map((t) => <RuleCard key={t.key} type={t} who={who} onSaved={() => qc.invalidateQueries({ queryKey: ['alert-rules'] })} />)}
      <Channels list={channels.data ?? []} onChange={() => qc.invalidateQueries({ queryKey: ['alert-channels'] })} />
    </Stack>
  );
}

function RuleCard({ type, who, onSaved }: { type: AlertType; who: { group: string; items: { value: string; label: string }[] }[]; onSaved: () => void }) {
  const base: AlertRule = type.rules.find((r) => r.branchId === null) ?? { branchId: null, branch: null, enabled: true, params: {}, repeatHours: 24, channels: ['inbox'], recipients: [] };
  const [r, setR] = useState<AlertRule>(base);
  const [busy, setBusy] = useState(false);
  useEffect(() => setR(base), [JSON.stringify(base)]);       // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(r) !== JSON.stringify(base);
  async function save() {
    setBusy(true);
    try { await api(`/notify/rules/${type.key}`, { method: 'PUT', body: { branchId: null, enabled: r.enabled, params: r.params, repeatHours: r.repeatHours, channels: r.channels, recipients: r.recipients } }); toastOk('ذخیره شد'); onSaved(); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  }
  const value = r.recipients.map((x) => `${x.kind}:${x.id}`);
  return (
    <Card withBorder padding="md" style={{ opacity: r.enabled ? 1 : 0.7 }}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Group gap={8}><Text fw={700}>{type.title}</Text><Badge size="sm" variant="light" color={COLOR[type.severity]}>{SEV[type.severity]}</Badge>{type.stateful && <Badge size="sm" variant="outline" color="gray">یادآوری دارد</Badge>}</Group>
          <Text size="sm" c="dimmed">{type.description}</Text>
        </div>
        <Switch size="md" checked={r.enabled} onChange={(e) => setR({ ...r, enabled: e.currentTarget.checked })} aria-label={`فعال بودن ${type.title}`} />
      </Group>
      {r.enabled && (
        <Stack gap="sm" mt="sm">
          {type.params.map((p) => {
            const k = p.displayScale ?? 1;                                  // e.g. a stored 0.5 is shown (and typed) as 50
            return (
              <NumberInput hideControls key={p.name} size="md" inputMode="decimal" label={p.label} description={p.example} min={p.min * k} max={p.max * k}
                rightSection={<Text size="xs" c="dimmed" pe={8} style={{ whiteSpace: 'nowrap' }}>{p.unit}</Text>} rightSectionWidth={p.unit.length * 7 + 24}
                value={Math.round((r.params[p.name] ?? p.default) * k * 100) / 100} onChange={(v) => setR({ ...r, params: { ...r.params, [p.name]: Number(v) / k } })} />);
          })}
          {type.stateful && <NumberInput hideControls size="md" inputMode="numeric" label="هر چند ساعت تا وقتی درست نشده یادآوری شود (۰ = یک‌بار)" min={0} max={720} value={r.repeatHours} onChange={(v) => setR({ ...r, repeatHours: Number(v) })} />}
          <MultiSelect size="md" label="چه کسانی خبردار شوند" placeholder="نقش یا فرد را انتخاب کنید" searchable data={who} comboboxProps={{ zIndex: 400 }} value={value}
            onChange={(v) => setR({ ...r, recipients: v.map((s) => ({ kind: s.startsWith('role:') ? 'role' : 'user', id: s.slice(s.indexOf(':') + 1) }) as AlertRule['recipients'][number]) })} />
          <Checkbox label="فرستادن به مقصدهای بیرونی (ربات یا گروه پیام‌رسان) هم" checked={r.channels.includes('webhook')} onChange={(e) => setR({ ...r, channels: e.currentTarget.checked ? ['inbox', 'webhook'] : ['inbox'] })} />
        </Stack>
      )}
      <Group justify="flex-end" mt="sm"><Button size="md" onClick={save} loading={busy} disabled={!dirty}>ذخیره</Button></Group>
    </Card>
  );
}

function Channels({ list, onChange }: { list: AlertChannel[]; onChange: () => void }) {
  const [form, setForm] = useState({ label: '', url: '', minSeverity: 'warn' });
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(list.length > 0);
  const run = async (f: () => Promise<unknown>, ok: string) => { try { await f(); toastOk(ok); onChange(); } catch (e) { toastError(e); } };
  return (
    <Card withBorder padding="md">
      <Group justify="space-between" wrap="nowrap">
        <div><Text fw={700}>مقصدهای بیرونی (پیشرفته)</Text><Text size="xs" c="dimmed">اعلان روی گوشی و رایانه از «زنگ اعلان» هر نفر روشن می‌شود و نیازی به این بخش نیست.</Text></div>
        <Button size="compact-sm" variant="subtle" onClick={() => setShow(!show)}>{show ? 'بستن' : list.length ? `${list.length} مقصد` : 'افزودن'}</Button>
      </Group>
      <Collapse expanded={show}><div style={{ height: 8 }} /><Text size="sm" c="dimmed" mb="sm">یک آدرس https که پیام را بپذیرد (ربات پیام‌رسان، Slack/Mattermost یا هر وب‌هوک). برای هر رویداد فقط یک پیام می‌رود، نه یکی برای هر نفر. آدرس به شبکهٔ داخلی نمی‌تواند اشاره کند.</Text>
      <Stack gap="xs">
        {list.length === 0 && <Text size="sm" c="dimmed">مقصدی تعریف نشده است.</Text>}
        {list.map((c) => (
          <Group key={c.id} justify="space-between" wrap="nowrap" style={{ borderTop: '1px solid var(--mantine-color-default-border)', paddingTop: 8 }}>
            <div style={{ minWidth: 0 }}><Text fw={600}>{c.label}</Text><Text size="xs" c="dimmed" dir="ltr" ta="end" truncate>{c.url}</Text></div>
            <Group gap={6} wrap="nowrap">
              <Switch checked={c.enabled} onChange={(e) => run(() => api(`/notify/channels/${c.id}`, { method: 'PATCH', body: { enabled: e.currentTarget.checked } }), 'ذخیره شد')} aria-label={`فعال بودن ${c.label}`} />
              <Button size="compact-sm" variant="light" leftSection={<IconSend size={14} />} onClick={() => run(() => api(`/notify/channels/${c.id}/test`, { method: 'POST' }), 'پیام آزمایشی در صف ارسال است')}>آزمایش</Button>
              <Button size="compact-sm" variant="subtle" color="red" aria-label="حذف" onClick={() => run(() => api(`/notify/channels/${c.id}`, { method: 'DELETE' }), 'حذف شد')}><IconTrash size={16} /></Button>
            </Group>
          </Group>
        ))}
      </Stack>
      <Stack gap="xs" mt="md">
        <TextInput size="md" label="نام مقصد" value={form.label} onChange={(e) => setForm({ ...form, label: e.currentTarget.value })} maxLength={60} />
        <TextInput size="md" label="آدرس (https)" dir="ltr" value={form.url} onChange={(e) => setForm({ ...form, url: e.currentTarget.value })} autoComplete="off" />
        <Select size="md" label="از چه اهمیتی به بالا" allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={[{ value: 'info', label: 'همه' }, { value: 'warn', label: 'هشدار و مهم' }, { value: 'critical', label: 'فقط مهم' }]} value={form.minSeverity} onChange={(v) => setForm({ ...form, minSeverity: v ?? 'warn' })} />
        <Button size="md" leftSection={<IconPlus size={16} />} loading={busy} disabled={!form.label.trim() || !form.url.startsWith('https://')}
          onClick={async () => { setBusy(true); await run(() => api('/notify/channels', { body: form }), 'مقصد اضافه شد'); setBusy(false); setForm({ label: '', url: '', minSeverity: 'warn' }); }}>افزودن مقصد</Button>
      </Stack>
      </Collapse>
    </Card>
  );
}
