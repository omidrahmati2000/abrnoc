import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { fail } from '../../platform/http/errors';
import type { Ctx } from '../../platform/tenancy/types';
import { MEDIA_STORE, mediaKey, type MediaStore } from '../../platform/storage/media-store';

export const MAX_IMAGE_BYTES = 1_500_000;
export const MAX_SIDE = 4096, MAX_PIXELS = 12_000_000;   // a 1.5 MB file may not expand into a huge bitmap in a diner's browser
export const MAX_MEDIA_PER_TENANT = 300;
const ORPHAN_AFTER = '1 hour';

/** Identify the real image type from its bytes. The client-declared type is never trusted; SVG is not accepted. */
export function sniffImage(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** Read width/height from the file header (no decoding library). Returns null for anything malformed. */
export function imageSize(b: Buffer, type: string): { w: number; h: number } | null {
  try {
    if (type === 'image/png') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (type === 'image/webp') {
      const kind = b.subarray(12, 16).toString('ascii');
      if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
      if (kind === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      return null;
    }
    // JPEG: walk the marker segments until a Start-Of-Frame
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  } catch { return null; }
}

@Injectable()
export class MediaService {
  constructor(@Inject(MEDIA_STORE) private store: MediaStore) {}

  async upload(x: Ctx, kind: 'item' | 'logo', base64: string) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return fail(400, 'bad_image', 'تصویر نامعتبر است');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > MAX_IMAGE_BYTES) return fail(413, 'image_too_large', 'حجم تصویر بیش از ۱٫۵ مگابایت است');
    const type = sniffImage(bytes);
    if (!type) return fail(400, 'bad_image', 'فقط تصویر JPEG، PNG یا WebP پذیرفته می‌شود');
    const dim = imageSize(bytes, type);
    if (!dim || dim.w < 1 || dim.h < 1 || dim.w > MAX_SIDE || dim.h > MAX_SIDE || dim.w * dim.h > MAX_PIXELS) {
      return fail(400, 'bad_image_size', `ابعاد تصویر نامعتبر یا بیش از حد است (حداکثر ${MAX_SIDE}×${MAX_SIDE} پیکسل)`);
    }
    // housekeeping: abandoned uploads (picked in the editor but never saved) are removed, and each tenant has a storage quota
    await x.c.query(
      `DELETE FROM media m WHERE m.created_at < now() - interval '${ORPHAN_AFTER}'
         AND NOT EXISTS (SELECT 1 FROM menu_items i WHERE i.image_id = m.id) AND NOT EXISTS (SELECT 1 FROM menu_branding b WHERE b.logo_id = m.id)`);
    const used = (await x.c.query('SELECT count(*)::int AS n FROM media')).rows[0].n;
    if (used >= MAX_MEDIA_PER_TENANT) return fail(409, 'media_quota', `سقف ${MAX_MEDIA_PER_TENANT} تصویر برای هر رستوران پر شده است؛ تصاویر بی‌استفاده را حذف کنید`);
    // file first, row second: a crash in between leaves an unreferenced file (the garbage collector removes it), never a row without a file
    const id = randomUUID(), key = mediaKey(x.user.tenantId, id);
    await this.store.put(key, bytes);
    await x.c.query(
      'INSERT INTO media (id, tenant_id, kind, content_type, size_bytes, storage_key, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, x.user.tenantId, kind, type, bytes.length, key, x.user.id]);
    return { id, contentType: type, size: bytes.length, width: dim.w, height: dim.h };
  }

  /** Remove the row of an upload nothing references any more. Its file is removed by the garbage collector (media-gc), never inline:
   *  this runs inside a transaction that may still roll back, and a deleted file could not be brought back. */
  async dropIfUnused(x: Pick<Ctx, 'c'>, id: string | null | undefined) {
    if (!id) return;
    await x.c.query(
      `DELETE FROM media m WHERE m.id = $1
         AND NOT EXISTS (SELECT 1 FROM menu_items i WHERE i.image_id = m.id)
         AND NOT EXISTS (SELECT 1 FROM menu_branding b WHERE b.logo_id = m.id)`, [id]);
  }
}
