import type { Metadata, Viewport } from 'next';
import { ColorSchemeScript } from '@mantine/core';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/charts/styles.css';
import 'vazirmatn/Vazirmatn-font-face.css';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'نارنج | مدیریت رستوران', description: 'سفارش، آشپزخانه و انبار رستوران',
  applicationName: 'نارنج',
  appleWebApp: { capable: true, title: 'نارنج', statusBarStyle: 'default' },
  icons: { icon: '/icons/favicon-32.png', apple: '/icons/apple-touch-icon.png' },
  formatDetection: { telephone: false },
};
// viewport-fit=cover lets the app draw under notches; safe-area insets are applied in the shell
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#d9660f' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fa" dir="rtl" suppressHydrationWarning>
      <head><ColorSchemeScript defaultColorScheme="auto" /></head>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
