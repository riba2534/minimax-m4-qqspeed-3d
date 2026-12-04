import * as THREE from 'three';

export interface TexOpts {
  repeat?: boolean;
  anisotropy?: number;
}

/** 用 2D canvas 画一张贴图。所有贴图都是程序生成的，不依赖外部图片。 */
export function canvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  opts: TexOpts = {},
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('拿不到 2D canvas 上下文');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (opts.anisotropy) t.anisotropy = opts.anisotropy;
  return t;
}

/** 调亮（amt > 0）或调暗（amt < 0）一个 #rrggbb 颜色，amt 取 -1..1。 */
export function shade(hex: string, amt: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const f = (v: number): number => {
    const x = amt >= 0 ? v + (255 - v) * amt : v * (1 + amt);
    return Math.max(0, Math.min(255, Math.round(x)));
  };
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** 在 canvas 上撒噪点，让纯色有颗粒感。 */
export function speckle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  count: number,
  colors: string[],
  maxSize = 2,
  seed = 1,
): void {
  let s = seed >>> 0 || 1;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)]!;
    const size = 1 + rnd() * (maxSize - 1);
    ctx.fillRect(rnd() * w, rnd() * h, size, size);
  }
}
