'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Card, Center, Group, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconShieldLock } from '@tabler/icons-react';
import { api, HttpError } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api('/auth/login', { body: { username, password } }); router.replace('/tenants'); }
    catch (err) { setError(err instanceof HttpError ? err.status === 429 ? 'تلاش‌های ناموفق زیاد بود؛ یک دقیقه صبر کنید' : err.message : 'خطا'); }
    finally { setBusy(false); }
  }
  return (
    <Center mih="100vh" p="md">
      <Stack w="100%" maw={400} gap="md">
        <Group justify="center" gap="xs"><IconShieldLock size={30} color="var(--mantine-color-indigo-6)" /><Title order={2}>مدیریت پلتفرم</Title></Group>
        <Card withBorder padding="lg" component="form" onSubmit={submit}>
          <Stack>
            <TextInput label="نام کاربری" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoComplete="username" autoCapitalize="none" dir="ltr" required />
            <PasswordInput label="گذرواژه" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" dir="ltr" required />
            {error && <Alert color="red" variant="light">{error}</Alert>}
            <Button type="submit" loading={busy} fullWidth>ورود</Button>
          </Stack>
        </Card>
        <Text size="xs" c="dimmed" ta="center">ورود فقط برای اپراتورهای پلتفرم؛ کارکنان رستوران‌ها از صفحهٔ اصلی وارد شوند.</Text>
      </Stack>
    </Center>
  );
}
