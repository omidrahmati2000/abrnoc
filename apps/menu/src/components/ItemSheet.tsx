'use client';
import { useEffect, useRef } from 'react';
import { ALLERGEN_LABEL, TAG_LABEL, formatNumber, type Allergen, type ItemTag, type PublicMenu } from '@narenj/contracts';

type Item = PublicMenu['categories'][number]['items'][number];

/** Detail page for one dish (opt-in per item): bottom sheet on phones, centred dialog on larger screens. */
export function ItemSheet({ item, defs, showImage, onClose }: { item: Item; defs: NonNullable<PublicMenu['attributeDefs']>; showImage: boolean; onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  const d = item.details ?? {};
  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey); closeBtn.current?.focus();
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  const meta = [
    d.calories != null && { k: 'انرژی', v: `${formatNumber(d.calories)} کیلوکالری` },
    d.prepMin != null && { k: 'زمان آماده‌سازی', v: `${formatNumber(d.prepMin)} دقیقه` },
    d.portion && { k: 'اندازه', v: d.portion },
  ].filter(Boolean) as { k: string; v: string }[];
  // the restaurant's own attributes (only the ones it chose to show), printed from their definitions
  const extra = defs.flatMap((def) => {
    const v = item.attributes?.[def.key];
    if (v === undefined) return [];
    const label = (x: string) => def.options.find((o) => o.value === x)?.label ?? x;
    const text = def.type === 'boolean' ? (v ? 'بله' : 'خیر') : def.type === 'number' ? `${formatNumber(v as number)}${def.unit ? ' ' + def.unit : ''}` : def.type === 'select' ? label(v as string) : def.type === 'multiselect' ? (v as string[]).map(label).join('، ') : String(v);
    return [{ k: def.label, v: text }];
  });

  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={item.name} onClick={(e) => e.stopPropagation()}>
        <span className="grab" aria-hidden="true" />
        <button ref={closeBtn} className="sheet-close" onClick={onClose} aria-label="بستن"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        {showImage && item.image && <div className="sheet-img"><img src={`/api/public/media/${item.image}`} alt={item.name} decoding="async" /></div>}
        <div className="sheet-body">
          <div className="sheet-head">
            <h3>{item.name}</h3>
            <span className="price">{formatNumber(item.price)}<small>تومان</small></span>
          </div>
          {!item.available && <p className="unavail">در حال حاضر ناموجود است</p>}
          {(d.tags?.length ?? 0) > 0 && <div className="tags">{d.tags!.map((t: ItemTag) => <span key={t} className={`tag tag-${t}`}>{TAG_LABEL[t]}</span>)}</div>}
          {(d.long || item.description) && <p className="long">{d.long || item.description}</p>}
          {item.variants.length > 1 && <section><h4>اندازه‌ها</h4><ul className="opts">{item.variants.map((v) => <li key={v.id}><span>{v.name}{v.isDefault && <em>پیش‌فرض</em>}</span><b>{formatNumber(v.price)}<small>تومان</small></b></li>)}</ul></section>}
          {item.addons.length > 0 && <section><h4>افزودنی‌ها (اختیاری)</h4><ul className="opts">{item.addons.map((a) => <li key={a.id}><span>{a.name}</span><b>+{formatNumber(a.price)}<small>تومان</small></b></li>)}</ul></section>}
          {[...meta, ...extra].length > 0 && <dl className="meta">{[...meta, ...extra].map((m) => <div key={m.k}><dt>{m.k}</dt><dd>{m.v}</dd></div>)}</dl>}
          {(d.ingredients?.length ?? 0) > 0 && <section><h4>مواد تشکیل‌دهنده</h4><ul className="ing">{d.ingredients!.map((i) => <li key={i}>{i}</li>)}</ul></section>}
          {(d.allergens?.length ?? 0) > 0 && <section className="allergens"><h4>آلرژن‌ها</h4><p>این غذا ممکن است شامل <b>{d.allergens!.map((a: Allergen) => ALLERGEN_LABEL[a]).join('، ')}</b> باشد. در صورت حساسیت به گارسون اطلاع دهید.</p></section>}
        </div>
      </div>
    </div>
  );
}
