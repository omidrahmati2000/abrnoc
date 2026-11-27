'use client';
import { useState } from 'react';
import { ALLERGEN_LABEL, TAG_LABEL, formatNumber, type Allergen, type ItemTag, type PublicMenu } from '@narenj/contracts';

import { SheetFrame } from './SheetFrame';
import { defaultVariant, unitPrice, type CartLine, type Item } from '../lib-cart';

/** Detail page for one dish (opt-in per item): bottom sheet on phones, centred dialog on larger screens. */
export function ItemSheet({ item, defs, showImage, onClose, onAdd }: { item: Item; defs: NonNullable<PublicMenu['attributeDefs']>; showImage: boolean; onClose: () => void; onAdd: (l: CartLine) => void }) {
  const d = item.details ?? {};
  const [variantId, setVariantId] = useState<string | null>(defaultVariant(item));
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const unit = unitPrice(item, { variantId, addonIds });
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
    <SheetFrame label={item.name} onClose={onClose}>
      {(close) => (
        <>
        {showImage && item.image && <div className="sheet-img"><img draggable={false} src={`/api/public/media/${item.image}`} alt={item.name} decoding="async" /></div>}
        <div className="sheet-body">
          <div className="sheet-head">
            <h3>{item.name}</h3>
            <span className="price">{formatNumber(item.price)}<small>تومان</small></span>
          </div>
          {!item.available && <p className="unavail">در حال حاضر ناموجود است</p>}
          {(d.tags?.length ?? 0) > 0 && <div className="tags">{d.tags!.map((t: ItemTag) => <span key={t} className={`tag tag-${t}`}>{TAG_LABEL[t]}</span>)}</div>}
          {(d.long || item.description) && <p className="long">{d.long || item.description}</p>}
          {item.variants.length > 1 && <section><h4>اندازه</h4><ul className="opts pick" role="radiogroup" aria-label="اندازه">{item.variants.map((v) => <li key={v.id}><button type="button" role="radio" aria-checked={variantId === v.id} className={variantId === v.id ? 'on' : ''} onClick={() => setVariantId(v.id)} disabled={!item.available}><span className="mark" aria-hidden="true" /><span className="lbl">{v.name}{v.isDefault && <em>پیش‌فرض</em>}</span><b>{formatNumber(v.price)}<small>تومان</small></b></button></li>)}</ul></section>}
          {item.addons.length > 0 && <section><h4>افزودنی‌ها (اختیاری)</h4><ul className="opts pick" aria-label="افزودنی‌ها">{item.addons.map((a) => <li key={a.id}><button type="button" role="checkbox" aria-checked={addonIds.includes(a.id)} className={`chk${addonIds.includes(a.id) ? ' on' : ''}`} onClick={() => setAddonIds(addonIds.includes(a.id) ? addonIds.filter((x) => x !== a.id) : [...addonIds, a.id])} disabled={!item.available}><span className="mark" aria-hidden="true" /><span className="lbl">{a.name}</span><b>+{formatNumber(a.price)}<small>تومان</small></b></button></li>)}</ul></section>}
          {[...meta, ...extra].length > 0 && <dl className="meta">{[...meta, ...extra].map((m) => <div key={m.k}><dt>{m.k}</dt><dd>{m.v}</dd></div>)}</dl>}
          {(d.ingredients?.length ?? 0) > 0 && <section><h4>مواد تشکیل‌دهنده</h4><ul className="ing">{d.ingredients!.map((i) => <li key={i}>{i}</li>)}</ul></section>}
          {(d.allergens?.length ?? 0) > 0 && <section className="allergens"><h4>آلرژن‌ها</h4><p>این غذا ممکن است شامل <b>{d.allergens!.map((a: Allergen) => ALLERGEN_LABEL[a]).join('، ')}</b> باشد. در صورت حساسیت به گارسون اطلاع دهید.</p></section>}
        </div>
          {item.available && (
            <div className="sheet-foot">
              <div className="stepper" role="group" aria-label="تعداد">
                <button type="button" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="کمتر" disabled={qty <= 1}>−</button>
                <output aria-live="polite">{formatNumber(qty)}</output>
                <button type="button" onClick={() => setQty(Math.min(99, qty + 1))} aria-label="بیشتر">+</button>
              </div>
              <button type="button" className="add-btn" onClick={() => { onAdd({ itemId: item.id, variantId, addonIds, qty }); close(); }}>افزودن به سبد · {formatNumber(unit * qty)} <small>تومان</small></button>
            </div>
          )}
        </>
      )}
    </SheetFrame>
  );
}
