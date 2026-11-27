'use client';
import { formatNumber } from '@narenj/contracts';
import { SheetFrame } from './SheetFrame';
import { lineKey, unitPrice, type CartLine, type Item } from '../lib-cart';

/** The customer's personal basket: a memo of what they would like to order. There is no payment and nothing is sent; the waiter takes the order. */
export function CartSheet({ lines, byId, total, onQty, onClear, onClose }: { lines: CartLine[]; byId: Map<string, Item>; total: number; onQty: (key: string, qty: number) => void; onClear: () => void; onClose: () => void }) {
  return (
    <SheetFrame label="سبد من" onClose={onClose}>
      {() => (
        <div className="sheet-body cart">
          <div className="sheet-head"><h3>سبد من</h3><span className="muted">{formatNumber(lines.reduce((s, l) => s + l.qty, 0))} مورد</span></div>
          <p className="cart-note">این فهرست فقط برای یادآوری خودتان است؛ پرداخت و ثبت سفارش از اینجا انجام نمی‌شود. وقتی گارسون آمد، همین صفحه را نشانش بدهید یا سفارش را بگویید.</p>
          {lines.length === 0 && <p className="empty">سبد خالی است. با دکمهٔ + کنار هر غذا آن را اضافه کنید.</p>}
          <ul className="cart-lines">
            {lines.map((l) => {
              const i = byId.get(l.itemId); if (!i) return null;
              const key = lineKey(l);
              const variant = l.variantId ? i.variants.find((v) => v.id === l.variantId)?.name : null;
              const adds = l.addonIds.map((id) => i.addons.find((a) => a.id === id)?.name).filter(Boolean);
              return (
                <li key={key}>
                  <div className="cl-main">
                    <span className="cl-name">{i.name}{variant ? ` — ${variant}` : ''}</span>
                    {adds.length > 0 && <span className="cl-sub">+ {adds.join('، ')}</span>}
                    <span className="cl-price">{formatNumber(unitPrice(i, l) * l.qty)}<small>تومان</small></span>
                  </div>
                  <div className="stepper sm" role="group" aria-label={`تعداد ${i.name}`}>
                    <button type="button" onClick={() => onQty(key, l.qty - 1)} aria-label={l.qty === 1 ? `حذف ${i.name}` : 'کمتر'}>{l.qty === 1 ? '🗑' : '−'}</button>
                    <output>{formatNumber(l.qty)}</output>
                    <button type="button" onClick={() => onQty(key, l.qty + 1)} aria-label="بیشتر">+</button>
                  </div>
                </li>
              );
            })}
          </ul>
          {lines.length > 0 && (
            <>
              <div className="cart-total"><span>جمع تقریبی</span><b>{formatNumber(total)}<small>تومان</small></b></div>
              <p className="cart-note small">قیمت‌ها همان قیمت منو هستند؛ مبلغ نهایی را صورتحساب گارسون تعیین می‌کند.</p>
              <button type="button" className="link-btn" onClick={onClear}>خالی کردن سبد</button>
            </>
          )}
        </div>
      )}
    </SheetFrame>
  );
}
