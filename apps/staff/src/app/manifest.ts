import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'نارنج — مدیریت رستوران',
    short_name: 'نارنج',
    description: 'سفارش، آشپزخانه و انبار رستوران',
    lang: 'fa',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#ffffff',
    theme_color: '#d9660f',
    categories: ['business', 'food'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'صندوق و سفارش', url: '/pos' },
      { name: 'آشپزخانه', url: '/kitchen' },
      { name: 'انبار', url: '/stock' },
    ],
  };
}
