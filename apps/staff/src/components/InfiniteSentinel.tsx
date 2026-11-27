'use client';
import { useEffect, useRef } from 'react';
import { Loader, Text } from '@mantine/core';

/**
 * Long lists (order history, stock movements) load the next page only when the person scrolls near the end, never all at once. Put it right after
 * the last row. It works inside any scrolling box or the page itself.
 */
export function InfiniteSentinel({ hasMore, loading, onMore, count, endText = 'پایان فهرست' }: { hasMore: boolean; loading: boolean; onMore: () => void; count: number; endText?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore); more.current = onMore;
  const busy = useRef(loading); busy.current = loading;
  useEffect(() => {
    const el = ref.current; if (!el || !hasMore) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && !busy.current) more.current(); }, { rootMargin: '240px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, count]);                                   // observe again after each page, so a short page that leaves the end still in view loads the next one
  return (
    <div ref={ref} style={{ minHeight: 28, display: 'grid', placeItems: 'center', padding: '6px 0' }} aria-live="polite">
      {loading ? <Loader size="sm" /> : !hasMore && count > 0 ? <Text size="xs" c="dimmed">{endText}</Text> : null}
    </div>
  );
}
