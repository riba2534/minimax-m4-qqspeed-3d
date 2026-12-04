import * as THREE from 'three';
import { Rng } from '../../../core/rng';
import { canvasTexture, shade, speckle } from '../../../render/textures';
import type { UVRect } from './geo';

/**
 * 场景用到的全部贴图都用 canvas 现画。招牌和广告里的品牌名都是为这条赛道编的，不对应任何现实品牌。
 */

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", "Heiti SC", "Arial Black", sans-serif';

const C = {
  magenta: '#ff2d95',
  cyan: '#22e6ff',
  violet: '#9a6bff',
  yellow: '#ffd23f',
  orange: '#ff7a1a',
  green: '#3dff8a',
  red: '#ff4d4d',
  white: '#f4f6ff',
  pink: '#ff7ad9',
  blue: '#4d8dff',
} as const;

function lighten(hex: string, t: number): string {
  return shade(hex, t);
}

/** 霓虹字：先叠两层带辉光的彩色字，再压一层偏白的字芯 */
function neonText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, font: string, blur = 14): void {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.fillText(text, x, y);
  ctx.shadowBlur = 0;
  ctx.fillStyle = lighten(color, 0.7);
  ctx.fillText(text, x, y);
}

function neonStroke(ctx: CanvasRenderingContext2D, color: string, width: number, blur = 12): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = lighten(color, 0.6);
  ctx.lineWidth = width * 0.45;
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------------ 楼体窗户

export const WINDOW_COLS = 16;
export const WINDOW_ROWS = 16;
/** 一格窗户的尺寸（米）：开间宽、层高 */
export const BAY_W = 1.9;
export const FLOOR_H = 3.4;

interface WindowStyle {
  name: string;
  lit: number;
  colors: string[];
  /** 整层亮起的概率（霓虹楼层） */
  band: number;
}

const WINDOW_STYLES: WindowStyle[] = [
  { name: 'office', lit: 0.38, colors: ['#fff1c9', '#ffe6a8', '#dff3ff', '#e8f0ff', '#cfe6ff', '#ffe9c4'], band: 0.03 },
  { name: 'resi', lit: 0.3, colors: ['#ffc978', '#ffb45e', '#ffe2b0', '#9fd0ff', '#ff9fc6'], band: 0 },
  { name: 'cyber', lit: 0.3, colors: ['#35f0ff', '#ff4fb8', '#8a6bff', '#e8fbff'], band: 0.14 },
  { name: 'amber', lit: 0.5, colors: ['#ffb347', '#ff8c2b', '#ffd27a', '#ffe9b8'], band: 0.05 },
  { name: 'sparse', lit: 0.13, colors: ['#cfe8ff', '#ffe9b8', '#b8fff0'], band: 0 },
];

/** 一种配色画一张 512×512 的窗户贴图：16×16 格，亮的窗是发光格子 */
export function windowTexture(styleIndex: number, seed: number): THREE.CanvasTexture {
  const st = WINDOW_STYLES[styleIndex % WINDOW_STYLES.length]!;
  const rng = new Rng(seed);
  const tex = canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#0b0c16';
    ctx.fillRect(0, 0, w, h);
    const cw = w / WINDOW_COLS;
    const ch = h / WINDOW_ROWS;
    for (let r = 0; r < WINDOW_ROWS; r++) {
      const band = rng.chance(st.band);
      const bandColor = rng.pick(st.colors);
      for (let c = 0; c < WINDOW_COLS; c++) {
        const x = c * cw + cw * 0.13;
        const y = r * ch + ch * 0.2;
        const ww = cw * 0.74;
        const wh = ch * 0.6;
        if (!band && !rng.chance(st.lit)) {
          // 没亮灯的窗：一点玻璃反光
          ctx.fillStyle = rng.chance(0.5) ? '#07080f' : '#0d1020';
          ctx.fillRect(x, y, ww, wh);
          continue;
        }
        const col = band ? bandColor : rng.pick(st.colors);
        const g = ctx.createLinearGradient(0, y, 0, y + wh);
        g.addColorStop(0, col);
        g.addColorStop(1, shade(col, -0.5));
        ctx.globalAlpha = band ? 0.95 : rng.range(0.4, 1);
        ctx.fillStyle = g;
        ctx.fillRect(x, y, ww, wh);
        ctx.globalAlpha = 0.4;
        ctx.fillStyle = '#000';
        if (!band && rng.chance(0.3)) ctx.fillRect(x, y, ww, wh * rng.range(0.2, 0.6)); // 半拉的帘子
        ctx.fillRect(x + ww / 2 - 0.5, y, 1, wh); // 窗棂
        ctx.globalAlpha = 1;
      }
      // 楼层线
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(0, r * ch, w, 2);
    }
  }, { repeat: true, anisotropy: 8 });
  return tex;
}

export const WINDOW_STYLE_COUNT = WINDOW_STYLES.length;

// ------------------------------------------------------------------ 招牌图集

interface SignDef {
  text: string;
  sub?: string;
  color: string;
  color2: string;
}

const H_SIGNS: SignDef[] = [
  { text: '霓虹都市', sub: 'NEON CITY', color: C.magenta, color2: C.cyan },
  { text: '星港便利', sub: 'STARPORT 24H', color: C.cyan, color2: '#b8f6ff' },
  { text: '夜鸮电竞', sub: 'NIGHT OWL ARENA', color: C.violet, color2: C.yellow },
  { text: '伏特猫', sub: 'VOLT CAT ENERGY', color: C.yellow, color2: C.green },
  { text: '月面重工', sub: 'LUNAR WORKS', color: C.blue, color2: '#cfe0ff' },
  { text: '量子茶铺', sub: 'QUANTUM TEA', color: C.green, color2: C.pink },
  { text: '赛博拉面', sub: 'CYBER RAMEN', color: C.red, color2: C.orange },
  { text: '深空电玩', sub: 'DEEP SPACE ARCADE', color: C.magenta, color2: C.cyan },
];

const V_SIGNS: SignDef[] = [
  { text: '零点唱片', color: C.cyan, color2: C.white },
  { text: '像素旅店', color: C.pink, color2: C.white },
  { text: '风暴电台', color: C.yellow, color2: C.orange },
  { text: '磁浮出租', color: C.green, color2: C.white },
  { text: '闪电轮胎', color: C.orange, color2: C.yellow },
  { text: '紫调酒吧', color: C.violet, color2: C.pink },
  { text: '全息影院', color: C.cyan, color2: C.magenta },
  { text: '极速地带', color: C.red, color2: C.yellow },
];

const S_SIGNS: SignDef[] = [
  { text: '漂移', sub: 'DRIFT', color: C.magenta, color2: C.cyan },
  { text: '夜鸮', sub: 'NIGHT OWL', color: C.violet, color2: C.yellow },
  { text: '伏特猫', sub: 'VOLT CAT', color: C.yellow, color2: C.green },
  { text: '拉面', sub: 'RAMEN', color: C.orange, color2: C.red },
];

/** 图集分区（像素）：上半个 8 块横招牌，左下 8 块竖招牌，右下 4 块方形标志 */
const px = (x: number, y: number, w: number, h: number, W: number, H: number): UVRect => {
  const e = 1.5;
  return [(x + e) / W, 1 - (y + h - e) / H, (x + w - e) / W, 1 - (y + e) / H];
};

export const H_SIGN_UV: UVRect[] = H_SIGNS.map((_, i) => px((i % 2) * 512, Math.floor(i / 2) * 128, 512, 128, 1024, 1024));
export const V_SIGN_UV: UVRect[] = V_SIGNS.map((_, i) => px(i * 128, 512, 128, 512, 1024, 1024));
export const S_SIGN_UV: UVRect[] = S_SIGNS.map((_, i) => px(512 + (i % 2) * 256, 512 + Math.floor(i / 2) * 256, 256, 256, 1024, 1024));

function iconBolt(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  const pts: [number, number][] = [
    [0.18, -1],
    [-0.55, 0.14],
    [-0.06, 0.14],
    [-0.22, 1],
    [0.55, -0.22],
    [0.06, -0.22],
    [0.42, -1],
  ];
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(cx + x * s, cy + y * s) : ctx.lineTo(cx + x * s, cy + y * s)));
  ctx.closePath();
  neonStroke(ctx, color, s * 0.09, s * 0.3);
}

function iconBowl(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  ctx.beginPath();
  ctx.arc(cx, cy, s, 0, Math.PI);
  ctx.closePath();
  neonStroke(ctx, color, s * 0.09, s * 0.3);
  ctx.beginPath();
  ctx.moveTo(cx - s * 1.15, cy);
  ctx.lineTo(cx + s * 1.15, cy);
  ctx.stroke();
  for (const dx of [-0.45, 0, 0.45]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * s, cy - s * 0.2);
    ctx.bezierCurveTo(cx + (dx - 0.25) * s, cy - s * 0.6, cx + (dx + 0.25) * s, cy - s * 0.9, cx + dx * s, cy - s * 1.3);
    ctx.stroke();
  }
}

function iconOwl(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string, color2: string): void {
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(cx + sx * s * 0.42, cy - s * 0.05, s * 0.36, 0, Math.PI * 2);
    neonStroke(ctx, color, s * 0.08, s * 0.3);
    ctx.beginPath();
    ctx.arc(cx + sx * s * 0.42, cy - s * 0.05, s * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = color2;
    ctx.shadowColor = color2;
    ctx.shadowBlur = s * 0.3;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(cx + sx * s * 0.2, cy - s * 0.45);
    ctx.lineTo(cx + sx * s * 0.75, cy - s * 0.95);
    ctx.lineTo(cx + sx * s * 0.8, cy - s * 0.3);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.14, cy + s * 0.3);
  ctx.lineTo(cx + s * 0.14, cy + s * 0.3);
  ctx.lineTo(cx, cy + s * 0.62);
  ctx.closePath();
  neonStroke(ctx, color2, s * 0.07, s * 0.25);
}

function iconCan(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string, color2: string): void {
  roundRect(ctx, cx - s * 0.5, cy - s, s, s * 2, s * 0.16);
  neonStroke(ctx, color, s * 0.08, s * 0.3);
  iconBolt(ctx, cx, cy, s * 0.5, color2);
}

export function signAtlas(): THREE.CanvasTexture {
  return canvasTexture(1024, 1024, (ctx) => {
    ctx.fillStyle = '#05060b';
    ctx.fillRect(0, 0, 1024, 1024);
    H_SIGNS.forEach((d, i) => {
      const x = (i % 2) * 512;
      const y = Math.floor(i / 2) * 128;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 512, 128);
      ctx.clip();
      ctx.fillStyle = '#080912';
      ctx.fillRect(x, y, 512, 128);
      roundRect(ctx, x + 10, y + 10, 492, 108, 16);
      neonStroke(ctx, d.color, 5, 14);
      neonText(ctx, d.text, x + 256, y + 52, d.color2, `900 58px ${FONT}`, 18);
      ctx.font = `700 21px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = lighten(d.color, 0.35);
      ctx.shadowColor = d.color;
      ctx.shadowBlur = 8;
      // 英文副标题拉开字距
      const sub = d.sub ?? '';
      const gap = 5;
      const widths = [...sub].map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((a, b) => a + b, 0) + gap * (sub.length - 1);
      let cx = x + 256 - total / 2;
      ctx.textAlign = 'left';
      [...sub].forEach((ch, k) => {
        ctx.fillText(ch, cx, y + 100);
        cx += widths[k]! + gap;
      });
      ctx.restore();
    });
    V_SIGNS.forEach((d, i) => {
      const x = i * 128;
      const y = 512;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 128, 512);
      ctx.clip();
      ctx.fillStyle = '#080912';
      ctx.fillRect(x, y, 128, 512);
      roundRect(ctx, x + 9, y + 9, 110, 494, 14);
      neonStroke(ctx, d.color, 5, 14);
      const chars = [...d.text];
      const step = Math.min(112, 440 / chars.length);
      const top = y + 256 - (step * (chars.length - 1)) / 2;
      chars.forEach((ch, k) => neonText(ctx, ch, x + 64, top + k * step, d.color2, `900 ${Math.round(step * 0.8)}px ${FONT}`, 16));
      ctx.restore();
    });
    S_SIGNS.forEach((d, i) => {
      const x = 512 + (i % 2) * 256;
      const y = 512 + Math.floor(i / 2) * 256;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 256, 256);
      ctx.clip();
      ctx.fillStyle = '#080912';
      ctx.fillRect(x, y, 256, 256);
      roundRect(ctx, x + 10, y + 10, 236, 236, 22);
      neonStroke(ctx, d.color, 6, 16);
      if (i === 0) {
        // 漂移标志：两道甩尾弧线
        for (const k of [0, 1]) {
          ctx.beginPath();
          ctx.moveTo(x + 60 + k * 34, y + 190);
          ctx.bezierCurveTo(x + 60 + k * 34, y + 110, x + 150 + k * 34, y + 150, x + 150 + k * 34, y + 70);
          neonStroke(ctx, k === 0 ? d.color : d.color2, 9, 16);
        }
      } else if (i === 1) iconOwl(ctx, x + 128, y + 112, 56, d.color, d.color2);
      else if (i === 2) iconBolt(ctx, x + 128, y + 104, 60, d.color);
      else iconBowl(ctx, x + 128, y + 124, 54, d.color);
      neonText(ctx, d.text, x + 128, y + 208, d.color2, `900 34px ${FONT}`, 12);
      ctx.restore();
    });
  }, { anisotropy: 8 });
}

// ------------------------------------------------------------------ 全息广告

export const HOLO_UV: UVRect[] = [0, 1, 2, 3].map((i) => px((i % 2) * 512, Math.floor(i / 2) * 256, 512, 256, 1024, 512));

/** 全息广告牌：黑底加色混合，内容是扫描线风格的品牌广告 */
export function holoAtlas(seed: number): THREE.CanvasTexture {
  const rng = new Rng(seed);
  return canvasTexture(1024, 512, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 512;
      const y = Math.floor(i / 2) * 256;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 512, 256);
      ctx.clip();
      // 底：很淡的渐变光
      const g = ctx.createLinearGradient(x, y, x, y + 256);
      g.addColorStop(0, 'rgba(40,120,160,0.20)');
      g.addColorStop(1, 'rgba(120,40,140,0.10)');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, 512, 256);
      // 角标
      ctx.strokeStyle = i % 2 === 0 ? C.cyan : C.magenta;
      ctx.lineWidth = 4;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 10;
      const m = 14;
      const L = 46;
      for (const [cx, cy, sx, sy] of [
        [x + m, y + m, 1, 1],
        [x + 512 - m, y + m, -1, 1],
        [x + m, y + 256 - m, 1, -1],
        [x + 512 - m, y + 256 - m, -1, -1],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * L, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + sy * L);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      if (i === 0) {
        neonText(ctx, '霓虹都市', x + 256, y + 96, C.cyan, `900 92px ${FONT}`, 26);
        neonText(ctx, 'N E O N   C I T Y', x + 256, y + 172, C.magenta, `900 34px ${FONT}`, 16);
        // 天际线线稿
        ctx.strokeStyle = C.magenta;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = C.magenta;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        let bx = x + 60;
        while (bx < x + 452) {
          const bw = rng.range(10, 26);
          const bh = rng.range(10, 46);
          ctx.rect(bx, y + 232 - bh, bw, bh);
          bx += bw + rng.range(1, 5);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else if (i === 1) {
        iconCan(ctx, x + 100, y + 128, 66, C.yellow, C.green);
        neonText(ctx, '伏特猫', x + 316, y + 92, C.yellow, `900 84px ${FONT}`, 24);
        neonText(ctx, 'VOLT CAT 能量饮料', x + 316, y + 162, C.green, `800 30px ${FONT}`, 12);
        neonText(ctx, '一 口 满 电', x + 316, y + 210, C.white, `800 26px ${FONT}`, 10);
      } else if (i === 2) {
        iconOwl(ctx, x + 104, y + 122, 60, C.violet, C.yellow);
        neonText(ctx, '夜鸮电竞', x + 318, y + 92, C.violet, `900 80px ${FONT}`, 24);
        neonText(ctx, 'NIGHT OWL ARENA', x + 318, y + 162, C.yellow, `800 30px ${FONT}`, 12);
        neonText(ctx, '今 晚 开 赛', x + 318, y + 210, C.white, `800 26px ${FONT}`, 10);
      } else {
        iconBowl(ctx, x + 104, y + 150, 56, C.orange);
        neonText(ctx, '赛博拉面', x + 318, y + 92, C.red, `900 80px ${FONT}`, 24);
        neonText(ctx, 'CYBER RAMEN · 24H', x + 318, y + 162, C.orange, `800 30px ${FONT}`, 12);
        neonText(ctx, '深 夜 也 营 业', x + 318, y + 210, C.white, `800 26px ${FONT}`, 10);
      }
      // 扫描线
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      for (let sy = y; sy < y + 256; sy += 4) ctx.fillRect(x, sy, 512, 1.4);
      ctx.restore();
    }
  }, { anisotropy: 8 });
}

// ------------------------------------------------------------------ 底商

/** 沿街底商：一条 35 m 长、4.4 m 高的店面带，上下两排各 4 个铺面 */
export const SHOP_TILE_M = 35.2;

export function shopTexture(seed: number): THREE.CanvasTexture {
  const rng = new Rng(seed);
  const tex = canvasTexture(1024, 256, (ctx) => {
    ctx.fillStyle = '#05060b';
    ctx.fillRect(0, 0, 1024, 256);
    const glows = ['#ffd9a0', '#9ff3ff', '#ffb0e0', '#c9ffd9', '#ffe9b8', '#b9c8ff', '#ffc9a0', '#d8c8ff'];
    const accents = [C.cyan, C.magenta, C.yellow, C.green, C.orange, C.violet, C.pink, C.blue];
    const names = ['星港便利', '量子茶铺', '像素旅店', '零点唱片', '紫调酒吧', '全息影院', '赛博拉面', '夜鸮电竞'];
    const goods = ['#ff4d6d', '#ffd23f', '#3dff8a', '#22e6ff', '#ff7a1a', '#9a6bff', '#ffffff'];
    for (let i = 0; i < 8; i++) {
      const x = (i % 4) * 256;
      const y = Math.floor(i / 4) * 128;
      const glow = glows[i]!;
      const accent = accents[i]!;
      // 门头
      ctx.fillStyle = shade(accent, -0.6);
      ctx.fillRect(x + 8, y + 6, 240, 30);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 8;
      ctx.strokeRect(x + 9, y + 7, 238, 28);
      ctx.shadowBlur = 0;
      ctx.fillStyle = lighten(accent, 0.7);
      ctx.font = `900 19px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(names[i]!, x + 128, y + 22);
      // 橱窗：上亮下暗，货架上摆着商品
      const g = ctx.createLinearGradient(0, y + 42, 0, y + 122);
      g.addColorStop(0, shade(glow, -0.12));
      g.addColorStop(1, shade(glow, -0.8));
      ctx.fillStyle = g;
      ctx.fillRect(x + 10, y + 42, 236, 80);
      for (let r = 0; r < 3; r++) {
        const sy = y + 58 + r * 21;
        ctx.fillStyle = 'rgba(8,8,16,0.7)';
        ctx.fillRect(x + 12, sy + 13, 232, 3);
        for (let k = 0; k < 13; k++) {
          if (rng.chance(0.25)) continue;
          ctx.fillStyle = rng.pick(goods);
          ctx.globalAlpha = rng.range(0.55, 1);
          const gh = rng.range(6, 12);
          ctx.fillRect(x + 16 + k * 17 + rng.range(0, 4), sy + 13 - gh, rng.range(5, 10), gh);
        }
        ctx.globalAlpha = 1;
      }
      // 门和窗框
      ctx.fillStyle = '#05060b';
      ctx.fillRect(x + 10, y + 42, 236, 3);
      for (const fx of [86, 168]) ctx.fillRect(x + fx, y + 42, 4, 80);
      ctx.fillStyle = 'rgba(5,6,11,0.8)';
      ctx.fillRect(x + 92, y + 62, 74, 60);
      ctx.fillStyle = shade(glow, -0.35);
      ctx.fillRect(x + 98, y + 68, 62, 54);
      // 橱窗灯带
      ctx.fillStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 10;
      ctx.fillRect(x + 10, y + 122, 236, 3);
      ctx.shadowBlur = 0;
    }
  }, { repeat: true, anisotropy: 8 });
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** 远景天际线用的窗户贴图：格子大、亮窗少，远处看是成簇的灯火而不是噪点 */
export function skylineTexture(seed: number): THREE.CanvasTexture {
  const rng = new Rng(seed);
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#0b0c16';
    ctx.fillRect(0, 0, w, h);
    const cw = w / 8;
    const ch = h / 8;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (!rng.chance(0.2)) continue;
        ctx.globalAlpha = rng.range(0.3, 0.85);
        ctx.fillStyle = rng.pick(['#fff1c9', '#ffe6a8', '#dff3ff', '#35f0ff', '#ff4fb8', '#ffb347']);
        ctx.fillRect(c * cw + 2, r * ch + 3, cw - 4, ch - 6);
      }
    }
    ctx.globalAlpha = 1;
  }, { repeat: true, anisotropy: 4 });
}

// ------------------------------------------------------------------ 地面 / 人行道

/** 城市地面：暗色街区网格 + 街边零星灯火 */
export function groundTexture(seed: number): THREE.CanvasTexture {
  const rng = new Rng(seed);
  return canvasTexture(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#0a0b11';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 5000, ['#0e1018', '#08090e', '#10121b'], 3, 9);
    const cell = 256;
    ctx.fillStyle = '#12141d';
    for (let k = 0; k <= 4; k++) {
      ctx.fillRect(k * cell - 11, 0, 22, h);
      ctx.fillRect(0, k * cell - 11, w, 22);
    }
    // 街灯：沿街的小光点
    for (let k = 0; k < 4; k++) {
      for (let t = 16; t < w; t += 32) {
        for (const along of [0, 1]) {
          const col = rng.pick(['#ffcf8a', '#ffdcae', '#9fe8ff', '#ff9ad0']);
          ctx.globalAlpha = rng.range(0.25, 0.8);
          ctx.fillStyle = col;
          if (along === 0) ctx.fillRect(k * cell - 1.5, t, 3, 3);
          else ctx.fillRect(t, k * cell - 1.5, 3, 3);
        }
      }
    }
    ctx.globalAlpha = 1;
  }, { repeat: true, anisotropy: 8 });
}

export function sidewalkTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#252733';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 1500, ['#2c2e3c', '#1d1f29', '#30323f'], 3, 5);
    ctx.fillStyle = '#14151c';
    for (let k = 0; k <= 4; k++) {
      ctx.fillRect((k * w) / 4 - 1, 0, 2, h);
      ctx.fillRect(0, (k * h) / 4 - 1, w, 2);
    }
    // 盲道
    ctx.fillStyle = '#3a3320';
    ctx.fillRect(w * 0.44, 0, w * 0.12, h);
  }, { repeat: true, anisotropy: 8 });
}

// ------------------------------------------------------------------ 光斑 / 路面箭头 / 导向牌

/** 柔光圆斑（加色混合用）：中心白、边缘黑 */
export function glowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.2, '#b8b8b8');
    g.addColorStop(0.45, '#585858');
    g.addColorStop(0.7, '#1c1c1c');
    g.addColorStop(1, '#000000');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

/** 路面方向箭头（加色混合用），画布上方 = 前进方向 */
export function arrowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.06);
    ctx.lineTo(w * 0.92, h * 0.46);
    ctx.lineTo(w * 0.64, h * 0.46);
    ctx.lineTo(w * 0.64, h * 0.94);
    ctx.lineTo(w * 0.36, h * 0.94);
    ctx.lineTo(w * 0.36, h * 0.46);
    ctx.lineTo(w * 0.08, h * 0.46);
    ctx.closePath();
    ctx.fill();
    ctx.fill();
  }, { anisotropy: 8 });
}

/** 弯道外侧的流光导向牌：箭头沿前进方向排布，滚动贴图形成流水效果 */
export function chevronTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#07080e';
    ctx.fillRect(0, 0, w, h);
    for (let k = 0; k < 2; k++) {
      const x = k * 128;
      ctx.beginPath();
      ctx.moveTo(x + 14, h * 0.1);
      ctx.lineTo(x + 62, h * 0.1);
      ctx.lineTo(x + 110, h * 0.5);
      ctx.lineTo(x + 62, h * 0.9);
      ctx.lineTo(x + 14, h * 0.9);
      ctx.lineTo(x + 62, h * 0.5);
      ctx.closePath();
      ctx.shadowColor = '#ffb300';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ffc21a';
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.moveTo(x + 34, h * 0.3);
      ctx.lineTo(x + 62, h * 0.3);
      ctx.lineTo(x + 88, h * 0.5);
      ctx.lineTo(x + 62, h * 0.7);
      ctx.lineTo(x + 34, h * 0.7);
      ctx.lineTo(x + 60, h * 0.5);
      ctx.closePath();
      ctx.fill();
    }
  }, { repeat: true, anisotropy: 8 });
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ------------------------------------------------------------------ 隧道 / 售货机

export function tunnelTexture(seed: number): THREE.CanvasTexture {
  const rng = new Rng(seed);
  return canvasTexture(256, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#1c1f29');
    g.addColorStop(0.55, '#2b2f3c');
    g.addColorStop(1, '#20232d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 1400, ['#343846', '#1a1c25', '#2a2d39'], 3, 7);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    for (let k = 0; k <= 2; k++) ctx.fillRect((k * w) / 2 - 1, 0, 3, h);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let k = 0; k <= 2; k++) ctx.fillRect((k * w) / 2 + 2, 0, 1, h);
    // 检修槽和线缆
    ctx.fillStyle = '#12141b';
    ctx.fillRect(0, h * 0.62, w, 7);
    ctx.fillStyle = '#3b3f4d';
    ctx.fillRect(0, h * 0.3, w, 4);
    // 反光警示块
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = rng.chance(0.5) ? '#d8a020' : '#30333f';
      ctx.fillRect(k * 64 + 8, h * 0.82, 48, 10);
    }
  }, { repeat: true, anisotropy: 8 });
}

export function vendingTexture(): THREE.CanvasTexture {
  return canvasTexture(64, 128, (ctx, w, h) => {
    ctx.fillStyle = '#0a0c14';
    ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 8, 0, 84);
    g.addColorStop(0, '#e9fbff');
    g.addColorStop(1, '#7fd6ff');
    ctx.fillStyle = g;
    ctx.fillRect(6, 8, 52, 76);
    const cols = ['#ff4d6d', '#ffd23f', '#3dff8a', '#ff7a1a', '#9a6bff', '#22e6ff'];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        ctx.fillStyle = cols[(r * 2 + c) % cols.length]!;
        ctx.fillRect(9 + c * 10, 12 + r * 18, 7, 13);
      }
      ctx.fillStyle = 'rgba(10,12,20,0.7)';
      ctx.fillRect(6, 28 + r * 18, 52, 3);
    }
    ctx.fillStyle = '#ff2d95';
    ctx.shadowColor = '#ff2d95';
    ctx.shadowBlur = 6;
    ctx.fillRect(6, 92, 52, 12);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#05060b';
    ctx.fillRect(14, 110, 36, 12);
  });
}
