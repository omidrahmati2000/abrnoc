'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ActionIcon, Anchor, Badge, Box, Button, Container, Divider, Drawer, Group, Modal, PasswordInput, Stack, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconBuildingStore, IconKey, IconLogout, IconMenu2, IconMoon, IconShieldLock, IconSun, IconUsers } from '@tabler/icons-react';
import { SessionProvider, useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';

function ChangePassword({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api('/auth/password', { body: { current, next } }); toastOk('گذرواژه عوض شد؛ نشست‌های دیگر بسته شدند'); setCurrent(''); setNext(''); onClose(); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  }
  return (
    <Modal opened={opened} onClose={onClose} title="تغییر گذرواژهٔ من" centered>
      <Stack>
        <PasswordInput label="گذرواژهٔ فعلی" dir="ltr" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} autoComplete="current-password" />
        <PasswordInput label="گذرواژهٔ جدید (دست‌کم ۱۰ نویسه)" dir="ltr" value={next} onChange={(e) => setNext(e.currentTarget.value)} autoComplete="new-password" />
        <Button onClick={save} loading={busy} disabled={!current || next.length < 10}>ذخیره</Button>
      </Stack>
    </Modal>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { can } = useSession();
  const path = usePathname();
  const links = [
    { href: '/tenants', label: 'مجموعه‌ها', icon: IconBuildingStore, show: can('tenant.view') },
    { href: '/admins', label: 'ادمین‌ها', icon: IconUsers, show: can('admin.manage') },
  ].filter((l) => l.show);
  return (
    <Stack gap={4} component="nav" aria-label="ناوبری اصلی">
      {links.map((l) => {
        const on = path.startsWith(l.href);
        return (
          <UnstyledButton key={l.href} component={Link} href={l.href} onClick={onNavigate} aria-current={on ? 'page' : undefined} px="sm" h={44}
            style={{ borderRadius: 8, background: on ? 'var(--mantine-color-indigo-light)' : undefined, color: on ? 'var(--mantine-color-indigo-light-color)' : undefined }}>
            <Group gap="sm" h={44} wrap="nowrap"><l.icon size={20} /><Text fw={on ? 700 : 500}>{l.label}</Text></Group>
          </UnstyledButton>
        );
      })}
    </Stack>
  );
}

/** Identity + account actions live at the foot of the sidebar, away from the task navigation. */
function AccountBlock({ onPassword }: { onPassword: () => void }) {
  const { admin, logout } = useSession();
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  return (
    <Stack gap="xs">
      <Divider />
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text fw={600} truncate>{admin.displayName}</Text><Badge variant="light">{admin.roleName}</Badge>
      </Group>
      <Button variant="subtle" color="gray" justify="flex-start" leftSection={colorScheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />} onClick={() => toggleColorScheme()}>{colorScheme === 'dark' ? 'حالت روشن' : 'حالت تاریک'}</Button>
      <Button variant="subtle" color="gray" justify="flex-start" leftSection={<IconKey size={18} />} onClick={onPassword}>تغییر گذرواژه</Button>
      <Button variant="subtle" color="red" justify="flex-start" leftSection={<IconLogout size={18} />} onClick={logout}>خروج</Button>
    </Stack>
  );
}

function SidebarBody({ onNavigate, onPassword }: { onNavigate?: () => void; onPassword: () => void }) {
  return (
    <Stack h="100%" justify="space-between" gap="lg">
      <Stack gap="lg">
        <Group gap="xs" wrap="nowrap"><IconShieldLock size={24} color="var(--mantine-color-indigo-6)" /><Text fw={800} size="lg">مدیریت پلتفرم</Text></Group>
        <NavLinks onNavigate={onNavigate} />
      </Stack>
      <AccountBlock onPassword={() => { onNavigate?.(); onPassword(); }} />
    </Stack>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const wide = useMediaQuery('(min-width: 48em)', false, { getInitialValueInEffect: false });
  const [pw, setPw] = useState(false);
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  const line = '1px solid var(--mantine-color-default-border)';
  return (
    <Box mih="100dvh" bg="light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-8))" style={{ display: 'flex' }}>
      <Anchor href="#main" className="skip-link">رفتن به محتوای اصلی</Anchor>
      {wide ? (
        <Box component="aside" w={248} p="md" bg="var(--mantine-color-body)" style={{ borderInlineEnd: line, position: 'sticky', top: 0, height: '100dvh', flexShrink: 0 }}>
          <SidebarBody onPassword={() => setPw(true)} />
        </Box>
      ) : (
        <>
          <Drawer opened={open} onClose={() => setOpen(false)} size={280} title="منو" zIndex={300}><SidebarBody onNavigate={() => setOpen(false)} onPassword={() => setPw(true)} /></Drawer>
        </>
      )}
      <Box component="main" id="main" tabIndex={-1} style={{ flex: 1, minWidth: 0 }}>
        {!wide && (
          <Box component="header" p="xs" bg="var(--mantine-color-body)" style={{ borderBottom: line, position: 'sticky', top: 0, zIndex: 50 }}>
            <Group gap="xs">
              <ActionIcon variant="subtle" color="gray" size="lg" aria-label="باز کردن منو" onClick={() => setOpen(true)}><IconMenu2 size={22} /></ActionIcon>
              <IconShieldLock size={20} color="var(--mantine-color-indigo-6)" /><Text fw={800}>مدیریت پلتفرم</Text>
            </Group>
          </Box>
        )}
        <Container size="lg" py="lg">{children}</Container>
      </Box>
      <ChangePassword opened={pw} onClose={() => setPw(false)} />
    </Box>
  );
}
export default function PanelLayout({ children }: { children: ReactNode }) { return <SessionProvider><Shell>{children}</Shell></SessionProvider>; }
