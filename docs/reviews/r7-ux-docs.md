### یافته‌ها

- **زیاد — متن رابط کاربری دربارهٔ نقش‌ها نادرست است:** صفحهٔ نقش‌ها می‌گوید «هر کارمند یک نقش دارد»، اما سامانه از چند نقش برای هر نفر پشتیبانی می‌کند. این متن مدیر را دربارهٔ تنظیم دسترسی‌ها گمراه می‌کند. [roles/page.tsx](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/app/(app)/roles/page.tsx:67)

- **متوسط — خطای بارگذاری شعبه‌ها شبیه فهرست خالی دیده می‌شود:** صفحه فقط حالت بارگذاری را نشان می‌دهد؛ اگر درخواست شعبه‌ها خطا بخورد، پیام خطا یا حالت خالی ندارد و فهرست بی‌توضیح ناپدید می‌شود. [branches/page.tsx](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/app/(app)/branches/page.tsx:16)

- **متوسط — خطای اعلان‌ها به‌جای خطای بارگذاری، صندوق خالی نمایش می‌دهد:** در صورت خطای درخواست و نبود داده، پیام «هنوز اعلانی ندارید» نمایش داده می‌شود؛ `isError` بررسی نشده است. [NotificationBell.tsx](/home/omid/projects/restaurant-saas-assessment-docs/apps/staff/src/components/NotificationBell.tsx:68)

- **کم — منوی عمومی برچسب انگلیسی دارد:** عنوان نمایشی `MENU` در سربرگ با رابط فارسی و RTL ناسازگار است. [Menu.tsx](/home/omid/projects/restaurant-saas-assessment-docs/apps/menu/src/components/Menu.tsx:128)

- **کم — حالت خالی منوی مشتری گمراه‌کننده است:** وقتی منو دسته یا آیتمی ندارد، همان پیام «موردی پیدا نشد» نمایش داده می‌شود که برای نتیجهٔ جستجوی بی‌نتیجه مناسب است، نه منوی خالی. [Menu.tsx](/home/omid/projects/restaurant-saas-assessment-docs/apps/menu/src/components/Menu.tsx:145)

- **کم — شمار آزمون‌های مرورگر در README با همان سند اختلاف دارد:** راه‌اندازی دمو از موفقیت ۲۵ آزمون می‌گوید، اما بخش آزمون‌ها ۲۶ سناریو ذکر می‌کند. [README.md](/home/omid/projects/restaurant-saas-assessment-docs/README.md:54) · [README.md](/home/omid/projects/restaurant-saas-assessment-docs/README.md:116)