import { IconBuildingStore, IconBellRinging, IconChartBar, IconChefHat, IconListDetails, IconPackage, IconPalette, IconReceipt2, IconShieldLock, IconTags, IconToggleRight, IconUsers, IconWallet } from '@tabler/icons-react';

export interface NavItem { href: string; label: string; short: string; icon: typeof IconReceipt2; permission: string; unless?: string }
/** Navigation is derived from permissions, never from role names. */
export const NAV: NavItem[] = [
  { href: '/pos', label: 'صندوق و سفارش', short: 'صندوق', icon: IconReceipt2, permission: 'order.view' },
  { href: '/kitchen', label: 'آشپزخانه', short: 'آشپزخانه', icon: IconChefHat, permission: 'kitchen.view' },
  { href: '/stock', label: 'انبار', short: 'انبار', icon: IconPackage, permission: 'stock.view' },
  { href: '/availability', label: 'موجود/ناموجود کردن آیتم‌ها', short: 'موجودی منو', icon: IconToggleRight, permission: 'menu.availability', unless: 'menu.manage' },
  { href: '/menu', label: 'منو و دستور پخت', short: 'منو', icon: IconListDetails, permission: 'menu.manage' },
  { href: '/my-sales', label: 'فروش من', short: 'فروش من', icon: IconWallet, permission: 'report.view.own', unless: 'report.view' },
  { href: '/branding', label: 'ظاهر منوی مشتری', short: 'ظاهر منو', icon: IconPalette, permission: 'menu.branding' },
  { href: '/dashboard', label: 'گزارش', short: 'گزارش', icon: IconChartBar, permission: 'report.view' },
  { href: '/notifications', label: 'اعلان‌ها', short: 'اعلان‌ها', icon: IconBellRinging, permission: 'notify.manage' },
  { href: '/attributes', label: 'ویژگی‌ها و برچسب‌های آیتم', short: 'ویژگی‌ها', icon: IconTags, permission: 'menu.manage' },
  { href: '/branches', label: 'شعبه‌ها', short: 'شعبه‌ها', icon: IconBuildingStore, permission: 'branch.manage' },
  { href: '/staff', label: 'کارکنان', short: 'کارکنان', icon: IconUsers, permission: 'staff.view' },
  { href: '/roles', label: 'نقش‌ها و دسترسی', short: 'دسترسی', icon: IconShieldLock, permission: 'staff.view' },
];
export const visibleNav = (permissions: string[]) => NAV
  .filter((n) => permissions.includes(n.permission) && !(n.unless && permissions.includes(n.unless)))
  // someone who cannot close bills is floor staff, not at the register: name the screen after their job
  .map((n) => (n.href === '/pos' && !permissions.includes('order.close') ? { ...n, label: 'سفارش‌ها', short: 'سفارش‌ها' } : n));
/** Landing page after sign-in: managers start at the dashboard, everyone else at their first screen. */
export const firstAllowed = (permissions: string[]) => (permissions.includes('report.view') ? '/dashboard' : visibleNav(permissions)[0]?.href ?? '/pos');
