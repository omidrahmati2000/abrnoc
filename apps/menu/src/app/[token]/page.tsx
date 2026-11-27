import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { PublicMenu } from '@narenj/contracts';
import { Menu } from '@/components/Menu';

// Short cache: price/photo edits by the owner show up within ~30 s without hammering the API on every scan.
export const revalidate = 30;

async function load(token: string): Promise<PublicMenu | null> {
  const res = await fetch(`${process.env.API_URL ?? 'http://localhost:3001'}/api/public/menu/${encodeURIComponent(token)}`, { next: { revalidate: 30 } });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error('menu unavailable');
  return res.json();
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const m = await load((await params).token).catch(() => null);
  return { title: m ? `منوی ${m.restaurant}` : 'منو', ...(m?.branding.logo ? { icons: { icon: `/api/public/media/${m.branding.logo}` } } : {}) };
}

export default async function MenuPage({ params }: { params: Promise<{ token: string }> }) {
  const menu = await load((await params).token);
  if (!menu) notFound();
  return <Menu menu={menu} />;
}
