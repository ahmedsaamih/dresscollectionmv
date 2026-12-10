import React from 'react';
import type { Metadata } from 'next';
import { getCatalog } from '@/lib/catalog';
import { HomeClient } from './HomeClient';
import { parseImageValue } from '@/lib/image-value';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { settings } = await getCatalog();
  const description = settings.heroSub || undefined;
  return {
    description,
    alternates: { canonical: '/' },
    openGraph: { url: '/', description, images: settings.heroImage ? [{ url: settings.heroImage }] : undefined },
    twitter: { description, images: settings.heroImage ? [settings.heroImage] : undefined },
  };
}

export default async function HomePage() {
  const { settings, collections, products, reviews } = await getCatalog();
  // Sections are Tops / Pants / Shoes / Bags now (owner, Dec 2026) — "featured" = newest posts from any section,
  // the small strip = shoes + bags. Newest first: Instagram media ids grow over time.
  const newest = [...products].sort((a, b) => (b.id > a.id ? 1 : b.id < a.id ? -1 : 0));
  const featured = newest.slice(0, 4);
  const accessories = newest.filter(p => p.collection === 'shoes' || p.collection === 'bags').slice(0, 6);
  // Homepage section tiles: the newest product photo of each section (the 4 admin image slots were for the old sections)
  const tileImages: Record<string, string> = {};
  for (const p of newest) {
    const v = parseImageValue(p.img);
    if (!tileImages[p.collection] && v.type === 'url') tileImages[p.collection] = v.src;
  }

  return (
    <HomeClient settings={settings} collections={collections} featured={featured} accessories={accessories} testimonials={reviews} tileImages={tileImages} />
  );
}
