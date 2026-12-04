import * as THREE from 'three';

/**
 * 粒子图集：4×2 格，每格 128 像素，只用 alpha 通道（颜色由粒子自己带）。
 * 所有图形都画在格子内部、四周留白，这样开 mipmap 也不会串格。
 */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 2;
const CELL = 128;

/** 图集里的图形编号 */
export const FRAME = {
  /** 柔和的烟团 */
  puff: 0,
  /** 中心很亮的圆点：火花、火焰、闪光 */
  glow: 1,
  /** 沿 U 方向拉长的光条：火花拖尾、速度线、电弧 */
  streak: 2,
  /** 细圆环：冲击波 */
  ring: 3,
  /** 五角星：眩晕、拾取闪光 */
  star: 4,
  /** 十字星芒 */
  flare: 5,
  /** 另一种形状的烟团 */
  puff2: 6,
  /** 实心小方片：礼花纸屑 */
  shard: 7,
} as const;

function blob(g: CanvasRenderingContext2D, x: number, y: number, r: number, a: number): void {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  // 高斯式的衰减：中间实、边缘很早就淡下去，叠在一起才像烟而不是一个个圆盘
  grad.addColorStop(0, `rgba(255,255,255,${a})`);
  grad.addColorStop(0.25, `rgba(255,255,255,${a * 0.78})`);
  grad.addColorStop(0.5, `rgba(255,255,255,${a * 0.4})`);
  grad.addColorStop(0.75, `rgba(255,255,255,${a * 0.12})`);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function starPath(g: CanvasRenderingContext2D, points: number, rOuter: number, rInner: number): void {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

export function makeAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = ATLAS_COLS * CELL;
  c.height = ATLAS_ROWS * CELL;
  const g = c.getContext('2d');
  if (!g) throw new Error('拿不到 2D canvas 上下文');
  const R = CELL / 2;

  const cell = (i: number, draw: () => void): void => {
    g.save();
    g.translate((i % ATLAS_COLS) * CELL + R, Math.floor(i / ATLAS_COLS) * CELL + R);
    draw();
    g.restore();
  };

  // 0 烟团：几个软圆叠出不规则的团块
  cell(FRAME.puff, () => {
    blob(g, 0, 0, R * 0.86, 0.8);
    blob(g, -R * 0.3, R * 0.12, R * 0.5, 0.6);
    blob(g, R * 0.32, -R * 0.14, R * 0.46, 0.6);
    blob(g, R * 0.06, R * 0.34, R * 0.42, 0.5);
    blob(g, -R * 0.12, -R * 0.34, R * 0.42, 0.5);
  });

  // 1 亮核圆点
  cell(FRAME.glow, () => {
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, R * 0.92);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.16, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.32)');
    grad.addColorStop(0.75, 'rgba(255,255,255,0.07)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(-R, -R, CELL, CELL);
  });

  // 2 光条：把圆压扁成椭圆，再叠一条更细更亮的芯
  cell(FRAME.streak, () => {
    g.save();
    g.scale(1, 0.2);
    blob(g, 0, 0, R * 0.94, 0.75);
    g.restore();
    g.save();
    g.scale(1, 0.07);
    blob(g, 0, 0, R * 0.8, 1);
    g.restore();
  });

  // 3 圆环
  cell(FRAME.ring, () => {
    // 圆环连同外发光都要收在格子里面（半径 < 0.88R），否则贴片四边会露出一圈矩形
    g.shadowColor = 'rgba(255,255,255,0.9)';
    g.shadowBlur = 7;
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, R * 0.66, 0, Math.PI * 2);
    g.stroke();
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 12;
    g.beginPath();
    g.arc(0, 0, R * 0.66, 0, Math.PI * 2);
    g.stroke();
  });

  // 4 五角星
  cell(FRAME.star, () => {
    blob(g, 0, 0, R * 0.9, 0.45);
    g.fillStyle = 'rgba(255,255,255,1)';
    starPath(g, 5, R * 0.72, R * 0.32);
    g.fill();
  });

  // 5 十字星芒
  cell(FRAME.flare, () => {
    blob(g, 0, 0, R * 0.5, 0.9);
    for (const [sx, sy] of [
      [1, 0.09],
      [0.09, 1],
    ] as const) {
      g.save();
      g.scale(sx, sy);
      blob(g, 0, 0, R * 0.94, 1);
      g.restore();
    }
  });

  // 6 另一种烟团
  cell(FRAME.puff2, () => {
    blob(g, 0, 0, R * 0.82, 0.75);
    blob(g, R * 0.26, R * 0.24, R * 0.5, 0.6);
    blob(g, -R * 0.34, -R * 0.08, R * 0.46, 0.6);
    blob(g, -R * 0.04, -R * 0.36, R * 0.4, 0.5);
    blob(g, R * 0.1, R * 0.02, R * 0.5, 0.45);
  });

  // 7 小方片
  cell(FRAME.shard, () => {
    const w = R * 0.9;
    const h = R * 0.5;
    g.fillStyle = 'rgba(255,255,255,0.82)';
    g.fillRect(-w, -h, w * 2, h * 2);
    g.fillStyle = 'rgba(255,255,255,1)';
    g.fillRect(-w, -h, w * 2, h * 0.7);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  // 斜着看的贴地贴片靠各向异性过滤才不会糊成一团
  tex.anisotropy = 8;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
