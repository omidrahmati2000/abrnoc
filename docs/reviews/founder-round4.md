## حکم

**پایلوت محدود را فقط مشروط می‌پذیرم؛ سرمایه‌گذاری هنوز نه.** چهار تغییر ادعاشده عمدتاً در کد آمده‌اند، اما محدودیت handshake قابل دورزدن است، سقف کل اتصال‌ها اتمی نیست، و اعتبارسنجی تاریخ ممکن است ورودی نامعتبر را تا خطای پایگاه‌داده عبور دهد. **کد و تست‌ها را خواندم؛ چیزی اجرا نکردم.**

## بررسی تغییرها

1. **WebSocket — partly بسته شد.** نبودن `Origin` رد می‌شود و تستش وجود دارد؛ محدودیت handshake و سقف کل هم پیش از کوئری نشست بررسی می‌شوند ([realtime.service.ts](apps/api/src/platform/realtime/realtime.service.ts:121), [realtime.spec.ts](apps/api/test/realtime.spec.ts:37), [realtime.spec.ts](apps/api/test/realtime.spec.ts:115)). **عیب تازه:** کلاینت می‌تواند `X-Forwarded-For` را جعل کند و برای هر مقدار سهمیهٔ تازه بگیرد، اگر API مستقیم قابل‌دسترسی باشد؛ اعتماد به این header باید به پراکسی محدود شود ([realtime.service.ts](apps/api/src/platform/realtime/realtime.service.ts:125)). بررسی `conns.size` نیز رزرو اتمی نیست: handshakeهای هم‌زمان می‌توانند همگی زیر سقف ببینند و بعد از کوئری از آن عبور کنند ([realtime.service.ts](apps/api/src/platform/realtime/realtime.service.ts:129), [realtime.service.ts](apps/api/src/platform/realtime/realtime.service.ts:151)).

2. **`prod.sh check` — closed برای ادعای مشخص.** سلامت API در هر اجرا بررسی می‌شود و شکست آن به پیام خطای بکاپ اضافه می‌شود ([prod.sh](scripts/prod.sh:61), [prod.sh](scripts/prod.sh:67)). این تغییر، اجرای واقعی cron، webhook یا پایش بیرونی را ثابت نمی‌کند؛ خود برنامه هنوز آن‌ها را پیش‌شرط می‌داند.

3. **ثبت شمارش صندوق/کارت‌خوان — partly بسته شد.** رکوردها append-only هستند؛ نقش و شعبه از زمینهٔ کاربر می‌آید، RLS tenant را محدود می‌کند و مجوز دیتابیس `UPDATE` ندارد ([026_cash_counts.sql](apps/api/migrations/026_cash_counts.sql:5), [orders.controller.ts](apps/api/src/modules/ordering/orders.controller.ts:56), [orders.service.ts](apps/api/src/modules/ordering/orders.service.ts:322)). تست‌ها ثبت، اصلاح با رکورد تازه، جداسازی شمارش شخصی/شعبه‌ای، منع آشپزخانه و منع update را پوشش می‌دهند؛ E2E هم ثبت شمارش را بررسی می‌کند ([payments.spec.ts](apps/api/test/payments.spec.ts:124), [payments.spec.ts](apps/api/test/payments.spec.ts:139), [shift.spec.ts](e2e/tests/shift.spec.ts:80)). **عیب تازه:** اعتبارسنجی فقط regex و `Date.parse` دارد؛ روز ناممکنی مثل `2026-02-31` ممکن است در JavaScript عادی‌سازی شود و سپس cast پایگاه‌داده خطای 500 بدهد ([orders.dto.ts](apps/api/src/modules/ordering/orders.dto.ts:45), [orders.service.ts](apps/api/src/modules/ordering/orders.service.ts:324)). روز را با اعتبارسنجی تقویمی سخت‌گیرانه پیش از SQL رد کنید. دسترسی و scoping بررسی‌شده معقول‌اند؛ آزمون صریح تلاش برای شمارش شعبهٔ دیگر را در این تست‌ها ندیدم.

4. **جدول تصمیم پایلوت — partly بسته شد.** قرارداد پولی اکنون معیارهای ۱، ۲، ۳ و ۶ می‌خواهد و ۴/۵ را بدون مشکل جدی می‌پذیرد؛ شکست معیار ۲ یا ۳ هم قرارداد را رد می‌کند ([PILOT_PLAN.md](docs/PILOT_PLAN.md:91), [PILOT_PLAN.md](docs/PILOT_PLAN.md:94)). جهت تغییر درست است، ولی «مشکل جدی» برای معیارهای ۴ و ۵ تعریف نشده و معیار ۷، یعنی ساعات واقعی پشتیبانی، در شرط قرارداد نقشی ندارد ([PILOT_PLAN.md](docs/PILOT_PLAN.md:55), [PILOT_PLAN.md](docs/PILOT_PLAN.md:58)). پیش از شروع، این مرزها را با مدیر مکتوب کنید.

## موانع باقی‌ماندهٔ پایلوت امضاشدنی

- **نویسنده:** HTTPS عمومی، cron و هشدار واقعی، پایش بیرونی و بازیابی روی سرور پایلوت هنوز انجام‌نشده‌اند؛ این‌ها پیش‌شرط‌های خود برنامه‌اند ([PILOT_PLAN.md](docs/PILOT_PLAN.md:34)).
- **نویسنده و مشتری:** نام مدیر، مبلغ، معیارهای نهایی، مسئول و زمان پاسخ‌گویی و سرنوشت داده باید در توافق پر شوند ([PILOT_PLAN.md](docs/PILOT_PLAN.md:17), [PILOT_PLAN.md](docs/PILOT_PLAN.md:41)).
- **مشتری، با آماده‌سازی نویسنده:** تأیید دستور پخت ۱۰ قلم و ثبت موجودی اولیه ([PILOT_PLAN.md](docs/PILOT_PLAN.md:42)).
- **نویسنده:** اصلاح اعتماد به `X-Forwarded-For` و رزرو اتمی سقف اتصال‌ها؛ افزودن اعتبارسنجی تقویمی تاریخ.

**pilot-ready: yes-if — پس از رفع این موارد و توافق مکتوب با یک کافه.**