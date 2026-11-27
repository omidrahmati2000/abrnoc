'use client';
import { Alert, Button, Code, CopyButton, Group, Stack, Text } from '@mantine/core';
import { IconKey } from '@tabler/icons-react';

/** A temporary password is shown exactly once; the server keeps only its hash. */
export function OneTimeSecret({ username, password, onClose }: { username: string; password: string; onClose: () => void }) {
  return (
    <Alert color="teal" icon={<IconKey />} title="حساب ساخته شد — گذرواژهٔ موقت فقط همین یک بار نمایش داده می‌شود" data-testid="one-time-secret">
      <Stack gap="xs">
        <Group gap="xs"><Text size="sm">نام کاربری:</Text><Code dir="ltr">{username}</Code></Group>
        <Group gap="xs"><Text size="sm">گذرواژهٔ موقت:</Text><Code dir="ltr" data-testid="temp-password">{password}</Code>
          <CopyButton value={password}>{({ copied, copy }) => <Button size="compact-sm" variant="light" onClick={copy}>{copied ? 'کپی شد' : 'کپی'}</Button>}</CopyButton></Group>
        <Text size="xs" c="dimmed">آن را امن به صاحب حساب بدهید و بخواهید پس از ورود عوضش کند.</Text>
        <Button size="compact-sm" variant="default" onClick={onClose} w="fit-content">متوجه شدم</Button>
      </Stack>
    </Alert>
  );
}
