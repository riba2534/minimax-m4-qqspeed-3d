import * as THREE from 'three';
import type { Track, TrackFrame } from '../../../sim/track';
import type { Quality } from '../../../sim/types';
import { STACK } from '../layout';
import { THEME } from '../theme';
import { TrackIndex, axis2, chunkGrid, clamp, fbm, hash2, lerp, smoothstep, type Kit, type Nearest } from './util';

/**
 * 地形：整条赛道在一座小岛上。高度场 = 解析的「岛」+ 贴着赛道走廊的修正。
 *
 * 岛由三条线定义：
 *   COAST 海岸线（闭合）——离它越远越高：海滩 → 滨海平地 → 悬崖 → 台地；
 *   RIM   台地边缘（闭合，带悬崖宽度）——台地外面是悬崖过渡带；
 *   再叠加岬角山脊、发卡群梯田、东侧礁岩丘、北边的火山。
 * 赛道走廊：离中心线半宽 + 2.5 m 以内压平到路面下 0.7 m，再按高差大小过渡回自然地形，
 * 所以路永远是「贴地」而不是悬空。隧道段不压平，山脊从上面盖过去。
 */

type Poly = number[];

// [x, z, 悬崖宽度]
const COAST: Poly = [
  -840, 150, 0, -760, 250, 0, -640, 300, 0, -560, 318, 0, -470, 322, 0, -435, 340, 0, -425, 400, 0, -395, 445, 0,
  -355, 450, 0, -315, 420, 0, -290, 365, 0, -270, 342, 0, -150, 340, 0, 0, 340, 0, 170, 340, 0, 290, 322, 0,
  400, 262, 0, 500, 160, 0, 570, 0, 0, 600, -180, 0, 580, -400, 0, 490, -600, 0, 330, -770, 0, 120, -880, 0,
  -150, -920, 0, -430, -880, 0, -650, -760, 0, -800, -580, 0, -890, -340, 0, -920, -100, 0, -900, 60, 0,
];

const RIM: Poly = [
  -720, 40, 120, -600, 30, 110, -440, 45, 100, -300, 50, 90, -150, 150, 55, 0, 150, 55, 25, 50, 60, 175, 50, 80,
  300, 20, 110, 430, -90, 130, 500, -260, 140, 470, -470, 140, 340, -640, 150, 130, -760, 150, -150, -800, 150,
  -420, -760, 150, -640, -640, 150, -780, -460, 140, -840, -240, 130, -820, -60, 120, -760, 30, 120,
];

/** 岬角：隧道从它底下穿过去，山脊中心在隧道中点 */
export const HEADLAND = { x: -360, topHalf: 55, baseHalf: 95, height: 16.5, tipZ: 448 } as const;
/** 发卡群东边的礁岩丘 */
const KNOLL = { x: 285, z: 185, r: 100, h: 30 } as const;
/** 北边的火山 */
const PEAK = { x: -150, z: -430, r: 340, h: 175 } as const;
/** 小镇范围（铺地） */
export const TOWN = { x0: -282, x1: 16, z0: 222, z1: 300 } as const;

const polyOut = { sd: 0, w: 0 };

/** 到闭合多边形的带符号距离（内部为正），并带回最近那条边的宽度属性 */
function polyDist(poly: Poly, x: number, z: number): void {
  let best = Infinity;
  let bw = 0;
  let inside = false;
  const n = poly.length / 3;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[j * 3]!;
    const az = poly[j * 3 + 1]!;
    const bx = poly[i * 3]!;
    const bz = poly[i * 3 + 1]!;
    const ex = bx - ax;
    const ez = bz - az;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    const dx = x - (ax + ex * t);
    const dz = z - (az + ez * t);
    const d2 = dx * dx + dz * dz;
    if (d2 < best) {
      best = d2;
      bw = lerp(poly[j * 3 + 2]!, poly[i * 3 + 2]!, t);
    }
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * ex) inside = !inside;
  }
  const d = Math.sqrt(best);
  polyOut.sd = inside ? d : -d;
  polyOut.w = bw;
}

/** 发卡群第 k 条腿在 x 处的高度（腿的端点之外取端点值） */
function legY(k: number, x: number): number {
  const t = clamp((x - STACK.westX) / (STACK.eastX - STACK.westX), 0, 1);
  const top = 20.5 - k * 4;
  // 偶数腿向西（西端低），奇数腿向东（东端低）
  return k === 4 ? 4 + 0.5 * t : top - 4 * (k % 2 === 0 ? 1 - t : t);
}

/** 发卡群的梯田：每条腿一级，腿与腿之间是一道陡坎 */
function terrace(x: number, z: number): number {
  const zs = STACK.legZ;
  if (z <= zs[0]!) return lerp(legY(0, x) - 0.7, 21.5, smoothstep(zs[0]! - 13, zs[0]! - 34, z));
  for (let k = 0; k < 4; k++) {
    // 腿间 56 m：两头各留一截平台，中间 9 m 是陡坎
    if (z < zs[k + 1]!) return lerp(legY(k, x), legY(k + 1, x), smoothstep(zs[k]! + 23.5, zs[k + 1]! - 23.5, z)) - 0.7;
  }
  return legY(4, x) - 0.7;
}

export interface LandInfo {
  h: number;
  /** 离海岸线的距离，陆地为正 */
  u: number;
  /** 0..1，1 = 台地 */
  rim: number;
  /** 0..1，小镇铺地 */
  town: number;
  /** 0..1，火山 */
  peak: number;
  /** 0..1，发卡群梯田 */
  stack: number;
}

const land: LandInfo = { h: 0, u: 0, rim: 0, town: 0, peak: 0, stack: 0 };

/** 自然地形（不含赛道走廊）。结果写进 out（默认写进模块级的 land）。 */
export function landInfo(x: number, z: number, out: LandInfo = land): LandInfo {
  polyDist(COAST, x, z);
  const u = polyOut.sd;
  polyDist(RIM, x, z);
  const v = polyOut.sd;
  const w = polyOut.w;

  // 滨海低地：海床 → 海滩 → 平地
  let low: number;
  if (u < 0) low = Math.max(-8, u * 0.06);
  else if (u < 26) low = u * 0.1;
  else low = 2.6 + (u - 26) * 0.012;
  // 西边小海湾后面是上坡，赛道从海边一路爬回台地
  const west = smoothstep(-430, -470, x) * (1 - smoothstep(-640, -760, x));
  if (west > 0 && u > 0) low += west * (9.5 * smoothstep(20, 110, u) + 5 * smoothstep(110, 250, u));

  // 岬角山脊和礁岩丘：靠海一侧收进海里，避免在海岸线上出现台阶
  const shore = smoothstep(0, 25, u);
  const ridge = 1 - smoothstep(HEADLAND.topHalf, HEADLAND.baseHalf, Math.abs(x - HEADLAND.x));
  if (ridge > 0) {
    // 公路穿过的地方是一个鞍部：洞顶只比拱顶高 1.6 m 左右，洞门墙才不至于太高
    const saddle = 1 - 0.4 * (1 - smoothstep(20, 60, Math.abs(z - STACK.legZ[4])));
    low += HEADLAND.height * ridge * saddle * (1 - smoothstep(395, HEADLAND.tipZ, z)) * shore;
  }
  const kq = Math.hypot(x - KNOLL.x, z - KNOLL.z) / KNOLL.r;
  if (kq < 1) low += KNOLL.h * (1 - smoothstep(0.15, 1, kq)) * (0.8 + 0.4 * fbm(x * 0.035, z * 0.035, 3)) * smoothstep(0, 30, u);

  // 台地 + 火山
  let plateau = 21.5 - 4.5 * smoothstep(-420, -520, x) + (fbm(x * 0.011 + 40, z * 0.011, 3) - 0.5) * 1.6;
  const mq = Math.hypot(x - PEAK.x, z - PEAK.z) / PEAK.r;
  let peak = 0;
  if (mq < 1) {
    const m = Math.pow(1 - mq, 1.5);
    peak = smoothstep(0, 0.25, m);
    plateau += PEAK.h * m * (0.86 + 0.28 * fbm(x * 0.012, z * 0.012, 4)) - 24 * (1 - smoothstep(0.02, 0.11, mq));
  }

  const rim = smoothstep(-w, 0, v);
  let h = lerp(low, plateau, rim);

  // 发卡群：梯田取代自然地形
  const stack = smoothstep(-5, 20, x) * (1 - smoothstep(175, 200, x)) * (1 - smoothstep(318, 326, z));
  if (stack > 0) h = lerp(h, terrace(x, z), stack);

  out.h = h;
  out.u = u;
  out.rim = rim;
  out.town = smoothstep(TOWN.x0 - 12, TOWN.x0 + 6, x) * (1 - smoothstep(TOWN.x1 - 6, TOWN.x1 + 12, x)) * smoothstep(TOWN.z0 - 8, TOWN.z0 + 8, z) * (1 - smoothstep(TOWN.z1, TOWN.z1 + 6, z));
  out.peak = peak;
  out.stack = stack;
  return out;
}

/**
 * 赛道走廊的修正：离中心线半宽 + flat 以内压平到路面下 0.7 m，
 * 再按高差大小过渡回自然地形，所以路永远是「贴地」而不是悬空。
 * 隧道下面也照常压平（高度场没法在同一个位置既在路下又在拱顶上），
 * 拱顶上面的山体由单独的「洞顶」片盖住，见 buildTerrain。
 */
const near: Nearest = { dist: Infinity, s: 0, d: 0, y: 0, hw: 0 };
const info: LandInfo = { h: 0, u: 0, rim: 0, town: 0, peak: 0, stack: 0 };

function corridor(x: number, z: number, base: number, index: TrackIndex, flat: number): number {
  index.nearest(x, z, near);
  if (near.dist === Infinity) return base;
  const road = near.y - 0.7;
  const c = near.dist - near.hw;
  if (c <= flat) return road;
  const width = clamp(0.7 * Math.abs(base - road) + 3, 5, 26);
  return lerp(road, base, smoothstep(flat, flat + width, c));
}

/** 走廊平区的宽度：从护栏外沿再留一格网格，边坡才不会翻过护栏 */
export const flatZone = (step: number): number => step + 1.1;

const lin = (hex: number): THREE.Color => new THREE.Color(hex);
const C = {
  sandDry: lin(0xd9bb8c),
  sandWet: lin(0x9c8062),
  seabed: lin(0x5d8a86),
  grassA: lin(0x6c7d42),
  grassB: lin(0x8f9150),
  grassC: lin(0x56693a),
  rockA: lin(0x8f7a69),
  rockB: lin(0x6b5c53),
  rockC: lin(0xa88f78),
  peak: lin(0x5b4640),
  paved: lin(0x9a8d82),
  // 落日下平面本来就只吃到很少的直射光，影子里主要变冷而不是变黑
  shade: new THREE.Color().setRGB(0.5, 0.58, 0.86),
};

function mix3(out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number): THREE.Color {
  return out.setRGB(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t));
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();

/** 地表颜色：按坡度、海岸距离、分区上色，再乘上烘焙的落日长影 */
function surfaceColor(x: number, z: number, h: number, u: number, up: number, town: number, peak: number, shadow: number): THREE.Color {
  const n1 = fbm(x * 0.05, z * 0.05, 3);
  const n2 = fbm(x * 0.21 + 9, z * 0.21, 2);
  if (u < 0) {
    mix3(_c, C.sandWet, C.seabed, smoothstep(0, -5, u));
  } else if (u < 30 && h < 3.4) {
    mix3(_c, C.sandWet, C.sandDry, smoothstep(1.5, 9, u) * (0.85 + 0.15 * n2));
  } else {
    // 草：三种绿按噪声混
    mix3(_c, C.grassA, C.grassB, smoothstep(0.35, 0.7, n1));
    mix3(_c, _c, C.grassC, smoothstep(0.55, 0.8, n2) * 0.6);
    // 陡坡露岩，岩层带一点噪声条纹
    const rock = smoothstep(0.965, 0.87, up + (n2 - 0.5) * 0.08);
    mix3(_c2, C.rockA, C.rockB, smoothstep(0.3, 0.7, n1));
    mix3(_c2, _c2, C.rockC, smoothstep(0.55, 0.9, fbm(h * 0.35 + x * 0.02, z * 0.02, 2)) * 0.6);
    mix3(_c, _c, _c2, rock);
    // 火山：越高越偏暗红的岩
    mix3(_c, _c, C.peak, peak * 0.75);
    // 小镇铺地
    mix3(_c, _c, C.paved, town * smoothstep(0.9, 0.97, up));
  }
  return _c.setRGB(lerp(_c.r, _c.r * C.shade.r, shadow * 0.8), lerp(_c.g, _c.g * C.shade.g, shadow * 0.8), lerp(_c.b, _c.b * C.shade.b, shadow * 0.8));
}

function detailTexture(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const tile = (x: number, y: number, period: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const h = (a: number, b: number): number => hash2(((a % period) + period) % period, ((b % period) + period) % period + period * 7);
    return lerp(lerp(h(ix, iy), h(ix + 1, iy), sx), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), sx), sy);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = 0.5 * tile(x / 32, y / 32, 8) + 0.3 * tile(x / 8, y / 8, 32) + 0.2 * hash2(x, y);
      const v = Math.round(lerp(200, 255, n));
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 洞顶片：盖在隧道走廊上方的那块自然山体 */
export interface Roof {
  s0: number;
  s1: number;
  /** 横向半宽（盖住走廊平区和两侧边坡） */
  half: number;
  /** 横向分几段 */
  cols: number;
  /** 最外一列下沉到这个深度，藏进高度场里，接缝处不闪 */
  edgeDip: number;
}

export interface Terrain {
  /** 网格上双线性插值的地表高度（给物件落位用） */
  sample(x: number, z: number): number;
  /** 0..1：这里的地面是否落在别处地形的阴影里（烘焙的落日长影） */
  shadowAt(x: number, z: number): number;
  /** 海面着色器用的陆地高度图：R 通道 = (h + 8) / 16 */
  landTex: THREE.DataTexture;
  landRect: { x0: number; z0: number; w: number; d: number };
  roof: Roof | null;
  /** 洞顶片在弧长 s、横向偏移 d 处的顶面高度（洞门墙的顶边要和它对齐） */
  roofTop(s: number, d: number): number;
}

const makeFrame = (): TrackFrame => ({ s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 });

export function buildTerrain(track: Track, index: TrackIndex, quality: Quality, kit: Kit): Terrain {
  const step = quality === 'low' ? 5 : 3.5;
  const island = quality === 'low' ? 12 : 8;
  // 远处如果一上来就放粗，岛边缘的影子和颜色会成块
  const xs = axis2(-620, 260, step, -960, 660, island, 3200, 1.2);
  const zs = axis2(-120, 400, step, -960, 480, island, 3200, 1.2);
  const nx = xs.length;
  const nz = zs.length;
  const flat = flatZone(step);
  const H = new Float32Array(nx * nz);
  const U = new Float32Array(nx * nz);
  const TOWN = new Float32Array(nx * nz);
  const PEAK = new Float32Array(nx * nz);
  const fr = makeFrame();

  // ---- 洞顶片的范围：盖住走廊平区 + 边坡
  const tunnel = track.features.find((f) => f.type === 'tunnel');
  let roof: Roof | null = null;
  if (tunnel && tunnel.type === 'tunnel') {
    track.frameAt((tunnel.s0 + tunnel.s1) / 2, fr);
    const cut = clamp(0.7 * Math.abs(landInfo(fr.x, fr.z, info).h - (fr.y - 0.7)) + 3, 5, 26);
    roof = { s0: tunnel.s0 - 1.5, s1: tunnel.s1 + 1.5, half: fr.hw + flat + cut + 2, cols: 16, edgeDip: 1.5 };
  }
  // 洞顶片的包围盒。阴影烘焙要对几十万个点判断「在不在洞顶上」，
  // 先用包围盒挡掉绝大多数，剩下的才值得做一次赛道投影。
  const proj = { idx: 0, s: 0, d: 0 };
  let roofBox = { x0: 0, x1: 0, z0: 0, z1: 0 };
  if (roof) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const s of [roof.s0, roof.s1]) {
      for (const d of [-roof.half, roof.half]) {
        track.frameAt(s, fr);
        const x = fr.x + fr.rx * d;
        const z = fr.z + fr.rz * d;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      }
    }
    roofBox = { x0, x1, z0, z1 };
  }
  /** 洞顶在世界坐标 (x, z) 处的高度；不在范围内返回 -Infinity */
  const roofAt = (x: number, z: number): number => {
    if (!roof || x < roofBox.x0 || x > roofBox.x1 || z < roofBox.z0 || z > roofBox.z1) return -Infinity;
    track.project(x, z, -1, proj);
    if (proj.s < roof.s0 || proj.s > roof.s1 || Math.abs(proj.d) > roof.half) return -Infinity;
    return landInfo(x, z, info).h;
  };
  /** 洞顶片一列上的高度（含最外一列的下沉） */
  const roofCol = (s: number, j: number): number => {
    if (!roof) return 0;
    track.frameAt(s, fr);
    const d = -roof.half + (2 * roof.half * j) / roof.cols;
    return landInfo(fr.x + fr.rx * d, fr.z + fr.rz * d, info).h - (j === 0 || j === roof.cols ? roof.edgeDip : 0);
  };
  const roofTop = (s: number, d: number): number => {
    if (!roof) return 0;
    const j = clamp(((d + roof.half) / (2 * roof.half)) * roof.cols, 0, roof.cols - 1e-6);
    const j0 = Math.floor(j);
    return lerp(roofCol(s, j0), roofCol(s, j0 + 1), j - j0);
  };

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i]!;
      const z = zs[j]!;
      landInfo(x, z, info);
      const k = j * nx + i;
      H[k] = corridor(x, z, info.h, index, flat);
      U[k] = info.u;
      TOWN[k] = info.town;
      PEAK[k] = info.peak;
    }
  }

  const find = (arr: number[], v: number): number => {
    let lo = 0;
    let hi = arr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid]! <= v) lo = mid;
      else hi = mid;
    }
    return clamp(lo, 0, arr.length - 2);
  };
  /** 网格上的双线性采样 */
  const sample = (x: number, z: number): number => {
    if (x <= xs[0]! || x >= xs[nx - 1]! || z <= zs[0]! || z >= zs[nz - 1]!) return -8;
    const i = find(xs, x);
    const j = find(zs, z);
    const fx = (x - xs[i]!) / (xs[i + 1]! - xs[i]!);
    const fz = (z - zs[j]!) / (zs[j + 1]! - zs[j]!);
    const a = H[j * nx + i]!;
    const b = H[j * nx + i + 1]!;
    const c = H[(j + 1) * nx + i]!;
    const d = H[(j + 1) * nx + i + 1]!;
    return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
  };

  // ---- 烘焙落日长影：朝太阳方向在高度场上步进，被挡住就算在影子里。
  // 步长从 4 m 起按 1.12 倍放大，30 步约 940 m：岛上的山丘（最高 45 m）影子不到 450 m，
  // 火山的影子落在东北边、赛道上看不到，不用追那么远。
  const sun = new THREE.Vector3(...THEME.sky.sunDir).normalize();
  const hl = Math.hypot(sun.x, sun.z);
  const sx = sun.x / hl;
  const sz = sun.z / hl;
  const rise = sun.y / hl;
  let S = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      let x = xs[i]!;
      let z = zs[j]!;
      let y = Math.max(H[j * nx + i]!, roofAt(x, z)) + 0.5;
      let stepLen = 4;
      let hit = 0;
      // 朝太阳方向只走不回头：x 递减、z 递增，格子下标跟着走就行，不用每步二分查找
      let ci = i;
      let cj = j;
      for (let k = 0; k < 30; k++) {
        x += sx * stepLen;
        z += sz * stepLen;
        y += rise * stepLen;
        if (y > 60 || x <= xs[0]! || z >= zs[nz - 1]!) break;
        while (ci > 0 && xs[ci]! > x) ci--;
        while (cj < nz - 2 && zs[cj + 1]! <= z) cj++;
        const fx = (x - xs[ci]!) / (xs[ci + 1]! - xs[ci]!);
        const fz = (z - zs[cj]!) / (zs[cj + 1]! - zs[cj]!);
        const a = H[cj * nx + ci]!;
        const b = H[cj * nx + ci + 1]!;
        const c = H[(cj + 1) * nx + ci]!;
        const d = H[(cj + 1) * nx + ci + 1]!;
        if (Math.max(lerp(lerp(a, b, fx), lerp(c, d, fx), fz), roofAt(x, z)) > y) {
          hit = 1;
          break;
        }
        stepLen *= 1.12;
      }
      S[j * nx + i] = hit;
    }
  }
  // 3×3 模糊两遍，影子边缘不至于像刀切的
  for (let pass = 0; pass < 2; pass++) {
    const T = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        let sum = 0;
        let cnt = 0;
        for (let b = -1; b <= 1; b++) {
          for (let a = -1; a <= 1; a++) {
            const ii = i + a;
            const jj = j + b;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            sum += S[jj * nx + ii]!;
            cnt++;
          }
        }
        T[j * nx + i] = sum / cnt;
      }
    }
    S = T;
  }
  const shadowAt = (x: number, z: number): number => {
    if (x <= xs[0]! || x >= xs[nx - 1]! || z <= zs[0]! || z >= zs[nz - 1]!) return 0;
    return S[find(zs, z) * nx + find(xs, x)]!;
  };

  // ---- 网格：主高度场（按 48 × 48 格切块，让视锥裁剪生效）+ 洞顶片
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x = xs[i]!;
      const z = zs[j]!;
      const h = H[k]!;
      const il = Math.max(0, i - 1);
      const ir = Math.min(nx - 1, i + 1);
      const jd = Math.max(0, j - 1);
      const ju = Math.min(nz - 1, j + 1);
      const gx = (H[j * nx + ir]! - H[j * nx + il]!) / (xs[ir]! - xs[il]!);
      const gz = (H[ju * nx + i]! - H[jd * nx + i]!) / (zs[ju]! - zs[jd]!);
      const up = 1 / Math.hypot(gx, 1, gz);
      pos.push(x, h, z);
      nor.push(-gx * up, up, -gz * up);
      uv.push(x / 19, z / 19);
      const c = surfaceColor(x, z, h, U[k]!, up, TOWN[k]!, PEAK[k]!, S[k]!);
      col.push(c.r, c.g, c.b);
    }
  }
  const detail = kit.own(detailTexture(256));
  const mat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.96, metalness: 0 }));
  for (const mesh of chunkGrid(
    kit,
    'terrain',
    xs,
    zs,
    (i, j) => H[j * nx + i]!,
    {
      position: new THREE.Float32BufferAttribute(pos, 3),
      normal: new THREE.Float32BufferAttribute(nor, 3),
      color: new THREE.Float32BufferAttribute(col, 3),
      uv: new THREE.Float32BufferAttribute(uv, 2),
    },
    mat,
    48,
    // 四个角都沉在海面下 1.2 m 的格子不建：海面不透明，永远看不到
    (i, j) => Math.max(H[j * nx + i]!, H[j * nx + i + 1]!, H[(j + 1) * nx + i]!, H[(j + 1) * nx + i + 1]!) > -1.2,
  )) {
    mesh.receiveShadow = true;
    kit.add(mesh);
  }
  // 洞顶片：单独一个小网格
  const rpos: number[] = [];
  const rnor: number[] = [];
  const rcol: number[] = [];
  const ruv: number[] = [];
  const ridx: number[] = [];
  if (roof) {
    const base = 0;
    const rows = Math.ceil((roof.s1 - roof.s0) / 4);
    const ncol = roof.cols + 1;
    for (let k = 0; k <= rows; k++) {
      const s = roof.s0 + ((roof.s1 - roof.s0) * k) / rows;
      track.frameAt(s, fr);
      for (let j = 0; j < ncol; j++) {
        const d = -roof.half + (2 * roof.half * j) / roof.cols;
        const x = fr.x + fr.rx * d;
        const z = fr.z + fr.rz * d;
        const h = landInfo(x, z, info).h - (j === 0 || j === roof.cols ? roof.edgeDip : 0);
        const gx = (landInfo(x + 1.5, z, info).h - landInfo(x - 1.5, z, info).h) / 3;
        const gz = (landInfo(x, z + 1.5, info).h - landInfo(x, z - 1.5, info).h) / 3;
        const up = 1 / Math.hypot(gx, 1, gz);
        landInfo(x, z, info);
        rpos.push(x, h, z);
        rnor.push(-gx * up, up, -gz * up);
        ruv.push(x / 19, z / 19);
        const c = surfaceColor(x, z, h, info.u, up, info.town, info.peak, shadowAt(x, z));
        rcol.push(c.r, c.g, c.b);
      }
    }
    for (let k = 0; k < rows; k++) {
      for (let j = 0; j < roof.cols; j++) {
        const a = base + k * ncol + j;
        const b = a + ncol;
        const d = a + 1;
        const e = b + 1;
        // 这里的行是 s（前进方向）、列是 d（右手方向）：(d - a) × (b - a) = 右 × 前 = 上
        ridx.push(a, d, b, b, d, e);
      }
    }
    const rgeo = kit.own(new THREE.BufferGeometry());
    rgeo.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
    rgeo.setAttribute('normal', new THREE.Float32BufferAttribute(rnor, 3));
    rgeo.setAttribute('color', new THREE.Float32BufferAttribute(rcol, 3));
    rgeo.setAttribute('uv', new THREE.Float32BufferAttribute(ruv, 2));
    rgeo.setIndex(ridx);
    rgeo.computeBoundingSphere();
    const rmesh = new THREE.Mesh(rgeo, mat);
    rmesh.name = 'terrain-roof';
    rmesh.receiveShadow = true;
    kit.add(rmesh);
  }

  // ---- 投影替身：整块地形 23 万三角形全投一遍影子太浪费，只让赛道两侧 32 m 内的网格和洞顶去投。
  // 替身自己不可见（不写颜色也不写深度），只在阴影贴图里起作用；更远的影子已经烘焙进顶点色。
  if (quality !== 'low') {
    const pp: number[] = [];
    const push = (i: number): void => {
      pp.push(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
    };
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        if (index.nearest(xs[i]! + step * 0.5, zs[j]! + step * 0.5, near).dist > 32) continue;
        const b = a + 1;
        const d = a + nx;
        const e = d + 1;
        push(a);
        push(d);
        push(b);
        push(b);
        push(d);
        push(e);
      }
    }
    if (roof) {
      const ncol = roof.cols + 1;
      const rows = rpos.length / 3 / ncol - 1;
      const pushR = (i: number): void => {
        pp.push(rpos[i * 3]!, rpos[i * 3 + 1]!, rpos[i * 3 + 2]!);
      };
      for (let k = 0; k < rows; k++) {
        for (let j = 0; j < roof.cols; j++) {
          const a = k * ncol + j;
          pushR(a);
          pushR(a + 1);
          pushR(a + ncol);
          pushR(a + ncol);
          pushR(a + 1);
          pushR(a + ncol + 1);
        }
      }
    }
    const proxyGeo = kit.own(new THREE.BufferGeometry());
    proxyGeo.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
    const proxyMat = kit.own(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    const proxy = new THREE.Mesh(proxyGeo, proxyMat);
    proxy.name = 'terrain-shadow-proxy';
    proxy.castShadow = true;
    // 替身只在阴影贴图里起作用：主通道把绘制范围清零（顶点都不提交），进阴影通道时再放开
    proxy.onBeforeRender = (): void => proxyGeo.setDrawRange(0, 0);
    proxy.onBeforeShadow = (): void => proxyGeo.setDrawRange(0, Infinity);
    proxy.onAfterShadow = (): void => proxyGeo.setDrawRange(0, 0);
    proxyGeo.setDrawRange(0, 0);
    kit.add(proxy);
  }

  // ---- 海面着色器要的陆地高度图（只覆盖小岛核心区）
  const rect = { x0: -1000, z0: -1000, w: 1800, d: 1700 };
  const ts = 384;
  const land = new Uint8Array(ts * ts);
  for (let j = 0; j < ts; j++) {
    for (let i = 0; i < ts; i++) {
      const x = rect.x0 + ((i + 0.5) / ts) * rect.w;
      const z = rect.z0 + ((j + 0.5) / ts) * rect.d;
      const h = x > xs[0]! && x < xs[nx - 1]! && z > zs[0]! && z < zs[nz - 1]! ? sample(x, z) : -8;
      land[j * ts + i] = Math.round(clamp((h + 8) / 16, 0, 1) * 255);
    }
  }
  const landTex = kit.own(new THREE.DataTexture(land, ts, ts, THREE.RedFormat, THREE.UnsignedByteType));
  landTex.magFilter = THREE.LinearFilter;
  landTex.minFilter = THREE.LinearFilter;
  landTex.needsUpdate = true;

  return { sample, shadowAt, landTex, landRect: rect, roof, roofTop };
}
