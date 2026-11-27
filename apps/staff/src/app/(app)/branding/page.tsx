'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, ColorInput, Group, SimpleGrid, Stack, Switch, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { IconCheck, IconExternalLink } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Branding, MenuTemplate } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useIsCompact } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { ImagePicker } from '@/components/ImagePicker';

const SWATCHES = ['#d4af69', '#e8a33d', '#d9660f', '#a4262c', '#7a1f2b', '#1f6f5b', '#2f7d8a', '#1f3a5f', '#8a5a44', '#b4566a'];
const TEMPLATES: { id: MenuTemplate; name: string; hint: string; bg: string; fg: string; line: string }[] = [
  { id: 'noir', name: 'نوآر — شب و طلا', hint: 'تاریک، لوکس و باشکوه؛ مناسب رستوران‌های شب و غذاهای اصیل', bg: '#0e0b08', fg: '#f4ecdc', line: 'rgba(212,175,105,.4)' },
  { id: 'ivory', name: 'آیوری — گالری', hint: 'روشن، مینیمال و ادیتوریال؛ عکس‌محور، مناسب کافه و دسر', bg: '#f7f1e6', fg: '#2a211b', line: 'rgba(42,33,27,.2)' },
];

function Mini({ t, accent }: { t: (typeof TEMPLATES)[number]; accent: string }) {
  return (
    <Box style={{ background: t.bg, borderRadius: 12, padding: 12, aspectRatio: '1 / 1.05', display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center', border: '1px solid var(--mantine-color-default-border)' }}>
      <div style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${accent}` }} />
      <div style={{ height: 6, width: '46%', background: accent, borderRadius: 3 }} />
      <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>{[0, 1, 2].map((i) => <div key={i} style={{ height: 8, width: 26, borderRadius: t.id === 'noir' ? 8 : 0, background: i === 0 ? accent : 'transparent', border: `1px solid ${t.line}` }} />)}</div>
      {t.id === 'noir'
        ? [0, 1].map((i) => <div key={i} style={{ display: 'flex', gap: 5, width: '100%', alignItems: 'center' }}><div style={{ width: 22, height: 22, borderRadius: 6, background: t.line }} /><div style={{ flex: 1, height: 4, borderBottom: `2px dotted ${t.line}` }} /><div style={{ width: 20, height: 5, background: accent, borderRadius: 2 }} /></div>)
        : <div style={{ display: 'flex', gap: 6, width: '100%' }}>{[0, 1].map((i) => <div key={i} style={{ flex: 1, borderRadius: 8, background: '#fffdf8', border: `1px solid ${t.line}`, overflow: 'hidden' }}><div style={{ height: 22, background: '#eadfcc' }} /><div style={{ height: 4, margin: 5, background: accent, borderRadius: 2, width: '60%' }} /></div>)}</div>}
    </Box>
  );
}

export default function BrandingPage() {
  const { me, branchId } = useSession();
  const compact = useIsCompact();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['branding'], queryFn: () => api<Branding>('/branding') });
  const [f, setF] = useState<Branding | null>(null);
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => { if (data && !f) setF(data); }, [data, f]);
  // the preview shows the DRAFT live: every change is sent to the menu page inside the frame (same origin only), nothing is saved until "save"
  const frame = useRef<HTMLIFrameElement>(null);
  const post = useCallback(() => {
    if (!f) return;
    frame.current?.contentWindow?.postMessage({ type: 'narenj-branding', branding: { template: f.template, accent: f.accent, logo: f.logoId, tagline: f.tagline, showImages: f.showImages } }, location.origin);
  }, [f]);
  useEffect(() => { post(); }, [post]);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.type === 'narenj-preview-ready') post(); };
    window.addEventListener('message', on); return () => window.removeEventListener('message', on);
  }, [post]);
  const token = me.branches.find((b) => b.id === branchId)?.qr_token;
  const url = token ? `/m/${token}` : null;
  if (!f) return null;
  const dirty = JSON.stringify(f) !== JSON.stringify(data);

  async function save() {
    setBusy(true);
    try { await api('/branding', { method: 'PUT', body: { template: f!.template, accent: f!.accent, logoId: f!.logoId, tagline: f!.tagline, showImages: f!.showImages } }); toastOk('ظاهر منو ذخیره شد'); await qc.invalidateQueries({ queryKey: ['branding'] }); setRev((r) => r + 1); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  }

  return (
    <Stack>
      <Group justify="space-between" wrap="nowrap">
        <Title order={3}>ظاهر منوی مشتری</Title>
        {url && <Button component="a" href={url} target="_blank" variant="default" leftSection={<IconExternalLink size={16} />}>باز کردن منو</Button>}
      </Group>
      <Alert variant="light" color="orange">مشتریان منو را با اسکن QR روی گوشی می‌بینند. قالب، رنگ و لوگوی خودتان را انتخاب کنید؛ در نسخه‌های بعد امکان سفارشی‌سازی کامل صفحه اضافه می‌شود.</Alert>
      <div style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'minmax(0, 1fr) 390px', gap: 20, alignItems: 'start' }}>
        <Stack>
          <Card withBorder padding="md"><Text fw={700} mb="sm">۱. قالب</Text>
            <SimpleGrid cols={2} spacing="xs">{TEMPLATES.map((t) => (
              <UnstyledButton key={t.id} onClick={() => setF({ ...f, template: t.id })} aria-pressed={f.template === t.id}>
                <Card withBorder padding="sm" style={{ borderColor: f.template === t.id ? 'var(--mantine-color-orange-6)' : undefined, borderWidth: f.template === t.id ? 2 : 1 }}>
                  <Mini t={t} accent={f.accent} />
                  <Group justify="space-between" mt="xs" wrap="nowrap"><Text fw={700} size="sm">{t.name}</Text>{f.template === t.id && <IconCheck size={18} color="var(--mantine-color-orange-6)" />}</Group>
                  <Text size="xs" c="dimmed">{t.hint}</Text>
                </Card>
              </UnstyledButton>))}
            </SimpleGrid>
          </Card>
          <Card withBorder padding="md"><Text fw={700} mb="sm">۲. رنگ برند</Text>
            <ColorInput size="md" format="hex" value={f.accent} onChange={(v) => /^#[0-9a-fA-F]{6}$/.test(v) && setF({ ...f, accent: v })} swatches={SWATCHES} swatchesPerRow={5} withEyeDropper={false} popoverProps={{ zIndex: 400 }} label="رنگ اصلی (قیمت‌ها، عنوان‌ها، دکمه‌ها)" description="هر رنگی انتخاب کنید، متن‌ها به‌طور خودکار خوانا می‌مانند." />
          </Card>
          <Card withBorder padding="md"><Text fw={700} mb="sm">۳. لوگو و معرفی</Text>
            <Stack>
              <ImagePicker kind="logo" round label="لوگو (مربع یا دایره، ترجیحاً PNG شفاف)" value={f.logoId} onChange={(id) => setF({ ...f, logoId: id })} />
              <TextInput size="md" label="جملهٔ کوتاه زیر نام" placeholder="مثلاً طعم اصیل ایرانی در دل شهر" maxLength={80} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.currentTarget.value })} />
              <Switch size="md" label="نمایش عکس غذاها در منو" description="عکس هر غذا را از بخش «منو و دستور پخت» اضافه می‌کنید." checked={f.showImages} onChange={(e) => setF({ ...f, showImages: e.currentTarget.checked })} />
            </Stack>
          </Card>
          <Button size="lg" onClick={save} loading={busy} disabled={!dirty}>ذخیرهٔ ظاهر منو</Button>
        </Stack>
        {url && (
          <Box style={compact ? undefined : { position: 'sticky', top: 76 }}>
            <Text size="sm" c="dimmed" mb={6} ta="center">پیش‌نمایش زنده — هر تغییر همان لحظه دیده می‌شود (تا ذخیره نکنید ثبت نمی‌شود)</Text>
            {f.logoId !== (data?.logoId ?? null) && <Text size="xs" c="dimmed" mb={6} ta="center">لوگوی تازه بعد از ذخیره در پیش‌نمایش دیده می‌شود.</Text>}
            <Box style={{ border: compact ? '6px solid #1b1b1d' : '10px solid #1b1b1d', borderRadius: compact ? 26 : 38, overflow: 'hidden', background: '#000', height: compact ? 560 : 740, maxWidth: compact ? 390 : undefined, marginInline: 'auto', boxShadow: '0 20px 50px rgba(0,0,0,.25)' }}>
              <iframe ref={frame} key={rev} title="پیش‌نمایش منو" src={`${url}?v=${rev}`} onLoad={post} style={{ width: '100%', height: '100%', border: 0, background: '#fff' }} />
            </Box>
          </Box>
        )}
      </div>
    </Stack>
  );
}
