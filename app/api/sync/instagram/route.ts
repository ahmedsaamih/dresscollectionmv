import crypto from 'crypto';
import { revalidateTag } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { audit, genId } from '@/lib/admin-guard';
import { ok, fail, handleError } from '@/lib/http';
import { storage, r2KeyFromUrl, r2List, r2Delete } from '@/lib/storage';
import { PRODUCT_SIZES } from '@/lib/utils';

/**
 * Instagram → storefront sync (owner, Dec 2026). Jummi only posts on Instagram; the owner's home server reads the
 * shop's posts (official Instagram API), works out name/price/sizes/colours from the caption and calls this endpoint
 * to keep one product per post in step. Nothing here talks to Instagram except fetching the post's photo.
 *
 * Auth: `Authorization: Bearer <SYNC_SECRET>` (env var, set in Vercel). Not under /api/admin, so proxy.ts doesn't
 * apply — the secret is the only guard, and this route can only touch products whose id starts with `ig-`.
 *
 *   GET  → { products: [{ id, igId, name, price, status, stock, img }] }  every Instagram-made product
 *   POST { action: 'upsert', igId, name, collection, category, price, ... }  create or update the post's product
 *        (createCategory: true adds a missing category under an existing collection)
 *   POST { action: 'patch', igId, price?, name?, category?, collection? }   owner's quick edits from Telegram
 *   POST { action: 'siteImage', slot: 'workshop', igId, imageUrl }   homepage studio photo from an Instagram group shot
 *   POST { action: 'cleanup', dryRun, minAgeHours }   delete product/ + site/ photos nothing uses (R2 only)
 *   POST { action: 'status', igId, status }                                  active | soldout | draft (hidden)
 */

export const dynamic = 'force-dynamic';

const PREFIX = 'ig-';
const IMAGE_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;   // Instagram's photo CDNs only (no open fetch)
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

function authorized(request: Request): boolean {
  const secret = process.env.SYNC_SECRET || '';
  if (secret.length < 32) return false;   // unset / weak secret → endpoint disabled
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(got).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

const igId = z.string().regex(/^\d{5,30}$/, 'Instagram media id');
const imageUrl = z.string().url().refine((u) => {
  try { const x = new URL(u); return x.protocol === 'https:' && IMAGE_HOSTS.test(x.hostname); } catch { return false; }
}, 'Only Instagram image URLs');

const upsertSchema = z.object({
  action: z.literal('upsert'),
  igId,
  name: z.string().trim().min(1).max(120),
  collection: z.string().trim().min(1),
  category: z.string().trim().min(1),
  price: z.number().int().positive().max(100000),
  was: z.number().int().positive().max(100000).nullable().optional(),
  colors: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  sizes: z.array(z.enum(PRODUCT_SIZES as [string, ...string[]])).max(PRODUCT_SIZES.length).default([]),
  description: z.string().trim().max(2000).default(''),
  permalink: z.string().url().optional(),
  imageUrl: imageUrl.optional(),            // fetched + stored only when the product is new or refreshImage is set
  refreshImage: z.boolean().default(false),
  status: z.enum(['active', 'soldout', 'draft']).optional(),   // omitted on update = keep (a sold-out stays sold out)
  createCategory: z.boolean().default(false),   // add `category` under an existing collection if it isn't there yet
  qtyPerVariant: z.number().int().min(1).max(50).default(3),   // stock given to each new colour/size combo
});
const statusSchema = z.object({ action: z.literal('status'), igId, status: z.enum(['active', 'soldout', 'draft']) });
// owner's quick edits from Telegram (/web): only the fields given change
const patchSchema = z.object({
  action: z.literal('patch'), igId,
  price: z.number().int().positive().max(100000).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  collection: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).optional(),
});
// homepage "studio" photo (brand-story section) from an Instagram group shot (owner, Dec 2026)
const siteImageSchema = z.object({ action: z.literal('siteImage'), slot: z.literal('workshop'), igId, imageUrl });
// delete product/ + site/ photos nothing points at any more (replaced / deleted products, old seed photos)
const cleanupSchema = z.object({ action: z.literal('cleanup'), dryRun: z.boolean().default(true), minAgeHours: z.number().min(1).max(24 * 365).default(24) });
const bodySchema = z.discriminatedUnion('action', [upsertSchema, statusSchema, patchSchema, siteImageSchema, cleanupSchema]);

async function storeImage(url: string, igMediaId: string, bucket: 'product' | 'site' = 'product'): Promise<string> {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new SyncError(`Image download failed (${res.status})`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new SyncError(`Unexpected image type ${type || '(none)'}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length === 0 || data.length > MAX_IMAGE_BYTES) throw new SyncError('Image empty or too large');
  const { url: stored } = await storage.put({ bucket, filename: `ig-${igMediaId}${ext}`, data, contentType: type });
  return `url(${stored}) center/cover no-repeat`;
}

class SyncError extends Error {}

export async function GET(request: Request) {
  if (!authorized(request)) return fail('Unauthorized', 401);
  try {
    const rows = await prisma.product.findMany({
      where: { id: { startsWith: PREFIX } },
      include: { inventory: true },
      orderBy: { id: 'asc' },
    });
    return ok({
      products: rows.map((p) => ({
        id: p.id, igId: p.id.slice(PREFIX.length), name: p.name, price: p.price, status: p.status, category: p.category, collection: p.collection,
        stock: p.inventory.reduce((a, i) => a + i.qty, 0), img: p.img,
      })),
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return fail('Unauthorized', 401);
  try {
    const body = bodySchema.parse(await request.json());
    const id = PREFIX + ('igId' in body ? body.igId : '');

    if (body.action === 'status') {
      const n = await prisma.product.updateMany({ where: { id }, data: { status: body.status } });
      if (n.count === 0) return fail('Product not found', 404);
      await audit('instagram-sync', 'product.status', id, { status: body.status });
      revalidateTag('catalog', { expire: 0 });
      return ok({ id, status: body.status });
    }

    if (body.action === 'siteImage') {
      const setting = await prisma.setting.findFirst();
      if (!setting) return fail('No settings row', 500);
      const css = await storeImage(body.imageUrl, body.igId, 'site');
      const url = /url\((['"]?)(.*?)\1\)/.exec(css)![2];
      await prisma.setting.update({ where: { id: setting.id }, data: { workshopImage: url } });
      const old = r2KeyFromUrl(setting.workshopImage);
      if (old && old !== r2KeyFromUrl(url)) await r2Delete([old]).catch(() => 0);   // replaced → the old photo goes
      await audit('instagram-sync', 'settings.workshopImage', setting.id, { igId: body.igId });
      revalidateTag('catalog', { expire: 0 });
      return ok({ workshopImage: url });
    }

    if (body.action === 'cleanup') {
      const [products, items, setting] = await Promise.all([
        prisma.product.findMany({ select: { img: true, colorImages: true } }),
        prisma.orderItem.findMany({ select: { img: true } }),
        prisma.setting.findFirst(),
      ]);
      const used = new Set<string>();
      const add = (v: unknown) => { const k = r2KeyFromUrl(typeof v === 'string' ? v : null); if (k) used.add(k); };
      for (const p of products) { add(p.img); for (const v of Object.values((p.colorImages as Record<string, string>) ?? {})) add(v); }
      for (const i of items) add(i.img);
      if (setting) {
        for (const v of [setting.heroImage, setting.workshopImage, setting.categoryReadyImage, setting.categoryCustomImage, setting.categoryCasualImage, setting.categoryAccessoriesImage]) add(v);
        for (const v of ((setting.heroImages as string[] | null) ?? [])) add(v);
        // any of our photo URLs written into the editable storefront text also counts as used
        for (const m of JSON.stringify(setting.storefrontCopy ?? {}).matchAll(/https?:[^"\s)]+/g)) add(m[0]);
      }
      const listed = [...((await r2List('product/')) ?? []), ...((await r2List('site/')) ?? [])];
      const cutoff = Date.now() - body.minAgeHours * 3600e3;
      const unused = listed.filter((o) => !used.has(o.key) && o.modified < cutoff);
      const deleted = body.dryRun ? 0 : await r2Delete(unused.map((o) => o.key));
      if (!body.dryRun && deleted) await audit('instagram-sync', 'storage.cleanup', undefined, { deleted });
      const mb = (n: number) => Math.round(n / 1e5) / 10;
      return ok({ dryRun: body.dryRun, stored: listed.length, storedMB: mb(listed.reduce((a, o) => a + o.size, 0)), unused: unused.length,
        unusedMB: mb(unused.reduce((a, o) => a + o.size, 0)), deleted, unusedKeys: unused.slice(0, 50).map((o) => o.key) });
    }

    if (body.action === 'patch') {
      const data: { price?: number; name?: string; collection?: string; category?: string } = {};
      if (body.price) data.price = body.price;
      if (body.name) data.name = body.name;
      if (body.category) {
        const cat = await prisma.category.findFirst({ where: { name: body.category, ...(body.collection ? { collectionKey: body.collection } : {}) } });
        if (!cat) return fail(`Unknown category ${body.category}`, 400);
        data.category = cat.name; data.collection = cat.collectionKey;
      }
      if (!Object.keys(data).length) return fail('Nothing to change', 400);
      const n = await prisma.product.updateMany({ where: { id }, data });
      if (n.count === 0) return fail('Product not found', 404);
      await audit('instagram-sync', 'product.patch', id, data);
      revalidateTag('catalog', { expire: 0 });
      return ok({ id, ...data });
    }

    let category = await prisma.category.findFirst({ where: { name: body.category, collectionKey: body.collection } });
    if (!category && body.createCategory && body.category.length <= 30 && await prisma.collection.findUnique({ where: { key: body.collection } })) {
      category = await prisma.category.create({ data: { id: genId('c'), name: body.category, collectionKey: body.collection, count: 0 } });
      await audit('instagram-sync', 'category.create', category.id, { name: body.category, collection: body.collection });
    }
    if (!category) return fail(`Unknown collection/category ${body.collection}/${body.category}`, 400);
    const location = await prisma.location.findFirst({ where: { isWebDefault: true } });
    if (!location) return fail('No web-default stock location configured', 500);

    const existing = await prisma.product.findUnique({ where: { id }, include: { inventory: true } });
    let img = existing?.img || '';
    let replacedKey: string | null = null;
    if (body.imageUrl && (!existing || body.refreshImage || !img.startsWith('url('))) {
      replacedKey = r2KeyFromUrl(existing?.img);
      img = await storeImage(body.imageUrl, body.igId);
    }
    if (!img) return fail('A photo is needed for a new product', 400);

    const descriptionSections = body.description || body.permalink
      ? [{ id: 'ig', title: 'Details', body: [body.description, body.permalink ? `Instagram: ${body.permalink}` : ''].filter(Boolean).join('\n\n') }]
      : [];
    const fields = {
      name: body.name, collection: body.collection, category: body.category, sub: '', price: body.price,
      was: body.was ?? null, colors: body.colors, descriptionSections, img, showInWebStore: true,
      ...(body.status ? { status: body.status } : existing ? {} : { status: 'active' as const }),
    };

    // Stock: each colour × size gets qtyPerVariant when that combo first appears. Existing rows are never reset
    // (orders decrement them); "sold out" is a status, not a quantity.
    const sizes = body.sizes.length ? body.sizes : [''];
    const colors = body.colors.length ? body.colors : [''];
    const have = new Set((existing?.inventory || []).filter((i) => i.locationId === location.id).map((i) => `${i.size}\n${i.color}`));

    const saved = await prisma.$transaction(async (tx) => {
      if (existing) await tx.product.update({ where: { id }, data: fields });
      else await tx.product.create({ data: { id, ...fields, stock: 0, sizes: [], sizeStock: {} } });
      for (const color of colors) {
        for (const size of sizes) {
          if (have.has(`${size}\n${color}`)) continue;
          await tx.inventory.create({ data: { locationId: location.id, productId: id, size, color, qty: body.qtyPerVariant } });
        }
      }
      // keep the legacy denormalised columns roughly in step (storefront derives stock from Inventory)
      const inv = await tx.inventory.findMany({ where: { productId: id, locationId: location.id } });
      const sizeStock: Record<string, number> = {};
      for (const r of inv) if (r.size) sizeStock[r.size] = (sizeStock[r.size] ?? 0) + r.qty;
      return tx.product.update({
        where: { id },
        data: { stock: inv.reduce((a, r) => a + r.qty, 0), sizeStock, sizes: Object.keys(sizeStock).filter((s) => sizeStock[s] > 0) },
      });
    });

    if (replacedKey && replacedKey !== r2KeyFromUrl(img)) await r2Delete([replacedKey]).catch(() => 0);   // don't keep the old photo
    await audit('instagram-sync', existing ? 'product.update' : 'product.create', id, { name: body.name, price: body.price });
    revalidateTag('catalog', { expire: 0 });
    return ok({ id, created: !existing, status: saved.status, img: saved.img }, existing ? 200 : 201);
  } catch (err) {
    if (err instanceof SyncError) return fail(err.message, 502);
    return handleError(err);
  }
}
