/** Owner-chosen accent colours must stay readable on both templates: derive safe text/ink colours automatically. */
export const isHex = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s);
const toRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const hex = (c: number[]) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

export function accentVars(accentHex: string, background: string): Record<string, string> {
  const a = toRgb(isHex(accentHex) ? accentHex : '#c9a15a'), bg = toRgb(background);
  // text-safe version of the accent (>= 4.5:1 against the page background): push toward the opposite of the background
  const push = lum(bg) > 0.5 ? [0, 0, 0] : [255, 255, 255];
  let text: number[] = a, t = 0;
  while (contrast(text, bg) < 4.5 && t < 1) { t += 0.05; text = mix(a, push, t); }
  const ink = contrast(a, [255, 255, 255]) >= contrast(a, [20, 16, 12]) ? '#ffffff' : '#14100c'; // readable text ON the accent
  return { '--accent': hex(a), '--accent-rgb': a.join(' '), '--accent-text': hex(text), '--on-accent': ink };
}
