'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber } from '@narenj/contracts';

export interface PublicMenu {
  restaurant: string; branch: string;
  categories: { id: string; name: string; items: { id: string; name: string; description: string; price: number; available: boolean }[] }[];
}

/** Client island: scroll-spy category chips + instant search. Everything else is server-rendered. */
export function MenuView({ menu }: { menu: PublicMenu }) {
  const cats = useMemo(() => menu.categories.filter((c) => c.items.length), [menu]);
  const [active, setActive] = useState(cats[0]?.id);
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const chips = useRef<HTMLDivElement>(null);
  const norm = (s: string) => s.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').toLowerCase();
  const query = norm(q.trim());

  useEffect(() => {
    if (query) return;
    const obs = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id.replace('c-', ''));
    }, { rootMargin: '-88px 0px -60% 0px' });
    cats.forEach((c) => { const el = document.getElementById(`c-${c.id}`); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, [cats, query]);

  useEffect(() => { // keep the active chip visible in the scrolling strip
    const el = chips.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [active]);

  const shown = query ? cats.map((c) => ({ ...c, items: c.items.filter((i) => norm(i.name + ' ' + i.description).includes(query)) })).filter((c) => c.items.length) : cats;

  return (
    <>
      <nav className="nav" aria-label="دسته‌بندی منو">
        <div className="nav-row">
          <div className="chips" ref={chips}>
            {cats.map((c) => (
              <button key={c.id} className="chip" aria-current={!query && active === c.id} onClick={() => { setQ(''); document.getElementById(`c-${c.id}`)?.scrollIntoView(); setActive(c.id); }}>{c.name}</button>
            ))}
          </div>
          <button className="icon-btn" aria-label="جستجو" aria-expanded={searching} onClick={() => { setSearching(!searching); if (searching) setQ(''); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          </button>
        </div>
        {searching && <div className="search"><input autoFocus type="search" inputMode="search" placeholder="جستجو در منو…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="جستجو در منو" /></div>}
      </nav>
      <main>
        {shown.length === 0 && <p className="empty">موردی پیدا نشد</p>}
        {shown.map((c) => (
          <section key={c.id} id={`c-${c.id}`} className="section fade-in">
            <h2>{c.name}</h2>
            {c.items.map((i) => (
              <article key={i.id} className={`item${i.available ? '' : ' off'}`}>
                <div className="row">
                  <span className="name">{i.name}{!i.available && <span className="badge">ناموجود</span>}</span>
                  <span className="leader" aria-hidden="true" />
                  <span className="price">{formatNumber(i.price)}<small>تومان</small></span>
                </div>
                {i.description && <p className="desc">{i.description}</p>}
              </article>
            ))}
          </section>
        ))}
      </main>
    </>
  );
}
