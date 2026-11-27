'use client';
import { useCallback, useState } from 'react';
import Cropper from 'react-easy-crop';
import { Alert, Badge, Button, Group, List, Slider, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconBulb } from '@tabler/icons-react';
import { formatNumber } from '@narenj/contracts';
import { Sheet } from '@/components/Sheet';
import { cropAndEncode, type Area, type Encoded, type Loaded, type Preset } from '@/lib/image';
import { toastError } from '@/lib/notify';

/** Fixed-ratio cropper (pinch / drag / zoom) that outputs a small WebP at the recommended size. */
export function ImageCropDialog({ loaded, preset, onCancel, onDone }: { loaded: Loaded | null; preset: Preset; onCancel: () => void; onDone: (e: Encoded) => void }) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [busy, setBusy] = useState(false);
  const onComplete = useCallback((_: Area, px: Area) => setArea(px), []);
  const small = !!loaded && loaded.width < preset.minSourceW;

  async function confirm() {
    if (!loaded || !area) return;
    setBusy(true);
    try { onDone(await cropAndEncode(loaded.url, area, preset)); } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  return (
    <Sheet opened={!!loaded} onClose={onCancel} title={`برش و تنظیم — ${preset.label}`} full size="lg">
      {loaded && (
        <Stack>
          <Alert variant="light" color="orange" icon={<IconBulb size={18} />} py="xs">
            <Text size="sm" fw={600}>اندازهٔ پیشنهادی: {preset.recommended}</Text>
            <Text size="xs" c="dimmed">تصویر را با انگشت جابه‌جا و با دو انگشت (یا نوار پایین) بزرگ‌نمایی کنید. خروجی خودکار به WebP فشرده می‌شود.</Text>
          </Alert>
          {small && <Alert variant="light" color="yellow" icon={<IconAlertTriangle size={18} />} py="xs"><Text size="sm">عرض عکس شما {formatNumber(loaded.width)} پیکسل است؛ برای کیفیت بهتر عکسی با عرض حداقل {formatNumber(preset.minSourceW)} پیکسل بگیرید.</Text></Alert>}
          <div dir="ltr" style={{ position: 'relative', width: '100%', height: 'min(56dvh, 420px)', background: '#111', borderRadius: 14, overflow: 'hidden', touchAction: 'none' }}>
            <Cropper image={loaded.url} crop={crop} zoom={zoom} aspect={preset.aspect} cropShape={preset.round ? 'round' : 'rect'} showGrid={!preset.round} minZoom={1} maxZoom={4} zoomSpeed={0.5}
              onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={onComplete} />
          </div>
          <div><Slider min={1} max={4} step={0.02} value={zoom} onChange={setZoom} label={null} aria-label="بزرگ‌نمایی" /></div>
          <Group gap="xs"><Badge variant="light" color="gray">اصلی: {formatNumber(loaded.width)}×{formatNumber(loaded.height)}</Badge><Badge variant="light" color="teal">خروجی: تا {formatNumber(preset.outW)}×{formatNumber(preset.outH)} · WebP</Badge></Group>
          <List size="xs" c="dimmed" spacing={2}>{preset.tips.map((t) => <List.Item key={t}>{t}</List.Item>)}</List>
          <Group grow>
            <Button size="lg" variant="default" onClick={onCancel}>انصراف</Button>
            <Button size="lg" onClick={confirm} loading={busy} disabled={!area}>تأیید برش</Button>
          </Group>
        </Stack>
      )}
    </Sheet>
  );
}
