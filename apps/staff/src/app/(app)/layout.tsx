'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ActionIcon, Anchor, Badge, Box, Button, Container, Divider, Drawer, Group, PasswordInput, Select, Stack, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core';
import { IconDots, IconKey, IconLayoutSidebarRightCollapse, IconLayoutSidebarRightExpand, IconLogout, IconMoon, IconSun, IconToolsKitchen2 } from '@tabler/icons-react';
import { OfflineBar } from '@/components/OfflineBar';
import { NotificationBell } from '@/components/NotificationBell';
import { AccountExtras } from '@/components/AccountExtras';
import { SessionProvider, useSession } from '@/lib/session';
import { visibleNav, firstAllowed } from '@/lib/nav';
import { useIsCompact } from '@/lib/responsive';
import { api } from '@/lib/api';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

function ChangePassword({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState(''); const [next, setNext] = useState(''); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api('/auth/password', { body: { current, next } }); toastOk('گذرواژه عوض شد؛ دستگاه‌های دیگر خارج شدند'); setCurrent(''); setNext(''); onClose(); }
    catch (e) { toastError(e); } finally { setBusy(false); }
  }
  return (
    <Sheet opened={opened} onClose={onClose} title="تغییر گذرواژهٔ من" size="sm">
      <Stack>
        <PasswordInput label="گذرواژهٔ فعلی" dir="ltr" size="md" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} autoComplete="current-password" />
        <PasswordInput label="گذرواژهٔ جدید (دست‌کم ۸ نویسه)" dir="ltr" size="md" value={next} onChange={(e) => setNext(e.currentTarget.value)} autoComplete="new-password" />
        <Button size="md" onClick={save} loading={busy} disabled={!current || next.length < 8}>ذخیره</Button>
      </Stack>
    </Sheet>
  );
}

/** Account block shared by the desktop header menu and the phone "more" drawer. */
function Account({ onNavigate, onPassword, compact }: { onNavigate?: () => void; onPassword: () => void; compact?: boolean }) {
  const { me, branchId, setBranch, logout } = useSession();
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  if (compact) {
    return (
      <Stack gap={4}>
        <Group justify="space-between" wrap="nowrap" gap="xs"><Text fw={600} size="sm" truncate>{me.user.displayName}</Text><Badge variant="light" color="orange">{me.user.roleName}</Badge></Group>
        <AccountExtras onPassword={() => { onNavigate?.(); onPassword(); }} />
        <Button variant="subtle" color="gray" size="sm" justify="flex-start" leftSection={colorScheme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />} onClick={() => toggleColorScheme()}>{colorScheme === 'dark' ? 'حالت روشن' : 'حالت تاریک'}</Button>
        <Button variant="subtle" color="gray" size="sm" justify="flex-start" leftSection={<IconKey size={16} />} onClick={() => { onNavigate?.(); onPassword(); }}>تغییر گذرواژه</Button>
        <Button variant="subtle" color="red" size="sm" justify="flex-start" leftSection={<IconLogout size={16} />} onClick={logout}>خروج</Button>
      </Stack>
    );
  }
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="nowrap">
        <div><Text fw={700}>{me.user.displayName}</Text><Text size="xs" c="dimmed">{me.restaurant}</Text></div>
        <Badge variant="light" color="orange" size="lg">{me.user.roleName}</Badge>
      </Group>
      <AccountExtras onPassword={() => { onNavigate?.(); onPassword(); }} />
      {me.branches.length > 1 && (
        <Select label="شعبهٔ فعال" size="md" allowDeselect={false} data={me.branches.map((b) => ({ value: b.id, label: `شعبه ${b.name}` }))} value={branchId} onChange={(v) => { if (v) { setBranch(v); onNavigate?.(); } }} comboboxProps={{ zIndex: 400 }} />
      )}
      <Button variant="default" size="md" leftSection={colorScheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />} onClick={() => toggleColorScheme()}>{colorScheme === 'dark' ? 'حالت روشن' : 'حالت تاریک'}</Button>
      <Button variant="default" size="md" leftSection={<IconKey size={18} />} onClick={() => { onNavigate?.(); onPassword(); }}>تغییر گذرواژه</Button>
      <Button variant="light" color="red" size="md" leftSection={<IconLogout size={18} />} onClick={logout}>خروج</Button>
    </Stack>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { me, branchName, branchId, setBranch, permissions } = useSession();
  const path = usePathname();
  const router = useRouter();
  const mobile = useIsCompact();
  const [more, setMore] = useState(false);
  const [pw, setPw] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem('nav-collapsed') === '1'); } catch { /* storage unavailable */ } }, []);
  const toggleNav = () => setCollapsed((c) => { try { localStorage.setItem('nav-collapsed', c ? '0' : '1'); } catch { /* ignore */ } return !c; });
  const links = visibleNav(permissions);
  const current = links.find((l) => path.startsWith(l.href));
  useEffect(() => { if (!current) router.replace(firstAllowed(permissions)); }, [current, permissions, router]);
  useEffect(() => setMore(false), [path]);

  const primary = links.length > 5 ? links.slice(0, 4) : links;
  const overflow = links.length > 5 ? links.slice(4) : [];

  if (mobile) {
    return (
      <Box mih="100dvh" bg="light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-8))">
        <Anchor href="#main" className="skip-link">رفتن به محتوای اصلی</Anchor>
        <Box component="header" pos="sticky" top={0} style={{ zIndex: 100, paddingTop: 'env(safe-area-inset-top)', borderBottom: '1px solid var(--mantine-color-default-border)' }} bg="var(--mantine-color-body)">
          <Group justify="space-between" px="md" h={52} wrap="nowrap">
            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
              <IconToolsKitchen2 size={22} color="var(--mantine-color-orange-6)" />
              <Text fw={700} truncate>{current?.label ?? 'نارنج'}</Text>
            </Group>
            <UnstyledButton onClick={() => setMore(true)} aria-label="منو و حساب" style={{ minHeight: 44 }}>
              <Group gap={6} wrap="nowrap"><Badge variant="light" color="gray">{branchName}</Badge><IconDots size={22} /></Group>
            </UnstyledButton>
            <NotificationBell />
          </Group>
        </Box>
        <Box component="main" id="main" tabIndex={-1} px="sm" pt="sm" style={{ paddingBottom: primary.length > 1 || overflow.length > 0 ? 'calc(84px + env(safe-area-inset-bottom))' : 'calc(24px + env(safe-area-inset-bottom))' }}><OfflineBar />{current ? children : null}</Box>
        {(primary.length > 1 || overflow.length > 0) && <Box component="nav" aria-label="ناوبری اصلی" pos="fixed" bottom={0} left={0} right={0} bg="var(--mantine-color-body)"
          style={{ zIndex: 120, borderTop: '1px solid var(--mantine-color-default-border)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <Group gap={0} grow wrap="nowrap" align="stretch">
            {primary.map((l) => {
              const on = path.startsWith(l.href);
              return (
                <UnstyledButton key={l.href} component={Link} href={l.href} aria-current={on ? 'page' : undefined} py={8} style={{ minHeight: 60, textAlign: 'center', color: on ? 'var(--mantine-color-orange-6)' : 'var(--mantine-color-dimmed)' }}>
                  <Stack gap={2} align="center"><l.icon size={24} stroke={on ? 2.2 : 1.6} /><Text size="xs" fw={on ? 700 : 500} lh={1.1}>{l.short}</Text></Stack>
                </UnstyledButton>
              );
            })}
            {overflow.length > 0 && (
              <UnstyledButton py={8} onClick={() => setMore(true)} style={{ minHeight: 60, textAlign: 'center', color: 'var(--mantine-color-dimmed)' }}>
                <Stack gap={2} align="center"><IconDots size={24} /><Text size="xs" lh={1.1}>بیشتر</Text></Stack>
              </UnstyledButton>
            )}
          </Group>
        </Box>}
        <Drawer opened={more} onClose={() => setMore(false)} position="bottom" size="auto" radius="lg" zIndex={300} title="منو و حساب"
          styles={{ content: { maxHeight: '92dvh', paddingBottom: 'env(safe-area-inset-bottom)' } }}>
          <Stack gap="md">
            {overflow.length > 0 && (<>
              <Stack gap={4}>{overflow.map((l) => (
                <UnstyledButton key={l.href} component={Link} href={l.href} aria-current={path.startsWith(l.href) ? 'page' : undefined} px="sm" style={{ minHeight: 48, borderRadius: 10, background: path.startsWith(l.href) ? 'var(--mantine-color-orange-light)' : undefined }}>
                  <Group gap="sm" h={48}><l.icon size={22} /><Text fw={500}>{l.label}</Text></Group>
                </UnstyledButton>))}
              </Stack>
              <Divider />
            </>)}
            <Account onNavigate={() => setMore(false)} onPassword={() => setPw(true)} />
          </Stack>
        </Drawer>
        <ChangePassword opened={pw} onClose={() => setPw(false)} />
      </Box>
    );
  }

  const line = '1px solid var(--mantine-color-default-border)';
  return (
    <Box mih="100dvh" bg="light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-8))" style={{ display: 'flex' }}>
      <Anchor href="#main" className="skip-link">رفتن به محتوای اصلی</Anchor>
      {!collapsed && <Box component="aside" w={264} p="md" bg="var(--mantine-color-body)" style={{ borderInlineEnd: line, position: 'sticky', top: 0, height: '100dvh', flexShrink: 0, overflowY: 'auto' }}>
        <Stack h="100%" justify="space-between" gap="lg">
          <Stack gap="lg">
            <div>
              <Group gap="xs" wrap="nowrap"><IconToolsKitchen2 color="var(--mantine-color-orange-6)" /><Text fw={800} size="lg" truncate style={{ flex: 1 }}>{me.restaurant}</Text><NotificationBell /></Group>
              {me.branches.length > 1
                ? <Select aria-label="شعبهٔ فعال" mt="xs" size="sm" allowDeselect={false} data={me.branches.map((b) => ({ value: b.id, label: `شعبه ${b.name}` }))} value={branchId} onChange={(v) => v && setBranch(v)} />
                : <Badge variant="light" color="gray" mt={6}>شعبه {branchName}</Badge>}
            </div>
            <Stack gap={4} component="nav" aria-label="ناوبری اصلی">
              {links.map((l) => {
                const on = path.startsWith(l.href);
                return (
                  <UnstyledButton key={l.href} component={Link} href={l.href} aria-current={on ? 'page' : undefined} px="sm" h={44}
                    style={{ borderRadius: 8, background: on ? 'var(--mantine-color-orange-light)' : undefined, color: on ? 'var(--mantine-color-orange-light-color)' : undefined }}>
                    <Group gap="sm" h={44} wrap="nowrap"><l.icon size={20} /><Text fw={on ? 700 : 500}>{l.label}</Text></Group>
                  </UnstyledButton>
                );
              })}
            </Stack>
          </Stack>
          <Stack gap="xs"><Divider /><Button variant="subtle" color="gray" size="sm" justify="flex-start" leftSection={<IconLayoutSidebarRightCollapse size={16} />} onClick={toggleNav}>جمع کردن منو</Button><Account compact onPassword={() => setPw(true)} /></Stack>
        </Stack>
      </Box>}
      <Box component="main" id="main" tabIndex={-1} style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        {collapsed && <ActionIcon variant="default" size="lg" aria-label="باز کردن منو" onClick={toggleNav} style={{ position: 'fixed', top: 8, insetInlineStart: 8, zIndex: 100 }}><IconLayoutSidebarRightExpand size={20} /></ActionIcon>}
        <Container size="xl" py="md" pt={collapsed ? 56 : undefined}><OfflineBar />{current ? children : null}</Container>
      </Box>
      <ChangePassword opened={pw} onClose={() => setPw(false)} />
    </Box>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return <SessionProvider><Shell>{children}</Shell></SessionProvider>;
}
