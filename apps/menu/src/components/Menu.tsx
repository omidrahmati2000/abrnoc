'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TAG_LABEL, formatNumber, type PublicMenu } from '@narenj/contracts';
import { accentVars } from '../lib-color';
import { ItemSheet } from './ItemSheet';
import { Ornament } from './Ornament';
import { CartSheet } from './CartSheet';
import { defaultVariant, needsChoice, useCart, type CartLine } from '../lib-cart';

type Cat = PublicMenu['categories'][number];
type Item = Cat['items'][number];
const norm = (s: string) => s.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').toLowerCase();
const BG = { noir: '#0e0b08', ivory: '#f7f1e6' } as const;

function Photo({ id, alt, eager }: { id: string; alt: string; eager?: boolean }) {
  const [bad, setBad] = useState(false);
  if (bad) return <div className="ph ph-empty" aria-hidden="true" />;
  return <div className="ph"><img src={`/api/public/media/${id}`} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setBad(true)} /></div>;
}

function Price({ value }: { value: number }) { return <span className="price">{formatNumber(value)}<small>تومان</small></span>; }

export function Menu({ menu }: { menu: PublicMenu }) {
  // inside the owner's branding preview the page also follows the draft the owner is editing (same-origin messages from the parent window only)
  const [live, setLive] = useState<Partial<PublicMenu['branding']> | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== window.parent) return;
      const m = e.data?.branding; if (e.data?.type !== 'narenj-branding' || !m || typeof m !== 'object') return;
      const ok: Partial<PublicMenu['branding']> = {};
      if (m.template === 'noir' || m.template === 'ivory') ok.template = m.template;
      if (typeof m.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(m.accent)) ok.accent = m.accent;
      if (m.logo === null || (typeof m.logo === 'string' && /^[0-9a-f-]{36}$/i.test(m.logo))) ok.logo = m.logo;
      if (typeof m.tagline === 'string') ok.tagline = m.tagline.slice(0, 80);
      if (typeof m.showImages === 'boolean') ok.showImages = m.showImages;
      setLive(ok);
    };
    window.addEventListener('message', on); window.parent.postMessage({ type: 'narenj-preview-ready' }, location.origin);
    return () => window.removeEventListener('message', on);
  }, []);
  const { template, accent, logo, tagline, showImages } = { ...menu.branding, ...(live ?? {}) };
  const cats = useMemo(() => menu.categories.filter((c) => c.items.length), [menu]);
  const [active, setActive] = useState(cats[0]?.id);
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const chips = useRef<HTMLDivElement>(null);
  const query = norm(q.trim());
  const byId = useMemo(() => new Map(cats.flatMap((c) => c.items).map((i) => [i.id, i])), [cats]);
  const vars = accentVars(accent, BG[template]);
  const cart = useCart(`${menu.restaurant}|${menu.branch}`, byId);
  const [basketOpen, setBasketOpen] = useState(false);
  const [logoBad, setLogoBad] = useState(false);
  useEffect(() => setLogoBad(false), [logo]);
  const [toast, setToast] = useState('');
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(''), 1800); return () => window.clearTimeout(t); }, [toast]);
  const addLine = (l: CartLine) => { cart.add(l); setToast('به سبد اضافه شد'); };

  // deep link + browser back button close the sheet instead of leaving the menu
  useEffect(() => {
    const fromHash = () => { const id = decodeURIComponent(location.hash.slice(1)); const it = byId.get(id); setOpenId(it && (it.showDetails || it.variants.length > 1 || it.addons.length > 0) ? id : null); };
    fromHash(); window.addEventListener('popstate', fromHash); return () => window.removeEventListener('popstate', fromHash);
  }, [byId]);
  const open = useCallback((id: string) => { history.pushState(null, '', `#${id}`); setOpenId(id); }, []);
  const close = useCallback(() => { if (location.hash) history.back(); else setOpenId(null); }, []);

  useEffect(() => {
    if (query) return;
    const obs = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id.replace('c-', ''));
    }, { rootMargin: '-96px 0px -60% 0px' });
    cats.forEach((c) => { const el = document.getElementById(`c-${c.id}`); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, [cats, query]);
  useEffect(() => { chips.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }, [active]);

  const matches = (i: Item) => norm([i.name, i.description, ...(i.details?.ingredients ?? [])].join(' ')).includes(query);
  const shown = query ? cats.map((c) => ({ ...c, items: c.items.filter(matches) })).filter((c) => c.items.length) : cats;

  const eagerIds = new Set(cats.flatMap((c) => c.items).filter((i) => i.image).slice(0, 4).map((i) => i.id));
  const quick = (i: Item) => { if (needsChoice(i)) open(i.id); else addLine({ itemId: i.id, variantId: defaultVariant(i), addonIds: [], qty: 1 }); };
  const addBtn = (i: Item) => !i.available ? null : (
    <button type="button" className="add" aria-label={`افزودن ${i.name} به سبد`} onClick={() => quick(i)}>
      {cart.qtyOf(i.id) > 0 ? <span className="n">{formatNumber(cart.qtyOf(i.id))}</span> : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>}
    </button>);
  const row = (i: Item) => {
    const clickable = i.showDetails || i.variants.length > 1 || i.addons.length > 0;
    const inner = (
      <>
        {showImages && i.image && <Photo id={i.image} alt={i.name} eager={eagerIds.has(i.id)} />}
        <div className="body">
          <div className="line"><span className="name">{i.name}{!i.available && <span className="badge">ناموجود</span>}</span><span className="leader" aria-hidden="true" /><Price value={i.price} /></div>
          {i.description && <p className="desc">{i.description}</p>}
          {i.variants.length > 1 && <p className="sizes">{i.variants.map((v) => v.name).join(' · ')}</p>}
          {(i.details?.tags?.length ?? 0) > 0 && <div className="tags small">{i.details!.tags!.slice(0, 3).map((t) => <span key={t} className={`tag tag-${t}`}>{TAG_LABEL[t]}</span>)}</div>}
          {clickable && <span className="more">جزئیات و مواد تشکیل‌دهنده <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6l-6 6 6 6" /></svg></span>}
        </div>
      </>
    );
    const cls = `item${i.available ? '' : ' off'}${showImages && i.image ? ' has-img' : ''}`;
    return (
      <div key={i.id} className={`cell${i.available ? ' addable' : ''}`}>
        {clickable ? <button className={cls} onClick={() => open(i.id)} aria-label={`جزئیات ${i.name}`}>{inner}</button> : <article className={cls}>{inner}</article>}
        {addBtn(i)}
      </div>);
  };
  const card = (i: Item) => (
    <div key={i.id} className={`cell-card${i.available ? ' addable' : ''}`}>
    <button className={`card${i.available ? '' : ' off'}`} onClick={() => (i.showDetails || i.variants.length > 1 || i.addons.length > 0) && open(i.id)} disabled={!(i.showDetails || i.variants.length > 1 || i.addons.length > 0)} aria-label={i.name}>
      {i.image && <Photo id={i.image} alt={i.name} eager={eagerIds.has(i.id)} />}
      <div className="card-body">
        <span className="name">{i.name}{!i.available && <span className="badge">ناموجود</span>}</span>
        {i.description && <span className="desc">{i.description}</span>}
        <span className="card-foot"><Price value={i.price} />{(i.showDetails || i.variants.length > 1 || i.addons.length > 0) && <span className="more-dot" aria-hidden="true">+</span>}</span>
      </div>
    </button>
    {addBtn(i)}
    </div>
  );

  const openItem = openId ? byId.get(openId) : null;
  return (
    <div className={`t-${template}`} style={vars as React.CSSProperties}>
      <header className="hero">
        {logo && !logoBad ? <img className="logo" src={`/api/public/media/${logo}`} alt={menu.restaurant} width={104} height={104} onError={() => setLogoBad(true)} /> : <div className="logo mono" aria-hidden="true">{menu.restaurant.trim().slice(0, 1)}</div>}
        <p className="eyebrow">منو</p>
        <h1 className="title">{menu.restaurant}</h1>
        <p className="branch">شعبهٔ {menu.branch}</p>
        {tagline && <p className="tagline">{tagline}</p>}
        <Ornament />
      </header>
      <nav className="nav" aria-label="دسته‌بندی منو">
        <div className="nav-row">
          <div className="chips" ref={chips}>
            {cats.map((c) => <button key={c.id} className="chip" aria-current={!query && active === c.id} onClick={() => { setQ(''); document.getElementById(`c-${c.id}`)?.scrollIntoView(); setActive(c.id); }}>{c.name}</button>)}
          </div>
          <button className="icon-btn" aria-label="جستجو" aria-expanded={searching} onClick={() => { setSearching(!searching); if (searching) setQ(''); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          </button>
        </div>
        {searching && <div className="search"><input autoFocus type="search" inputMode="search" placeholder="جستجو در منو…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="جستجو در منو" /></div>}
      </nav>
      <main>
        {shown.length === 0 && <p className="empty">{query ? 'موردی پیدا نشد' : 'منوی این شعبه هنوز آماده نشده است'}</p>}
        {shown.map((c: Cat) => {
          const gallery = template === 'ivory' && showImages;
          const withImg = c.items.filter((i) => i.image), rest = c.items.filter((i) => !i.image);
          return (
            <section key={c.id} id={`c-${c.id}`} className="section">
              <h2><span>{c.name}</span></h2>
              {gallery ? (<>{withImg.length > 0 && <div className="gallery">{withImg.map(card)}</div>}{rest.length > 0 && <div className="list">{rest.map(row)}</div>}</>) : <div className="list">{c.items.map(row)}</div>}
            </section>
          );
        })}
      </main>
      <footer><Ornament className="ornament sm" /><p>برای سفارش به گارسون مراجعه فرمایید</p><p>قیمت‌ها به تومان است</p></footer>
      {openItem && <ItemSheet key={openItem.id} item={openItem} defs={menu.attributeDefs ?? []} showImage={showImages} onClose={close} onAdd={addLine} />}
      {cart.count > 0 && !openItem && !basketOpen && (
        <button type="button" className="basket-bar" onClick={() => setBasketOpen(true)} aria-label={`سبد من، ${formatNumber(cart.count)} مورد`}>
          <span className="bb-count">{formatNumber(cart.count)}</span><span className="bb-label">سبد من</span><span className="bb-total">{formatNumber(cart.total)}<small>تومان</small></span>
        </button>)}
      {basketOpen && <CartSheet lines={cart.lines} byId={byId} total={cart.total} onQty={cart.setQty} onClear={() => { cart.clear(); setBasketOpen(false); }} onClose={() => setBasketOpen(false)} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
