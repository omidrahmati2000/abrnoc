شمار کلی درست است: شواهد ثبت‌شده ۱۷۲ آزمون API در ۲۷ مجموعه و ۱۳ آزمون مرورگر را تأیید می‌کند. ایرادهای قطعی:

- [HANDOVER.md](docs/HANDOVER.md:13) می‌گوید صندوق‌دار می‌تواند با متن سفارش ثبت کند؛ این قابلیت حذف شده و خود سند در خط ۱۲۱ هم حذفش را تأیید می‌کند.
- [AI_USAGE.md](docs/AI_USAGE.md:33) می‌گوید WebSocket کنار گذاشته شده و محصول polling سه‌ثانیه‌ای دارد؛ کد و شواهد جاری WebSocket را نشان می‌دهند.
- [ACCEPTANCE_TEST_PLAN.md](docs/ACCEPTANCE_TEST_PLAN.md:34) تعداد آزمون‌های `realtime.spec` را ۸ نوشته؛ لاگ اجرا ۹ مورد موفق ثبت کرده است: [api-tests.txt](docs/evidence/api-tests.txt:3).
- [ACCEPTANCE_TEST_PLAN.md](docs/ACCEPTANCE_TEST_PLAN.md:69) به `ai.spec` در شواهد ارجاع می‌دهد، اما آزمون AI حذف شده و چنین فایلی در شواهد اجرا نیست.
- [ACCEPTANCE_TEST_PLAN.md](docs/ACCEPTANCE_TEST_PLAN.md:123) می‌گوید مسیر مدل زبانی فقط شبیه‌سازی شده؛ با حذف قابلیت AI، مسیری برای آزمودن باقی نمانده است.

حساب‌های نمایشی با `seed.ts` تطبیق دارند؛ در `DECISIONS`، `ARCHITECTURE`، `ROADMAP` و `PILOT_PLAN` تناقض قطعی دیگری پیدا نکردم.