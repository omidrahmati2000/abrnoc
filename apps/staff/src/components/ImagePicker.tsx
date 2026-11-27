'use client';
import { useRef, useState } from 'react';
import { ActionIcon, Badge, Box, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { IconCamera, IconPhoto, IconTrash } from '@tabler/icons-react';
import { formatNumber } from '@narenj/contracts';
import { api } from '@/lib/api';
import { ITEM_PHOTO, LOGO_PHOTO, loadForCrop, type Loaded } from '@/lib/image';
import { toastError } from '@/lib/notify';
import { ImageCropDialog } from './ImageCropDialog';

/** Pick (camera or gallery) -> crop at a fixed ratio -> WebP -> upload. value = media id. */
export function ImagePicker({ value, onChange, kind, label, round }: { value: string | null; onChange: (id: string | null) => void; kind: 'item' | 'logo'; label: string; round?: boolean }) {
  const preset = kind === 'logo' ? LOGO_PHOTO : ITEM_PHOTO;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [local, setLocal] = useState<{ url: string; kb: number } | null>(null);
  const src = local?.url ?? (value ? `/api/public/media/${value}` : null);

  async function pick(file: File | undefined) {
    if (!file) return;
    try { setLoaded(await loadForCrop(file)); } catch (e) { toastError(e); }
    if (input.current) input.current.value = '';
  }
  return (
    <div>
      <Text size="sm" fw={500} mb={2}>{label}</Text>
      <Text size="xs" c="dimmed" mb={6}>اندازهٔ پیشنهادی: {preset.recommended}</Text>
      <Group gap="md" wrap="nowrap" align="center">
        <Box w={kind === 'logo' ? 96 : 128} h={96} style={{ borderRadius: round ? '50%' : 14, overflow: 'hidden', border: '1px dashed var(--mantine-color-default-border)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'var(--mantine-color-gray-light)' }}>
          {busy ? <Loader size="sm" /> : src ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setLocal(null)} /> : <IconPhoto size={30} color="var(--mantine-color-dimmed)" />}
        </Box>
        <Stack gap={6}>
          <Group gap="xs">
            <Button size="sm" variant="light" leftSection={<IconCamera size={16} />} onClick={() => input.current?.click()} loading={busy}>{src ? 'تعویض' : 'انتخاب'} تصویر</Button>
            {src && <ActionIcon size="lg" variant="subtle" color="red" aria-label="حذف تصویر" onClick={() => { setLocal(null); onChange(null); }}><IconTrash size={18} /></ActionIcon>}
          </Group>
          {local && <Badge variant="light" color="teal" w="fit-content">WebP · {formatNumber(local.kb)} کیلوبایت</Badge>}
        </Stack>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pick(e.target.files?.[0])} />
      </Group>
      <ImageCropDialog loaded={loaded} preset={preset} onCancel={() => setLoaded(null)} onDone={async (enc) => {
        setBusy(true);
        try { const r = await api<{ id: string }>('/media', { body: { kind, data: enc.base64 } }); setLocal({ url: enc.preview, kb: enc.kb }); onChange(r.id); setLoaded(null); }
        catch (e) { toastError(e); } finally { setBusy(false); }
      }} />
    </div>
  );
}
