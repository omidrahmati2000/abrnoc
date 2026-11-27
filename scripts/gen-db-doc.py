#!/usr/bin/env python3
"""Builds docs/DATABASE.html from the LIVE schema (tables, columns, keys, indexes, checks come from PostgreSQL itself, so the page cannot
drift from the migrations) plus the hand-written explanations below.

  docker compose exec -T db psql -U postgres -d narenj -At -f scripts/schema-json.sql > /tmp/schema.json
  python3 scripts/gen-db-doc.py /tmp/schema.json docs/DATABASE.html
"""
import json, html, sys

SRC, OUT = sys.argv[1], sys.argv[2]
D = json.load(open(SRC))
T = {t['s'] + '.' + t['n']: t for t in D['tables']}
esc = html.escape

# ------------------------------------------------------------------ content
SCHEMAS = [
  ('identity', 'هویت و مستأجر', 'چه کسی، در کدام مجموعه و شعبه، با چه نقشی. همهٔ مجموعه‌ها (tenant) از همین‌جا شروع می‌شوند و هر ردیف دیتای دیگر با tenant_id به اینجا وصل است.', '#d9660f'),
  ('catalog', 'منو و کاتالوگ', 'آنچه فروخته می‌شود: دسته، آیتم، قیمت پایه و قیمت شعبه، اندازه‌ها و افزودنی‌ها، عکس و ظاهر منوی مشتری.', '#7048e8'),
  ('inventory', 'انبار', 'مواد اولیه، دستور پخت، و دفتر حرکت موجودی. فقط این ماژول موجودی را تغییر می‌دهد.', '#0c8599'),
  ('ordering', 'سفارش', 'سفارش میز یا بیرون‌بر و اقلام آن، با عکس لحظهٔ ثبت از نام، قیمت و گزینه‌ها.', '#2b8a3e'),
  ('notify', 'اطلاع‌رسانی', 'قاعده‌های هشدار (چه چیزی، با چه آستانه‌ای)، گیرنده‌ها (نقش یا فرد)، صندوق اعلان هر نفر، وضعیت کمبودهای باز و صف ارسال به مقصدهای بیرونی.', '#e8590c'),
  ('platform', 'زیرساخت و مدیریت پلتفرم', 'ممیزی، صندوق رویداد (outbox) و هویت جداگانهٔ اپراتورهای پلتفرم که هیچ ربطی به کاربران رستوران ندارند.', '#495057'),
]

DESC = {
 'identity.tenants': 'یک ردیف برای هر مجموعه (کافه یا رستوران). نام، شناسهٔ لاتین (slug) و وضعیت فعال یا تعلیق‌شده. تعلیق، همه را از سیستم بیرون می‌اندازد بدون اینکه داده‌ای پاک شود.',
 'identity.tenant_settings': 'تنظیمات قابل تغییر هر مجموعه، مثل «اجازهٔ منفی شدن موجودی» و سقف تخفیف. یک ردیف برای هر مجموعه.',
 'identity.branches': 'شعبه‌های هر مجموعه. هر شعبه توکن QR منوی عمومی خودش را دارد و شمارندهٔ شمارهٔ سفارش را نگه می‌دارد تا شماره‌ها در هر شعبه پشت‌سرهم بمانند.',
 'identity.roles': 'نقش‌ها. هر مجموعه نقش‌های پایه (مدیر، صندوق‌دار، گارسون، آشپزخانه، انباردار) را دارد و می‌تواند نقش سفارشی بسازد. نقش «مدیر» قفل است.',
 'identity.permissions': 'فهرست مرجع دسترسی‌ها (مثل order.close یا stock.history). برای همهٔ مجموعه‌ها مشترک است و فقط با مایگریشن عوض می‌شود.',
 'identity.role_permissions': 'کدام نقش چه دسترسی‌هایی دارد. منوها و دکمه‌های برنامه از همین‌جا ساخته می‌شوند، نه از اسم نقش.',
 'identity.users': 'عضویت یک شخص در یک مجموعه (نه خود شخص). نام نمایشی در همین مجموعه، فعال‌بودن و دعوت‌شده‌بودن اینجاست؛ ورود (نام کاربری و گذرواژه) در accounts است. همهٔ کلیدهای خارجی سفارش، دفتر انبار، پرداخت و ممیزی به همین جدول اشاره می‌کنند. یک حساب در هر مجموعه حداکثر یک عضویت دارد.',
 'identity.accounts': 'ورود جهانی یک انسان: نام کاربری (یکتا در کل پلتفرم) و هش گذرواژه. بدون tenant_id و برای نقش برنامه قابل خواندن نیست؛ فقط از طریق توابع SECURITY DEFINER. must_change_password یعنی گذرواژه را کس دیگری گذاشته؛ چنین حسابی به مجموعهٔ دیگر دعوت نمی‌شود. همین جدول جای حساب مشتری باشگاه در آینده است.',
 'identity.user_roles': 'تخصیص نقش: (عضویت، نقش، شعبه یا «همهٔ شعبه‌ها»). یک نفر چند ردیف دارد (صندوق‌دار و انباردار؛ صندوق‌دار در یک شعبه و انباردار در دیگری). دسترسی در یک شعبه اجتماع نقش‌هایی است که همان‌جا یا همه‌جا داده شده.',
 'identity.sessions': 'نشست‌های ورود. توکن فقط به صورت هش نگه‌داری می‌شود؛ تغییر نقش یا گذرواژه همهٔ نشست‌های آن کاربر را می‌بندد.',
 'catalog.categories': 'دسته‌های منو (پیش‌غذا، غذای اصلی، ...) با ترتیب نمایش.',
 'catalog.menu_items': 'آیتم‌های منو: نام، توضیح، قیمت پایه، فعال بودن، عکس و جزئیات صفحهٔ مشتری (مواد، آلرژن، کالری) به شکل JSON.',
 'catalog.branch_items': 'تفاوت هر شعبه با قیمت پایه: قیمت ویژهٔ شعبه و موجود یا ناموجود بودن آیتم در همان شعبه. ردیف نداشتن یعنی «همان قیمت پایه و موجود».',
 'catalog.item_variants': 'اندازه‌های هر آیتم (کوچک، متوسط، بزرگ). قیمت به صورت تفاوت نسبت به قیمت شعبه ذخیره می‌شود تا تغییر قیمت پایه همهٔ اندازه‌ها را هماهنگ جابه‌جا کند. ضریب کلی مصرف انبار هم اینجاست (پیش‌فرض ۱).',
 'catalog.item_addons': 'افزودنی‌های هر آیتم (شات اضافه، سس مخصوص) با قیمت و حداکثر تعداد.',
 'catalog.media': 'فراداده‌ی عکس‌های آیتم و لوگو: نوع، حجم، مالک و کلید فایل (storage_key). خود عکس داخل پایگاه داده نیست؛ فایلی است روی یک volume، پشت یک رابط کوچک (MediaStore) که بعداً با MinIO/S3 عوض می‌شود. ستون قدیمی bytes فقط برای مهاجرت امن باقی مانده و خالی است.',
 'ordering.payments': 'روش پرداخت هر صورتحساب بسته‌شده: نقد، کارت یا سایر؛ تقسیم یعنی چند ردیف که جمعشان دقیقاً برابر مبلغ سفارش است. انعام جدا از فروش نگه داشته می‌شود. فقط‌افزودنی است. ردیف‌های method=legacy برای صورتحساب‌هایی‌اند که پیش از این قابلیت بسته شده‌اند و روششان معلوم نیست.',
 'ordering.cash_counts': 'شمارش پایان روز: نقد شمرده‌شده در کشو و جمع رسید کارت‌خوان، با روز، شمارنده، دامنه (کشوی خودش یا کل شعبه) و توضیح. فقط‌افزودنی؛ ثبت دوباره اصلاح است و آخری در گزارش «بستن صندوق» کنار مقدار مورد انتظار می‌آید.',
 'catalog.attribute_defs': 'تعریف ویژگی‌های اختصاصی آیتم‌ها در هر مجموعه (برچسب، کالری، تندی…): کلید، عنوان، نوع، واحد، گزینه‌ها، نمایش به مشتری. هیچ‌وقت پاک نمی‌شود، فقط غیرفعال؛ مقدار هر آیتم در menu_items.attributes (jsonb) نگه‌داری و با همین تعریف‌ها اعتبارسنجی می‌شود.',
 'notify.alert_rules': 'قاعدهٔ اعلان هر مجموعه (و در صورت نیاز یک شعبه): نوع (کمبود، اختلاف شمارش…)، فعال‌بودن، آستانه‌ها، فاصلهٔ یادآوری و مقصدها.',
 'notify.alert_rule_recipients': 'چه کسی خبردار شود: یک نقش (همهٔ دارندگانش در شعبهٔ رویداد) یا یک فرد مشخص.',
 'notify.notifications': 'صندوق اعلان هر نفر: عنوان، شدت، متن، ارجاع (ماده، سفارش…)، زمان و خوانده‌شدن. هر ردیف تازه روی سوکت همان نفر هم فرستاده می‌شود.',
 'notify.alert_state': 'یک کمبود باز: برای هر (شعبه، قاعده، ماده) یک ردیف تا وقتی موجودی برگردد؛ برای اینکه یک کمبود صد بار اعلان نشود و هر N ساعت یادآوری شود.',
 'notify.channels': 'مقصد بیرونی اعلان (وب‌هوک https، مثلاً ربات پیام‌رسان). آدرس اغلب توکن دارد و در رابط ماسک می‌شود.',
 'notify.deliveries': 'صف ارسال به مقصدهای بیرونی با تعداد تلاش و خطا؛ تا ۵ بار با فاصلهٔ فزاینده. فرستنده با SKIP LOCKED از چند نمونهٔ API بی‌خطر کار می‌کند.',
 'catalog.price_history': 'تاریخچهٔ همهٔ قیمت‌ها (پایه، شعبه، اندازه، افزودنی): قیمت قبلی و جدید، چه کسی و کِی. فقط‌افزودنی است؛ نقش برنامه نمی‌تواند ردیفی را عوض یا پاک کند، و یک تریگر هر تغییر قیمت را خودکار در آن می‌نویسد.',
 'catalog.menu_branding': 'ظاهر منوی مشتری هر مجموعه: قالب، رنگ، لوگو، شعار.',
 'inventory.ingredients': 'مواد اولیه‌ای که هر مجموعه خودش تعریف می‌کند (واحد گرم، میلی‌لیتر یا عدد، و حد سفارش). فقط مواد تعریف‌شده زیر نظر می‌روند؛ ماده بایگانی‌شده از لیست‌ها می‌رود ولی تاریخچه‌اش می‌ماند.',
 'inventory.recipe_lines': 'دستور پخت پایه: برای هر آیتم، هر ماده چقدر مصرف می‌شود. آیتمی که دستور پخت ندارد، موجودی را تغییر نمی‌دهد.',
 'inventory.variant_recipe_lines': 'تفاوت مصرف هر اندازه با دستور پایه، برای هر ماده جدا و با علامت (مثلاً شیر +۱۲۰). چون اندازه بزرگ‌تر معمولاً همهٔ مواد را با یک نسبت زیاد نمی‌کند.',
 'inventory.addon_recipe_lines': 'مصرف انبار هر افزودنی (مثلاً ۱۸ گرم قهوه برای شات اضافه).',
 'inventory.stock_movements': 'دفتر حرکت موجودی؛ فقط اضافه می‌شود و هیچ‌وقت ویرایش یا حذف نمی‌شود. ورود، مصرف سفارش، ضایعات، اصلاح شمارش و برگشت لغو همه یک ردیف‌اند. ستون ref عکس لحظه‌ای از «چه سفارشی، چه آیتمی، چه اندازه‌ای» است تا گزارش هر ماده بدون اتصال به ماژول سفارش ساخته شود.',
 'inventory.stock_balances': 'جمع جاری دفتر برای هر شعبه و ماده. فقط یک تریگر آن را می‌نویسد (برنامه حق نوشتن ندارد) پس هرگز با دفتر اختلاف پیدا نمی‌کند و بررسی موجودی هنگام ارسال سفارش به سن مجموعه وابسته نیست.',
 'ordering.orders': 'سرفصل سفارش: شعبه، شمارهٔ شعبه، میز، نوع سرویس، وضعیت، تخفیف، سازنده و بسته‌کننده، و نام و موبایل اختیاری مهمان. یک میز در هر لحظه فقط یک سفارش باز دارد (ایندکس یکتای جزئی).',
 'ordering.order_items': 'اقلام سفارش. نام، قیمت نهایی، اندازه و افزودنی‌ها همان لحظه کپی می‌شوند، پس تغییر بعدی منو صورتحساب قدیمی را عوض نمی‌کند. ستون version جلوی تغییر هم‌زمان دو نفر روی یک قلم را می‌گیرد.',
 'platform.audit_log': 'ممیزی رویدادهای حساس هر مجموعه (تغییر قیمت، تخفیف، لغو، تغییر دستور پخت و دسترسی). فقط اضافه می‌شود.',
 'platform.outbox_events': 'صندوق رویداد: هر رویداد دامنه (مثل «قلم به آشپزخانه رفت») در همان تراکنشی که تغییر را ثبت می‌کند اینجا نوشته می‌شود. آمادهٔ اتصال به صف پیام وقتی ماژولی سرویس جدا شود.',
 'platform.admins': 'اپراتورهای پلتفرم (راه‌انداز و پشتیبان). فضای هویتی کاملاً جدا از کارکنان رستوران، بدون tenant_id و بدون دسترسی برنامهٔ رستوران.',
 'platform.admin_roles': 'نقش‌های اپراتور (مدیر پلتفرم، پشتیبان).',
 'platform.admin_permissions': 'دسترسی‌های اپراتور (مشاهدهٔ مجموعه، ساخت، تعلیق، مدیریت ادمین‌ها).',
 'platform.admin_role_permissions': 'نگاشت نقش اپراتور به دسترسی.',
 'platform.admin_sessions': 'نشست‌های ورود اپراتورها (هش توکن).',
 'platform.admin_audit': 'ممیزی کارهای اپراتورها روی مجموعه‌ها. فقط فراداده، بدون محتوای سفارش یا داده‌ٔ مشتری.',
}

# ------------------------------------------------------------------ helpers
COL_W, ROW_H, HEAD_H, PAD = 300, 17, 30, 40
fk_of = {}
for f in D['fks']:
    for c in f['cols']:
        if c == 'tenant_id' and f['rt'] == 'tenants':
            continue
        fk_of.setdefault(f['s'] + '.' + f['t'], {})[c] = f['rs'] + '.' + f['rt']

def layout(schema):
    names = [k for k in T if k.startswith(schema + '.')]
    per_row = 3 if len(names) > 4 else 2 if len(names) > 1 else 1
    pos, y, row = {}, PAD, []
    heights = {}
    for n in names:
        heights[n] = HEAD_H + ROW_H * len(T[n]['cols']) + 10
    i = 0
    while i < len(names):
        chunk = names[i:i + per_row]
        h = max(heights[n] for n in chunk)
        for j, n in enumerate(chunk):
            pos[n] = (PAD + j * (COL_W + 70), y, heights[n])
        y += h + 50
        i += per_row
    width = PAD * 2 + per_row * COL_W + (per_row - 1) * 70
    return names, pos, width, y

def erd(schema, color):
    names, pos, W, H = layout(schema)
    out = [f'<svg viewBox="0 0 {W} {H}" role="img" aria-label="نمودار ارتباط جدول‌های {schema}" xmlns="http://www.w3.org/2000/svg">',
           '<defs><marker id="m" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--line)"/></marker></defs>']
    # edges first (behind boxes)
    for f in D['fks']:
        a, b = f['s'] + '.' + f['t'], f['rs'] + '.' + f['rt']
        if a in pos and b in pos and a != b:
            ax, ay, ah = pos[a]; bx, by, bh = pos[b]
            x1 = ax + (COL_W if bx > ax else 0); x2 = bx + (0 if bx > ax else COL_W)
            if bx == ax: x1, x2 = ax + COL_W, bx + COL_W
            y1, y2 = ay + HEAD_H / 2, by + HEAD_H / 2
            mid = (x1 + x2) / 2 + (28 if bx == ax else 0)
            out.append(f'<path d="M{x1} {y1} C{mid} {y1} {mid} {y2} {x2} {y2}" fill="none" stroke="var(--line)" stroke-width="1.4" marker-end="url(#m)"/>')
    for n in names:
        x, y, h = pos[n]; t = T[n]; pk = set(t['pk'] or []); fks = fk_of.get(n, {})
        out.append(f'<g><rect x="{x}" y="{y}" width="{COL_W}" height="{h}" rx="8" fill="var(--card)" stroke="var(--line)"/>')
        out.append(f'<path d="M{x} {y+8} a8 8 0 0 1 8 -8 h{COL_W-16} a8 8 0 0 1 8 8 v{HEAD_H-8} h{-COL_W} z" fill="{color}"/>')
        out.append(f'<text x="{x+COL_W-12}" y="{y+20}" text-anchor="end" fill="#fff" font-weight="700" font-size="13" direction="ltr">{t["n"]}</text>')
        for i, c in enumerate(t['cols']):
            cy = y + HEAD_H + 14 + i * ROW_H
            tag = 'PK' if c['name'] in pk else 'FK' if c['name'] in fks or c['name'] == 'tenant_id' else ''
            weight = '700' if tag == 'PK' else '400'
            out.append(f'<text x="{x+12}" y="{cy}" font-size="11" fill="var(--muted)" direction="ltr">{esc(short_type(c["type"]))}{" ?" if c["null"] else ""}</text>')
            out.append(f'<text x="{x+COL_W-12}" y="{cy}" text-anchor="end" font-size="12" font-weight="{weight}" fill="var(--text)" direction="ltr">{tag + " " if tag else ""}{esc(c["name"])}</text>')
        out.append('</g>')
    out.append('</svg>')
    return ''.join(out)

def short_type(t):
    return {'timestamp with time zone': 'timestamptz', 'character varying': 'varchar', 'integer': 'int', 'boolean': 'bool', 'numeric': 'numeric'}.get(t, t)

def overview():
    ctx = {'identity': (30, 40), 'catalog': (30, 250), 'ordering': (400, 40), 'inventory': (400, 250), 'notify': (770, 40), 'platform': (770, 250)}
    notes = {'notify': 'فقط واقعیت‌هایی که ماژول‌ها می‌گویند را می‌خواند', 'platform': 'ممیزی و outbox برای همهٔ ماژول‌ها', 'identity': 'مرجع tenant برای همه', 'ordering': 'هیچ جدول انبار یا منو را نمی‌خواند', 'inventory': 'تنها نویسندهٔ موجودی', 'catalog': 'تنها صاحب قیمت و منو'}
    cols = {s: c for s, _, _, c in SCHEMAS}; label = {s: l for s, l, _, _ in SCHEMAS}
    w, h = 260, 120
    o = ['<svg viewBox="0 0 1060 450" style="direction:ltr" role="img" aria-label="نمای کلی ماژول‌ها و وابستگی‌ها" xmlns="http://www.w3.org/2000/svg">',
         '<defs><marker id="s" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--muted)"/></marker><marker id="h" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="var(--line)"/></marker></defs>']
    def center(s, side):
        x, y = ctx[s]
        return {'r': (x + w, y + h / 2), 'l': (x, y + h / 2), 'b': (x + w / 2, y + h), 't': (x + w / 2, y)}[side]
    def edge(a, sa, b, sb, text, dashed=True, dy=0):
        (x1, y1), (x2, y2) = center(a, sa), center(b, sb)
        style = 'stroke="var(--muted)" stroke-dasharray="6 5" marker-end="url(#s)"' if dashed else 'stroke="var(--line)" marker-end="url(#h)"'
        o.append(f'<path d="M{x1} {y1} L{x2} {y2}" fill="none" stroke-width="1.6" {style}/>')
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2 + dy
        tw = len(text) * 5.6 + 16
        o.append(f'<rect x="{cx-tw/2}" y="{cy-11}" width="{tw}" height="20" rx="10" fill="var(--card)" stroke="var(--line)"/><text x="{cx}" y="{cy+3}" text-anchor="middle" font-size="11" fill="var(--text)">{esc(text)}</text>')
    edge('ordering', 'l', 'identity', 'r', 'FK: شعبه، کاربر', False)
    edge('ordering', 'b', 'catalog', 'r', 'menu_item_id (ارجاع نرم)', True, -10)
    edge('ordering', 'b', 'inventory', 't', 'مصرف انبار هنگام ارسال (پورت)', True)
    edge('inventory', 'l', 'catalog', 'r', 'آیتم، اندازه، افزودنی (نرم)', True, 0)
    edge('catalog', 't', 'identity', 'b', 'FK: tenant و شعبه', False)
    for s, (x, y) in ctx.items():
        n = len([k for k in T if k.startswith(s + '.')])
        o.append(f'<g><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="var(--card)" stroke="{cols[s]}" stroke-width="2"/>'
                 f'<rect x="{x}" y="{y}" width="{w}" height="34" rx="12" fill="{cols[s]}"/><rect x="{x}" y="{y+20}" width="{w}" height="14" fill="{cols[s]}"/>'
                 f'<text x="{x+w-14}" y="{y+23}" text-anchor="end" fill="#fff" font-weight="700" font-size="14">{esc(label[s])}</text>'
                 f'<text x="{x+w-14}" y="{y+62}" text-anchor="end" font-size="12" fill="var(--text)" direction="ltr">schema {s}</text>'
                 f'<text x="{x+w-14}" y="{y+84}" text-anchor="end" font-size="12" fill="var(--muted)">{n} جدول</text>'
                 f'<text x="{x+w-14}" y="{y+106}" text-anchor="end" font-size="12" fill="var(--text)">{esc(notes[s])}</text></g>')
    o.append('<g font-size="12" fill="var(--muted)"><line x1="30" y1="420" x2="70" y2="420" stroke="var(--line)" stroke-width="1.6"/><text x="78" y="424">کلید خارجی واقعی (دیتابیس تضمین می‌کند)</text>'
             '<line x1="430" y1="420" x2="470" y2="420" stroke="var(--muted)" stroke-width="1.6" stroke-dasharray="6 5"/><text x="478" y="424">ارجاع نرم (سرویس و پورت تضمین می‌کند)</text></g>')
    o.append('</svg>')
    return ''.join(o)

def table_card(key):
    t = T[key]; pk = set(t['pk'] or []); fks = fk_of.get(key, {})
    rows = []
    for c in t['cols']:
        badges = ''
        if c['name'] in pk: badges += '<span class="b pk">PK</span>'
        if c['name'] in fks: badges += f'<span class="b fk" title="{esc(fks[c["name"]])}">FK → {esc(fks[c["name"]].split(".")[1])}</span>'
        elif c['name'] == 'tenant_id' and key.split('.')[0] != 'platform': badges += '<span class="b fk">FK → tenants</span>'
        d = c['default'] or ''
        d = d if len(d) < 38 else d[:36] + '…'
        rows.append(f'<tr><td dir="ltr"><code>{esc(c["name"])}</code></td><td dir="ltr">{esc(short_type(c["type"]))}</td><td>{"بله" if c["null"] else "—"}</td><td dir="ltr"><code>{esc(d)}</code></td><td>{badges}</td></tr>')
    idx = ''.join(f'<li dir="ltr"><code>{esc(i.replace("CREATE ", "").replace("INDEX ", "").replace(key.split(".")[0] + ".", ""))}</code></li>' for i in (t['idx'] or []))
    chk = ''.join(f'<li dir="ltr"><code>{esc(c)}</code></li>' for c in (t['checks'] or []))
    sec = 'RLS فعال: هر پرس‌وجو فقط ردیف‌های tenant جاری را می‌بیند' if t['rls'] else ('بدون tenant_id؛ برنامهٔ رستوران اصلاً به این جدول دسترسی ندارد' if key.startswith('platform.admin') else 'جدول مرجع مشترک (فقط‌خواندنی برای برنامه)')
    return (f'<article class="tbl" id="t-{key.replace(".", "-")}"><h4><code dir="ltr">{key}</code></h4><p>{esc(DESC.get(key, ""))}</p>'
            f'<p class="sec">{sec}</p><div class="scroll"><table><thead><tr><th>ستون</th><th>نوع</th><th>تهی</th><th>پیش‌فرض</th><th>کلید</th></tr></thead><tbody>{"".join(rows)}</tbody></table></div>'
            + (f'<details><summary>ایندکس‌ها ({len(t["idx"] or [])})</summary><ul>{idx}</ul></details>' if idx else '')
            + (f'<details><summary>قیدها (CHECK) ({len(t["checks"] or [])})</summary><ul>{chk}</ul></details>' if chk else '') + '</article>')

# ------------------------------------------------------------------ page
nt = len(T); nf = len(D['fks']); nrls = sum(1 for t in T.values() if t['rls'])
nidx = sum(len(t['idx'] or []) for t in T.values()); nck = sum(len(t['checks'] or []) for t in T.values())
sections = []
for s, label, blurb, color in SCHEMAS:
    names = [k for k in T if k.startswith(s + '.')]
    sections.append(f'<section id="s-{s}"><h3><span class="dot" style="background:{color}"></span>{esc(label)} <code dir="ltr">{s}</code></h3><p>{esc(blurb)}</p>'
                    f'<figure class="erd">{erd(s, color)}</figure>' + ''.join(table_card(k) for k in names) + '</section>')

DEFENSES = [
 ('یک پایگاه داده، چند schema (هر بخش کسب‌وکار یک schema)', 'برای این مرحله یک PostgreSQL ساده‌تر، ارزان‌تر و قابل اعتمادتر از چند سرویس است: تراکنش واحد، پشتیبان‌گیری واحد، بدون هماهنگی بین سرویس‌ها. ولی مرزها از همین حالا رعایت شده است: ماژول‌ها به جدول‌های هم دست نمی‌زنند و فقط از طریق «پورت» حرف می‌زنند. وقتی لازم شد، انبار یا سفارش را می‌شود با انتقال schema و جایگزینی پورت با فراخوانی شبکه جدا کرد، بدون بازنویسی مدل داده. این رایگان نیست: امروز ثبت وضعیت قلم و کم شدن موجودی در یک تراکنش‌اند (DECISIONS R-6)، و بعد از جدا شدن باید برای ناکامی نیمه‌راه جبران یا تکرار با شناسهٔ یکتا نوشت.'),
 ('جداسازی مجموعه‌ها در خود دیتابیس (tenant_id + RLS + کلید ترکیبی)', 'هر جدولِ وابسته به یک مجموعه ستون tenant_id دارد و Row Level Security روی همهٔ آن‌ها روشن است (تعدادشان بالای همین صفحه آمده). جدول‌های مرجع مشترک و هویت اپراتور پلتفرم tenant_id ندارند و بیرون از این قاعده‌اند. برنامه با نقش app_user وصل می‌شود که مالک جدول نیست و RLS را نمی‌تواند دور بزند. کلیدهای خارجی بین جدول‌های یک schema ترکیبی‌اند، یعنی (tenant_id, id)، پس ردیف یک مجموعه را نمی‌شود به ردیف مجموعهٔ دیگر وصل کرد. ارجاع‌های بین schemaها نرم‌اند و این تضمین را ندارند (بند «ارجاع نرم»). این دفاع در برابر «فیلتر فراموش‌شده» و خطای کد است؛ در برابر تزریق SQL مستقل از آن جلوگیری نمی‌کند (DECISIONS R-7).'),
 ('دفتر موجودی فقط‌افزودنی + جمع جاری با تریگر', 'موجودی هیچ‌وقت ویرایش نمی‌شود؛ هر تغییر یک ردیف جدید است (ورود، مصرف، ضایعات، شمارش، برگشت). نتیجه: هر عدد قابل ردیابی است و «چرا موجودی این است؟» همیشه جواب دارد. جمع جاری (stock_balances) را فقط تریگر می‌نویسد، پس با دفتر اختلاف نمی‌گیرد و هزینهٔ بررسی موجودی به سن مجموعه بستگی ندارد (این را آزمون بار پیدا کرد؛ CAPACITY.md).'),
 ('عکس لحظه (snapshot) به‌جای ارجاع زنده', 'قلم سفارش نام، قیمت نهایی، اندازه و افزودنی را در همان لحظه کپی می‌کند، و ردیف مصرف در دفتر انبار نام آیتم و شمارهٔ سفارش را. بنابراین تغییر بعدی منو یا قیمت، صورتحساب‌ها و گزارش‌های قدیمی را عوض نمی‌کند. دقت کنید که فقط قیمت و نام snapshot می‌شوند: مقدار مصرف را سرور هنگام ارسال از دستور پخت فعلی می‌خواند، پس دستور پخت جدید فقط روی ارسال‌های بعدی اثر دارد و ردیف‌های ثبت‌شدهٔ قبلی عوض نمی‌شوند. بهای snapshot چند بایت تکرار است.'),
 ('تضمین‌های «دقیقاً یک‌بار» داخل دیتابیس', 'ایندکس‌های یکتای جزئی کار انضباط برنامه‌نویس را به دیتابیس می‌سپارند: یک میز فقط یک سفارش باز، یک قلم فقط یک بار مصرف و یک بار برگشت، و client_key برای اینکه ارسال دوبارهٔ همان درخواست (قطعی اینترنت) دو بار ثبت نشود. برای همین عملیات‌ها (که آزمون همزمانی دارند) درخواست بازنده خطا می‌گیرد و داده‌ای دوبار نوشته نمی‌شود.'),
 ('ارجاع نرم بین ماژول‌ها، عمداً', 'order_items.menu_item_id یا recipe_lines.menu_item_id کلید خارجی ندارند چون به schema دیگری اشاره می‌کنند. این تعادل آگاهانه است: برای اینکه سرویس‌ها بعداً قابل جدا شدن باشند. هزینه‌اش این است که یکپارچگی را سرویس باید نگه دارد (مثلاً بررسی وجود اندازه قبل از ذخیرهٔ مصرفش). ردیف‌های یتیم بی‌ضررند چون هیچ پرس‌وجویی به آن‌ها نمی‌رسد.'),
 ('شناسهٔ UUID و بدون شمارندهٔ سراسری', 'شناسه‌ها قابل حدس نیستند (حمله به شمارهٔ بعدی ممکن نیست) و بدون هماهنگی ساخته می‌شوند، یعنی ادغام و انتقال داده یا پارتیشن‌بندی بر اساس مجموعه بعداً بدون برخورد شناسه ممکن است. فقط شمارهٔ سفارش برای انسان (در هر شعبه پشت‌سرهم) از یک شمارندهٔ شعبه می‌آید.'),
 ('هویت اپراتور پلتفرم جدا از کاربران رستوران', 'جدول‌های admin* در schema platform هستند، tenant_id ندارند و نقش برنامهٔ رستوران به آن‌ها دسترسی ندارد. یک نشت در برنامهٔ رستوران نمی‌تواند به حساب اپراتور برسد. اپراتور فقط فراداده را می‌بیند (نام، تعداد شعبه و کاربر)، نه سفارش یا مشتری.'),
 ('مایگریشن فقط رو‌به‌جلو، با دو نقش دیتابیس', 'تغییر ساختار با یک نقش مالک انجام می‌شود و برنامه با نقش محدود کار می‌کند؛ مایگریشن‌ها شماره‌دارند و فقط یک بار اجرا می‌شوند. ستون‌هایی که اخیراً اضافه شده‌اند (مثل ref و active) مقدار پیش‌فرض دارند، ولی سازگاری با نسخهٔ قدیمی برنامه را برای همهٔ مایگریشن‌ها تضمین نمی‌کنیم و استقرار بدون توقف آزموده نشده است.'),
]
GROWTH = [
 ('امروز', 'یک سرور PostgreSQL و چند نمونهٔ برنامه. آزمون بار با k6 نشان داد حدود ۴۰ رستوران به‌ازای هر vCPU با تأخیر سالم (CAPACITY.md). گلوگاه‌هایی که پیدا شد (احراز نشست، جمع دفتر انبار) همین‌جا رفع شدند.'),
 ('اول: خواندن‌ها', 'ریپلیکای فقط‌خواندنی برای گزارش‌ها و گزارش هر ماده، و کش منوی عمومی. هیچ تغییر ساختاری لازم نیست چون گزارش‌ها از دفتر و snapshot ساخته می‌شوند.'),
 ('دوم: جدول‌های بزرگ', 'stock_movements و order_items بیشترین رشد را دارند. پارتیشن ماهانهٔ declarative (بر اساس created_at) و آرشیو پارتیشن‌های قدیمی؛ چون هیچ‌وقت ویرایش نمی‌شوند و پرس‌وجوهای گزارش بازه‌دارند، پارتیشن‌بندی طبیعی است. ایندکس stock_ingredient_time از همین حالا برای همین الگو ساخته شده است.'),
 ('سوم: عکس‌ها', 'بایت‌ها همین حالا بیرون از پایگاه داده‌اند (فایل روی volume، کلید در catalog.media). برای چند سرور یا حجم زیاد، پیاده‌سازی دوم MediaStore با MinIO/S3 می‌آید و فایل‌ها با یک اسکریپت کپی می‌شوند؛ جدول و کد دیگر عوض نمی‌شود (برنامهٔ قدم‌به‌قدم: ARCHITECTURE.md، بخش ذخیرهٔ عکس‌ها).'),
 ('چهارم: جدا کردن ماژول', 'انبار اولین نامزد است (بار نوشتن متفاوت). schema آن منتقل می‌شود؛ پورت‌ها به فراخوانی شبکه یا مصرف رویدادهای outbox تبدیل می‌شوند. چون ارتباطش با کاتالوگ و سفارش ارجاع نرم است، هیچ کلید خارجی‌ای برای شکستن نیست.'),
 ('پنجم: خیلی بزرگ', 'چون همهٔ ردیف‌ها tenant_id دارند و شناسه‌ها UUID‌اند، شاردکردن بر اساس مجموعه (هر گروه از مجموعه‌ها روی یک خوشه) بدون تغییر مدل داده ممکن است. این مرحله هنوز طراحی یا آزمایش نشده؛ فقط راه بسته نشده است.'),
]
LIMITS = [
 'پارتیشن‌بندی و ریپلیکا هنوز ساخته نشده‌اند. عکس‌ها فایل روی یک volume هستند و درایور MinIO/S3 هنوز نوشته نشده؛ فقط برایشان راه باز است (بخش بالا).',
 'یکپارچگی ارجاع‌های نرم بین ماژول‌ها را سرویس نگه می‌دارد، نه دیتابیس. یک اسکریپت بررسی یتیم‌ها هنوز نداریم.',
 'ستون قدیمی catalog.media.bytes هنوز هست (خالی) و باید در یک مایگریشن بعدی حذف شود؛ تا آن موقع جدول یک ستون مرده دارد.',
 'ستون‌های JSON (details آیتم، addons قلم سفارش، ref دفتر) انعطاف‌پذیرند ولی دیتابیس ساختارشان را کنترل نمی‌کند؛ اعتبارسنجی در برنامه است.',
 'پشتیبان شبانه (دیتابیس و عکس‌ها) و بازیابی ساخته و دو بار تمرین شده‌اند، ولی نسخه‌ها روی همان سرور می‌مانند و هشدار شکست خودکار نداریم (HANDOVER).',
 'ردیف‌های قدیمی دفتر انبار که پیش از ستون ref ثبت شده‌اند در گزارش هر ماده با عنوان «نامشخص» دیده می‌شوند.',
]

CSS = '''
:root{--bg:#f7f6f3;--card:#fff;--text:#1d1b19;--muted:#6b6660;--line:#cfc9c0;--accent:#d9660f;--code:#f0ece6}
@media (prefers-color-scheme:dark){:root{--bg:#161412;--card:#1f1c19;--text:#ece8e3;--muted:#a39d95;--line:#4a443d;--accent:#f0883e;--code:#2a2622}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.85 Vazirmatn,Tahoma,system-ui,sans-serif}
header.top{padding:48px 20px 28px;max-width:1100px;margin:0 auto}
h1{font-size:30px;margin:0 0 8px;line-height:1.4}h2{font-size:22px;margin:56px 0 12px;line-height:1.5}h3{font-size:19px;margin:44px 0 8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}h4{margin:0 0 6px;font-size:15px}
main{max-width:1100px;margin:0 auto;padding:0 20px 80px}
p{margin:.4em 0}.lead{color:var(--muted);max-width:70ch}
code{background:var(--code);padding:1px 6px;border-radius:5px;font-size:.88em}
nav.toc{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 0}nav.toc a{padding:6px 12px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--text);font-size:14px;background:var(--card)}
nav.toc a:hover,nav.toc a:focus-visible{border-color:var(--accent);outline:none}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:22px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 16px}.stat b{display:block;font-size:26px}.stat span{color:var(--muted);font-size:13px}
figure.erd{margin:16px 0;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;overflow:auto}figure.erd svg{width:100%;min-width:640px;height:auto;display:block}
.dot{width:12px;height:12px;border-radius:50%;display:inline-block}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin:12px 0}
.card h4{font-size:16px}
article.tbl{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin:14px 0}
article.tbl .sec{color:var(--muted);font-size:13px}
.scroll{overflow:auto;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:start;padding:6px 10px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--muted);font-weight:600}
.b{display:inline-block;padding:0 7px;border-radius:999px;font-size:11px;margin-inline-end:4px}.pk{background:#fff3bf;color:#5f3f00}.fk{background:#d0ebff;color:#0b4a73}
@media (prefers-color-scheme:dark){.pk{background:#4a3a00;color:#ffe066}.fk{background:#0e3a57;color:#a5d8ff}}
details{margin-top:8px;font-size:13.5px}summary{cursor:pointer;color:var(--muted)}details ul{margin:6px 0;padding-inline-start:20px}details li{margin:3px 0;overflow-wrap:anywhere}
ol.steps{padding-inline-start:22px}ol.steps li{margin:6px 0}
footer{color:var(--muted);font-size:13px;margin-top:60px}
@media print{nav.toc{display:none}body{background:#fff}}
'''

flow = '''<ol class="steps">
<li>گارسون یک قلم را ثبت می‌کند: ردیفی در <code dir="ltr">ordering.order_items</code> با نام، قیمت، اندازه و افزودنی‌های همان لحظه.</li>
<li>با «ارسال به آشپزخانه»، سفارش‌دهی از طریق <b>پورت انبار</b> مصرف را می‌خواهد، نه با خواندن جدول‌های انبار.</li>
<li>انبار در همان تراکنش، برای هر ماده یک ردیف در <code dir="ltr">stock_movements</code> می‌نویسد: دستور پایه × ضریب + تفاوت اندازه + افزودنی‌ها، با snapshot (سفارش، آیتم، اندازه، سهم هر بخش) در ستون ref.</li>
<li>تریگر جمع جاری <code dir="ltr">stock_balances</code> را به‌روز می‌کند و اگر موجودی منفی شد و مجموعه اجازه نداده، کل تراکنش (حتی تغییر وضعیت قلم) برگردانده می‌شود.</li>
<li>لغو قلم، همان ردیف‌ها را با علامت مخالف و همان ref ثبت می‌کند (<code>reversal</code>) پس در همهٔ گزارش‌ها خالص صفر می‌شود.</li>
<li>گزارش هر ماده فقط از دفتر ساخته می‌شود: مصرف به تفکیک روش (پایه، اندازه، افزودنی)، آیتم، و فهرست سفارش‌های اثرگذار.</li>
</ol>'''

page = f'''<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>طراحی پایگاه داده</title><meta name="color-scheme" content="light dark"><style>{CSS}</style></head><body>
<header class="top"><h1>طراحی پایگاه داده</h1>
<p class="lead">نمودار ارتباط جدول‌ها، توضیح هر جدول و دلیل انتخاب‌ها. نمودارها، ستون‌ها، کلیدها، ایندکس‌ها و قیدها مستقیم از دیتابیس زنده خوانده شده‌اند (اسکریپت <code dir="ltr">scripts/gen-db-doc.py</code>)، پس با مایگریشن‌ها اختلاف ندارند. توضیح‌ها نوشتهٔ دستی‌اند.</p>
<div class="stats"><div class="stat"><b>{nt}</b><span>جدول در {len(SCHEMAS)} schema</span></div><div class="stat"><b>{nf}</b><span>کلید خارجی واقعی</span></div><div class="stat"><b>{nrls}</b><span>جدول با RLS</span></div><div class="stat"><b>{nidx}</b><span>ایندکس (جز کلید اصلی)</span></div><div class="stat"><b>{nck}</b><span>قید CHECK</span></div></div>
<nav class="toc" aria-label="فهرست"><a href="#overview">نمای کلی</a><a href="#why">چرا این طراحی</a><a href="#flow">مسیر یک سفارش تا انبار</a>{"".join(f'<a href="#s-{s}">{esc(l)}</a>' for s, l, _, _ in SCHEMAS)}<a href="#growth">مسیر رشد</a><a href="#limits">محدودیت‌های امروز</a></nav></header>
<main>
<h2 id="overview">نمای کلی ماژول‌ها</h2>
<p>هر ماژول یک schema است. خط ممتد کلید خارجی واقعی است. خط‌چین ارجاع نرم است: فقط یک شناسه که سرویس و پورت، نه دیتابیس، درستی‌اش را نگه می‌دارند.</p>
<figure class="erd">{overview()}</figure>
<h2 id="why">چرا این طراحی؟ دفاعیات اصلی</h2>
<p>دو هدف داشتیم: برای تعداد رستوران‌هایی که در CAPACITY.md سنجیده‌ایم درست و سریع کار کند، و رشد بعدی (پارتیشن، ریپلیکا، جدا کردن یک ماژول) بدون بازنویسی مدل داده ممکن بماند. بخش «مسیر رشد» می‌گوید کدام قسمت ساخته شده و کدام فقط راهش باز است.</p>
{"".join(f'<div class="card"><h4>{esc(h)}</h4><p>{esc(b)}</p></div>' for h, b in DEFENSES)}
<h2 id="flow">مسیر یک سفارش تا انبار</h2>{flow}
<h2>جدول‌ها، به تفکیک ماژول</h2>
{"".join(sections)}
<h2 id="growth">مسیر رشد (بدون بازنویسی مدل)</h2>
{"".join(f'<div class="card"><h4>{esc(h)}</h4><p>{esc(b)}</p></div>' for h, b in GROWTH)}
<h2 id="limits">محدودیت‌های امروز، بدون پنهان‌کاری</h2>
<div class="card"><ul>{"".join(f"<li>{esc(l)}</li>" for l in LIMITS)}</ul></div>
<footer>تولیدشده از دیتابیس زنده با <code dir="ltr">scripts/gen-db-doc.py</code>. بعد از هر مایگریشن دوباره اجرایش کنید.</footer>
</main></body></html>'''
open(OUT, 'w', encoding='utf-8').write(page)
print('wrote', OUT, len(page) // 1024, 'KB')
