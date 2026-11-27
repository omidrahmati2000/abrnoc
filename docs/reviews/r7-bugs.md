### یافته‌ها

1. **شدت بالا — لغو سفارشِ دارای غذای تحویل‌شده، بدون مجوز ویژه ممکن است.** لغو کل سفارش فقط `preparing` و `ready` را بررسی می‌کند؛ `served` از بررسی جا افتاده است. در نتیجه کاربری با مجوز معمول لغو می‌تواند سفارش را `cancelled` کند، هرچند غذا تحویل شده و موجودی هم برنمی‌گردد.  
   [orders.service.ts:363](/home/omid/projects/restaurant-saas-assessment-docs/apps/api/src/modules/ordering/orders.service.ts:363)، [orders.service.ts:367](/home/omid/projects/restaurant-saas-assessment-docs/apps/api/src/modules/ordering/orders.service.ts:367)

2. **شدت متوسط — لغو یک قلمِ `served` از رابط کاربری عملاً شکست می‌خورد.** سرور برای قلم تحویل‌شده مجوز ویژه و دلیل اجباری می‌خواهد، اما رابط آن را «شروع‌نشده» تشخیص می‌دهد، فیلد دلیل نشان نمی‌دهد و می‌گوید مواد به انبار برمی‌گردد. حتی مالک هم بدون دلیل واردشده نمی‌تواند لغو را کامل کند.  
   [OrderEditor.tsx:77](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/components/pos/OrderEditor.tsx:77)، [OrderEditor.tsx:84](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/components/pos/OrderEditor.tsx:84)، [orders.service.ts:218](/home/omid/projects/restaurant-saas-assessment-docs/apps/api/src/modules/ordering/orders.service.ts:218)

3. **شدت پایین — حذف دسته برای سایر صفحه‌های باز، realtime نمی‌فرستد.** مهاجرت ۰۳۵ حذف دسته را فعال کرده، اما trigger دسته‌ها فقط برای `INSERT` و `UPDATE` است. کاربران دیگر تا نوبت polling ایمنی (۶۰ ثانیه) تغییر منو را نمی‌بینند.  
   [025_realtime.sql:31](/home/omid/projects/restaurant-saas-assessment-docs/apps/api/migrations/025_realtime.sql:31)، [realtime.ts:35](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/lib/realtime.ts:35)

بررسی وضعیت‌های دیگر: آشپزخانه عمداً `served` را از برد حذف می‌کند؛ بستن سفارش `ready` یا `served` را می‌پذیرد. گزارش‌ها هم بر سفارش بسته و اقلام لغونشده حساب می‌کنند، نه فقط وضعیت `ready`. `CloseSheet` با این حال برای اقلام `served` هشدار «آماده نشده» نشان می‌دهد ([OrderEditor.tsx:225](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/components/pos/OrderEditor.tsx:225)).