/** Browser-side photo pipeline: honour EXIF rotation -> crop -> resize to a fixed target -> WebP (JPEG fallback) -> small file. */
export interface Preset { aspect: number; outW: number; outH: number; round?: boolean; label: string; recommended: string; tips: string[]; maxKb: number; minSourceW: number }

export const ITEM_PHOTO: Preset = {
  aspect: 4 / 3, outW: 1200, outH: 900, label: 'عکس غذا', recommended: '۱۲۰۰×۹۰۰ پیکسل (نسبت ۴:۳، افقی)', maxKb: 320, minSourceW: 900,
  tips: ['از بالا یا زاویهٔ ۴۵ درجه، با نور طبیعی (کنار پنجره) بگیرید', 'غذا را وسط قاب و پس‌زمینه را ساده و تمیز نگه دارید', 'عکس را افقی بگیرید؛ برش خودکار ۴:۳ است'],
};
export const LOGO_PHOTO: Preset = {
  aspect: 1, outW: 512, outH: 512, round: true, label: 'لوگو', recommended: '۵۱۲×۵۱۲ پیکسل (مربع)، ترجیحاً PNG یا WebP با پس‌زمینهٔ شفاف', maxKb: 160, minSourceW: 256,
  tips: ['لوگو را داخل قاب دایره‌ای بگذارید و حاشیهٔ کوچکی باقی بماند', 'فایل اصلی با کیفیت بالا بهتر از اسکرین‌شات است'],
};

export interface Loaded { url: string; width: number; height: number }
/** Decode with EXIF orientation applied (phone photos!) and cap the working size so big photos don't exhaust memory. */
export async function loadForCrop(file: File): Promise<Loaded> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('فقط تصویر JPEG، PNG یا WebP پذیرفته می‌شود');
  if (file.size > 25 * 1024 * 1024) throw new Error('حجم فایل بیش از ۲۵ مگابایت است');
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const keepAlpha = file.type !== 'image/jpeg';
  const blob: Blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('خواندن تصویر ممکن نشد'))), keepAlpha ? 'image/png' : 'image/jpeg', 0.92));
  return { url: URL.createObjectURL(blob), width: bmp.width, height: bmp.height };
}

export interface Area { x: number; y: number; width: number; height: number }
export interface Encoded { blob: Blob; base64: string; preview: string; kb: number; mime: string; outW: number; outH: number }

export async function cropAndEncode(src: string, area: Area, p: Preset): Promise<Encoded> {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('خواندن تصویر ممکن نشد')); i.src = src; });
  const w = Math.min(p.outW, Math.round(area.width)), h = Math.round(w / p.aspect); // never upscale beyond the cropped pixels
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, area.x, area.y, area.width, area.height, 0, 0, w, h);
  // WebP first (smallest); Safari may silently return PNG -> fall back to JPEG. Lower quality until under the size budget.
  let mime = 'image/webp', q = 0.86, blob: Blob | null = null;
  for (let i = 0; i < 6; i++) {
    blob = await new Promise((r) => c.toBlob(r, mime, q));
    if (blob && blob.type !== mime && mime === 'image/webp') { mime = 'image/jpeg'; continue; }
    if (blob && blob.size / 1024 <= p.maxKb) break;
    q -= 0.08;
  }
  if (!blob) throw new Error('فشرده‌سازی تصویر ممکن نشد');
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { blob, base64: btoa(bin), preview: URL.createObjectURL(blob), kb: Math.round(blob.size / 1024), mime: blob.type, outW: w, outH: h };
}
