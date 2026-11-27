'use client';
import { useMediaQuery } from '@mantine/hooks';

/** < 62em (tablets and phones): navigation moves to a bottom tab bar + drawer; desktop keeps the top bar. */
export function useIsCompact() {
  return useMediaQuery('(max-width: 61.99em)', true, { getInitialValueInEffect: false }) ?? true;
}

/** < 48em (768px): phones. The app switches to native-style patterns (bottom tabs, sheets, cards), not a squeezed desktop. */
export function useIsMobile() {
  return useMediaQuery('(max-width: 47.99em)', true, { getInitialValueInEffect: false }) ?? true;
}
