'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The bottom sheet every popup of the menu uses (dish details, the personal basket): slides up smoothly, follows a swipe down, and EVERY way of
 * closing (the X, a tap outside, Escape, a swipe) slides it away smoothly before the page is told. Swiping only starts when the content is at its
 * top, so scrolling the details never closes it by accident. A mouse or pen can drag the handle and the photo.
 */
export function SheetFrame({ label, onClose, children }: { label: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const [drag, setDrag] = useState<{ y: number; active: boolean }>({ y: 0, active: false });
  const done = useRef(false);

  const closeSmoothly = useCallback(() => {
    if (done.current) return; done.current = true;
    setClosing(true); window.setTimeout(onClose, 260);
  }, [onClose]);

  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeSmoothly(); };
    window.addEventListener('keydown', onKey); closeBtn.current?.focus({ preventScroll: true });
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [closeSmoothly]);

  useEffect(() => {
    const el = sheet.current; if (!el) return;
    let y0 = 0, t0 = 0, dy = 0, tracking = false, dragging = false;
    const start = (y: number) => { y0 = y; t0 = Date.now(); dy = 0; tracking = el.scrollTop <= 2; dragging = false; };
    const move = (y: number, e: Event) => {
      if (!tracking) return;
      dy = y - y0;
      if (!dragging && dy > 6 && el.scrollTop <= 2) dragging = true;
      if (!dragging) { if (dy < -6) tracking = false; return; }
      if (e.cancelable) e.preventDefault();
      setDrag({ y: Math.max(0, dy), active: true });
    };
    const end = () => {
      if (!tracking) return; tracking = false;
      if (!dragging) return; dragging = false;
      const v = dy / Math.max(1, Date.now() - t0);                          // px per ms: a quick flick closes it too
      if (dy > Math.min(140, el.clientHeight * 0.25) || v > 0.6) { setDrag({ y: dy, active: false }); closeSmoothly(); }
      else setDrag({ y: 0, active: false });
    };
    const ts = (e: TouchEvent) => start(e.touches[0].clientY), tm = (e: TouchEvent) => move(e.touches[0].clientY, e);
    el.addEventListener('touchstart', ts, { passive: true }); el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    // a mouse or pen drags the handle and the photo; the move/up listeners live on the window for the length of the drag, so letting go outside the sheet still ends it
    const pm = (e: PointerEvent) => { if (e.pointerType !== 'touch') move(e.clientY, e); };
    const pu = (e: PointerEvent) => { if (e.pointerType === 'touch') return; window.removeEventListener('pointermove', pm); window.removeEventListener('pointerup', pu); window.removeEventListener('pointercancel', pu); end(); };
    const pd = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !(e.target as HTMLElement).closest('.grab, .sheet-img')) return;
      start(e.clientY); window.addEventListener('pointermove', pm); window.addEventListener('pointerup', pu); window.addEventListener('pointercancel', pu);
    };
    el.addEventListener('pointerdown', pd);
    return () => {
      el.removeEventListener('touchstart', ts); el.removeEventListener('touchmove', tm); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
      el.removeEventListener('pointerdown', pd); window.removeEventListener('pointermove', pm); window.removeEventListener('pointerup', pu); window.removeEventListener('pointercancel', pu);
    };
  }, [closeSmoothly]);

  const moved = !closing && drag.y > 0;
  return (
    <div className={`scrim${closing ? ' closing' : ''}`} style={moved ? { opacity: Math.max(0.25, 1 - drag.y / 420), transition: drag.active ? 'none' : undefined } : undefined} onClick={closeSmoothly}>
      <div ref={sheet} className={`sheet${closing ? ' closing' : ''}${drag.active ? ' dragging' : ''}`} role="dialog" aria-modal="true" aria-label={label}
        style={moved ? { transform: `translateY(${drag.y}px)` } : undefined} onClick={(e) => e.stopPropagation()}>
        <span className="grab" aria-hidden="true" />
        <button ref={closeBtn} className="sheet-close" onClick={closeSmoothly} aria-label="بستن"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        {children(closeSmoothly)}
      </div>
    </div>
  );
}
