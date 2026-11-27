## یافته‌ها

- **زیاد — مدیر شعبه می‌تواند قواعد اعلان شعبه‌های دیگر را تغییر دهد:** [notify.service.ts:138–150](apps/api/src/modules/notifications/notify.service.ts:138) وجود شعبه را بررسی می‌کند، اما دسترسی مدیر به همان شعبه را نمی‌سنجد. کاربری با `notify.manage` محدود به یک شعبه می‌تواند `branchId` شعبهٔ دیگری را بفرستد و قاعده و گیرنده‌هایش را تغییر دهد. فهرست قواعد هم همهٔ شعبه‌ها را برمی‌گرداند ([خطوط 126–132](apps/api/src/modules/notifications/notify.service.ts:126)).

- **متوسط — گذرواژهٔ موقت API را محدود نمی‌کند:** [auth.guard.ts:36–42](apps/api/src/modules/identity/auth.guard.ts:36) مقدار `mustChangePassword` را به کاربر می‌رساند، اما دسترسی را بر اساس آن محدود نمی‌کند. بنابراین کاربری که گذرواژهٔ موقت گرفته، پیش از تغییر آن می‌تواند endpointهای مجاز نقش خود را فراخوانی کند.

## موارد r5-sec

- **رفع‌شده:** بررسی DNS هنگام اتصال نیز انجام می‌شود و socket فقط به IP عمومی resolveشده وصل می‌شود ([delivery.worker.ts:30–44](apps/api/src/modules/notifications/delivery.worker.ts:30)).
- **رفع‌شده:** تصمیم «آخرین مالک» با advisory lock در سطح tenant سریالی شده است ([users.service.ts:129–137](apps/api/src/modules/identity/users.service.ts:129)).
- **رفع‌شده:** بازنشانی گذرواژه نشست‌های حساب را در همهٔ tenantها باطل می‌کند ([users.service.ts:148–155](apps/api/src/modules/identity/users.service.ts:148)).
- **رفع‌شده:** گیرندهٔ نام‌برده فقط وقتی اعلان شعبه را می‌گیرد که در همان شعبه یا به‌صورت سراسری نقش داشته باشد ([notify.service.ts:25–30](apps/api/src/modules/notifications/notify.service.ts:25)).
- **رفع‌شده:** فهرست کارکنان، انتساب‌های شعب دیگر را برای مدیر محدودشده حذف می‌کند ([users.service.ts:36–44](apps/api/src/modules/identity/users.service.ts:36)).