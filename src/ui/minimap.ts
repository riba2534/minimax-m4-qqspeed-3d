import { el } from './dom';

export interface MapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** 把折线归一化进 100×100 的视口（等比、居中），给菜单里的赛道卡片画 SVG 轮廓用 */
export function minimapPath(minimap: number[], bounds: MapBounds): { d: string; start: [number, number] } {
  const n = minimap.length >> 1;
  if (n === 0) return { d: '', start: [50, 50] };
  const w = Math.max(1e-6, bounds.maxX - bounds.minX);
  const h = Math.max(1e-6, bounds.maxZ - bounds.minZ);
  const s = 100 / Math.max(w, h);
  const ox = (100 - w * s) / 2 - bounds.minX * s;
  const oz = (100 - h * s) / 2 - bounds.minZ * s;
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = (minimap[i * 2]! * s + ox).toFixed(2);
    const z = (minimap[i * 2 + 1]! * s + oz).toFixed(2);
    d += i === 0 ? `M${x} ${z}` : `L${x} ${z}`;
  }
  return { d: `${d}Z`, start: [minimap[0]! * s + ox, minimap[1]! * s + oz] };
}

/**
 * 比赛小地图：两层 canvas。
 * 底层只在赛道变化时画一次（赛道轮廓、起跑线），上层每帧只清掉重画几个车位点。
 */
export class Minimap {
  readonly el: HTMLElement;
  private base: HTMLCanvasElement;
  private dots: HTMLCanvasElement;
  private dctx: CanvasRenderingContext2D;
  private px = 0;
  private key = '';
  private line: number[] = [];
  private bounds: MapBounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
  private accent = '#27d7ff';
  private sx = 1;
  private ox = 0;
  private oz = 0;

  constructor() {
    this.base = el('canvas');
    this.dots = el('canvas');
    this.dctx = this.dots.getContext('2d')!;
    this.el = el('div', { class: 'qq-map' }, this.base, this.dots);
  }

  setData(minimap: number[], bounds: MapBounds, accent: string): void {
    const key = `${accent}|${bounds.minX}|${bounds.maxX}|${bounds.minZ}|${bounds.maxZ}|${minimap.length}|${minimap[0]}|${minimap[1]}`;
    if (key === this.key) return;
    this.key = key;
    this.line = minimap;
    this.bounds = bounds;
    this.accent = accent;
    this.paintBase();
  }

  /** 容器尺寸变了之后调用：重设画布分辨率并重画静态层 */
  layout(): void {
    const css = Math.round(this.el.clientWidth);
    if (css <= 0 || css === this.px) return;
    this.px = css;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [this.base, this.dots]) {
      c.width = Math.round(css * dpr);
      c.height = Math.round(css * dpr);
    }
    this.paintBase();
  }

  private project(): void {
    const size = this.px;
    const pad = size * 0.13;
    const b = this.bounds;
    const w = Math.max(1e-6, b.maxX - b.minX);
    const h = Math.max(1e-6, b.maxZ - b.minZ);
    const s = Math.min((size - pad * 2) / w, (size - pad * 2) / h);
    this.sx = s;
    this.ox = (size - w * s) / 2 - b.minX * s;
    this.oz = (size - h * s) / 2 - b.minZ * s;
  }

  private paintBase(): void {
    if (this.px <= 0) return;
    const ctx = this.base.getContext('2d');
    if (!ctx) return;
    const dpr = this.base.width / this.px;
    const size = this.px;
    this.project();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const n = this.line.length >> 1;
    if (n < 2) return;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = this.line[i * 2]! * this.sx + this.ox;
      const y = this.line[i * 2 + 1]! * this.sx + this.oz;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // 描边三次：深色底边 → 主题色 → 细的深色中线，看起来像一条发光的小路
    ctx.strokeStyle = 'rgba(4, 8, 20, 0.92)';
    ctx.lineWidth = size * 0.085;
    ctx.stroke();
    ctx.strokeStyle = this.accent;
    ctx.lineWidth = size * 0.05;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(4, 8, 20, 0.6)';
    ctx.lineWidth = size * 0.014;
    ctx.stroke();
    // 起跑线
    const x0 = this.line[0]! * this.sx + this.ox;
    const y0 = this.line[1]! * this.sx + this.oz;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(4, 8, 20, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x0, y0, size * 0.03, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  /** 每帧：只画车位点。玩家点带呼吸光圈。 */
  draw(cars: { x: number; z: number; isPlayer: boolean; paint: string }[], now: number): void {
    if (this.px <= 0) return;
    const ctx = this.dctx;
    const size = this.px;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.dots.width, this.dots.height);
    const dpr = this.dots.width / size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = size * 0.03;
    let px = 0;
    let py = 0;
    for (const c of cars) {
      if (c.isPlayer) continue;
      const x = c.x * this.sx + this.ox;
      const y = c.z * this.sx + this.oz;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = c.paint;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(4, 8, 20, 0.95)';
      ctx.stroke();
    }
    for (const c of cars) {
      if (!c.isPlayer) continue;
      px = c.x * this.sx + this.ox;
      py = c.z * this.sx + this.oz;
    }
    if (cars.some((c) => c.isPlayer)) {
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
      ctx.beginPath();
      ctx.arc(px, py, r * (1.9 + pulse * 0.7), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.75 - pulse * 0.5).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, r * 1.35, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(4, 8, 20, 0.95)';
      ctx.stroke();
    }
  }
}
