'use client';
import { Alert, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { IconBuildingStore } from '@tabler/icons-react';
import { useSession } from '@/lib/session';
import { toastError } from '@/lib/notify';

/** One person, several restaurants: switch between them, answer an invitation, and the nudge to replace a temporary password. */
export function AccountExtras({ onPassword }: { onPassword: () => void }) {
  const { me, switchRestaurant, answerInvitation } = useSession();
  const others = me.memberships.filter((m) => !m.current);
  const run = (f: () => Promise<void>) => f().catch(toastError);
  return (
    <Stack gap="xs">
      {me.user.mustChangePassword && (
        <Alert color="yellow" variant="light" p="xs">
          <Text size="sm">گذرواژهٔ شما را کسی دیگر تعیین کرده است. تا خودتان آن را عوض نکنید، حساب شما را نمی‌شود به مجموعهٔ دیگری دعوت کرد.</Text>
          <Button size="compact-sm" variant="light" color="yellow" mt={6} onClick={onPassword}>تغییر گذرواژه</Button>
        </Alert>
      )}
      {me.invitations.map((i) => (
        <Alert key={i.userId} color="blue" variant="light" p="xs" icon={<IconBuildingStore size={18} />}>
          <Text size="sm">«{i.name}» شما را دعوت کرده است.</Text>
          <Group gap={6} mt={6}>
            <Button size="compact-sm" onClick={() => run(() => answerInvitation(i.userId, true))}>پذیرفتن</Button>
            <Button size="compact-sm" variant="default" onClick={() => run(() => answerInvitation(i.userId, false))}>نپذیرفتن</Button>
          </Group>
        </Alert>
      ))}
      {others.length > 0 && (
        <Stack gap={4}>
          <Text size="xs" c="dimmed">شما در این مجموعه‌ها هم عضو هستید</Text>
          {others.map((m) => (
            <Group key={m.userId} justify="space-between" wrap="nowrap">
              <Text size="sm" truncate>{m.name}</Text>
              <Button size="compact-sm" variant="light" onClick={() => run(() => switchRestaurant(m.userId))}>رفتن به این مجموعه</Button>
            </Group>
          ))}
        </Stack>
      )}
      {me.user.assignments.length > 1 && (
        <Group gap={4}>{me.user.assignments.map((a, i) => <Badge key={i} variant="outline" color="gray" size="xs">{a.roleName}{a.branchId ? ` · ${me.branches.find((b) => b.id === a.branchId)?.name ?? ''}` : ''}</Badge>)}</Group>
      )}
    </Stack>
  );
}
