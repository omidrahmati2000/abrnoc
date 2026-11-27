'use client';
import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { IconCloudOff, IconRefresh } from '@tabler/icons-react';
import { bridge, describe, discard, flush, retry, useQueue } from '@/lib/offline';
import { Sheet } from '@/components/Sheet';

/** Connects the offline queue to the rest of the app (refresh data after a sync, show notices) and shows its state: offline, sending, or needs attention. */
export function OfflineBar() {
  const qc = useQueryClient();
  const q = useQueue();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    bridge({
      synced: () => { qc.invalidateQueries({ queryKey: ['orders'] }); qc.invalidateQueries({ queryKey: ['order'] }); qc.invalidateQueries({ queryKey: ['stock'] }); },
      notice: (message, tone) => notifications.show({ message, color: tone === 'warn' ? 'red' : 'blue', autoClose: 7000 }),
    });
  }, [qc]);
  if (q.online && q.ops.length === 0) return null;

  const waiting = q.queued;
  return (
    <>
      <Alert role="status" aria-live="polite" mb="sm" variant="light" color={q.failed ? 'red' : q.online ? 'blue' : 'yellow'} icon={<IconCloudOff />} py="xs">
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text size="sm" fw={600}>
            {!q.online ? `آفلاین هستید. سفارش‌ها در گوشی ذخیره می‌شوند و با وصل شدن اینترنت ارسال می‌شوند.${waiting ? ` (${waiting} مورد در صف)` : ''}`
              : q.failed ? `${q.failed} مورد ارسال نشد و نیاز به بررسی دارد.`
              : q.flushing ? `در حال ارسال ${waiting} مورد…` : `${waiting} مورد در صف ارسال است.`}
          </Text>
          <Group gap={6} wrap="nowrap">
            {q.ops.length > 0 && <Button size="compact-sm" variant="default" onClick={() => setOpen(true)}>مشاهده</Button>}
            {q.online && waiting > 0 && !q.flushing && <Button size="compact-sm" variant="light" leftSection={<IconRefresh size={14} />} onClick={() => void flush()}>تلاش دوباره</Button>}
          </Group>
        </Group>
      </Alert>
      <Sheet opened={open} onClose={() => setOpen(false)} title="در انتظار ارسال" size="md">
        <Stack gap="xs">
          {q.ops.length === 0 && <Text c="dimmed" ta="center">چیزی در صف نیست.</Text>}
          {q.ops.map((op) => (
            <Stack key={op.key} gap={4} py={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Text size="sm" fw={600}>{describe(op, q.ops)}</Text>
                <Badge variant="light" color={op.state === 'failed' ? 'red' : 'gray'}>{op.state === 'failed' ? 'ارسال نشد' : 'در صف'}</Badge>
              </Group>
              {op.error && <Text size="xs" c="red.7">{op.error}</Text>}
              <Group gap={6}>
                {op.state === 'failed' && <Button size="compact-sm" variant="light" onClick={() => retry(op.key)}>دوباره</Button>}
                <Button size="compact-sm" variant="subtle" color="red" onClick={() => discard(op.key)}>حذف</Button>
              </Group>
            </Stack>
          ))}
          <Text size="xs" c="dimmed">اقلام در صف هنوز به آشپزخانه نرسیده‌اند. قیمت آن‌ها هنگام ثبت نهایی روی سرور تعیین می‌شود و ممکن است با پیش‌نمایش فرق کند.</Text>
        </Stack>
      </Sheet>
    </>
  );
}
