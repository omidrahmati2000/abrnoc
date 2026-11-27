'use client';
import type { ReactNode } from 'react';
import { Drawer, Modal } from '@mantine/core';
import { useIsMobile } from '@/lib/responsive';

interface Props { opened: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; size?: string | number; full?: boolean }

/** Phones: a bottom sheet (thumb-reachable, swipe-style); desktop: a centered dialog. One API for both. */
export function Sheet({ opened, onClose, title, children, size = 'md', full }: Props) {
  const mobile = useIsMobile();
  if (mobile) {
    return (
      <Drawer opened={opened} onClose={onClose} title={title} position="bottom" size={full ? '100%' : 'auto'}
        radius={full ? 0 : 'lg'} padding="md" zIndex={300} lockScroll
        styles={{ content: { maxHeight: full ? '100dvh' : '92dvh', paddingBottom: 'env(safe-area-inset-bottom)' }, header: { minHeight: 52 }, title: { fontWeight: 700 } }}>
        {children}
      </Drawer>
    );
  }
  return <Modal opened={opened} onClose={onClose} title={title} centered size={size} zIndex={300}>{children}</Modal>;
}
