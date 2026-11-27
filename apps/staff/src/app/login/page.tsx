'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Card, Center, Code, Group, PasswordInput, Stack, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { IconToolsKitchen2, IconInfoCircle } from '@tabler/icons-react';
import { api, HttpError } from '@/lib/api';
import { permissionsAt, type Me } from '@narenj/contracts';
import { firstAllowed } from '@/lib/nav';

const DEMO = [
  ['owner', 'مدیر (هر دو شعبه)'], ['cashier', 'صندوق – ولیعصر'], ['cashier_b', 'صندوق دوم – ولیعصر'], ['waiter', 'گارسون – ولیعصر'], ['waiter_b', 'گارسون دوم – ولیعصر'], ['kitchen', 'آشپزخانه – ولیعصر'],
  ['manager', 'رئیس شعبه ۱ (فقط ولیعصر)'], ['manager2', 'رئیس شعبه ۲ (فقط سعادت‌آباد)'], ['dual', 'صندوق و انباردار با هم'], ['partner', 'یک نفر در دو مجموعه (نارنج و آرام)'], ['stock', 'انباردار'], ['cashier2', 'صندوق – سعادت‌آباد'], ['kitchen2', 'آشپزخانه – سعادت‌آباد'],
];

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  useEffect(() => { fetch('/api/public/config').then((r) => r.json()).then((c) => setDemo(!!c.demoHints)).catch(() => undefined); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api('/auth/login', { body: { username, password } });
      const me = await api<Me>('/auth/me');
      router.replace(firstAllowed(permissionsAt(me.user.assignments, me.branches[0]?.id ?? null)));          // role-aware landing: manager -> dashboard, floor staff -> orders
    }
    catch (err) { setError(err instanceof HttpError ? err.status === 429 ? 'تلاش‌های ناموفق زیاد بود؛ یک دقیقه صبر کنید' : err.message : 'خطا'); }
    finally { setBusy(false); }
  }

  return (
    <Center mih="100vh" p="md">
      <Stack w="100%" maw={420} gap="md">
        <Group justify="center" gap="xs"><IconToolsKitchen2 size={32} color="var(--mantine-color-orange-6)" /><Title order={2}>نارنج</Title></Group>
        <Card withBorder padding="lg" component="form" onSubmit={submit}>
          <Stack>
            <TextInput label="نام کاربری" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoComplete="username" autoCapitalize="none" dir="ltr" required />
            <PasswordInput label="گذرواژه" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" dir="ltr" required />
            {error && <Alert color="red" variant="light">{error}</Alert>}
            <Button type="submit" loading={busy} fullWidth>ورود</Button>
          </Stack>
        </Card>
        {demo && <Card withBorder padding="md" bg="var(--mantine-color-orange-light)">
          <Group gap="xs" mb={6}><IconInfoCircle size={18} /><Text fw={600} size="sm">حساب‌های نمایشی</Text><Code dir="ltr">narenj-demo</Code><Text size="xs" c="dimmed">← گذرواژهٔ همه</Text></Group>
          <Stack gap={2}>
            {DEMO.map(([u, label]) => (
              <UnstyledButton key={u} onClick={() => { setUsername(u); setPassword('narenj-demo'); }}>
                <Group justify="space-between"><Code>{u}</Code><Text size="xs" c="dimmed">{label}</Text></Group>
              </UnstyledButton>
            ))}
          </Stack>
        </Card>}
      </Stack>
    </Center>
  );
}
