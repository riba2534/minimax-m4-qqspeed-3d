import type { Track } from '../../../sim/track';

/**
 * 霜火峡谷的「世界模型」：地形高度、熔岩河、冰川和火山的位置、到赛道的最近距离。
 * 地形网格、物件摆放、隧道外壳都从这里取数，保证各部分互相吻合。
 *
 * 坐标约定（和俯视图一致）：x 向右，z 向下。熔岩河沿 z 方向把地图劈成两半，
 * 河西（x 小）是冰原，河东是熔岩。
 */

export const LAVA_Y = -2.6;
/** 谷底基准高度，和主题里的 ground.y 一致（桥墩从这里立起来） */
export const VALLEY_Y = -3;

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------- 噪声

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 二维值噪声，返回 0..1 */
export function vnoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** 分形噪声，返回 0..1 */
export function fbm(x: number, z: number, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x, z);
    norm += amp;
    x = x * 2.03 + 17.1;
    z = z * 2.03 - 9.7;
    amp *= 0.5;
  }
  return sum / norm;
}

/** 脊状噪声，返回 0..1，山脊处接近 1 */
export function ridged(x: number, z: number, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(vnoise(x, z) * 2 - 1);
    sum += amp * n * n;
    norm += amp;
    x = x * 2.07 + 5.3;
    z = z * 2.07 + 11.9;
    amp *= 0.5;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- 地形要素

/** 熔岩河中心线的 x 坐标（随 z 蜿蜒）。河道半宽约 10 m。 */
export function riverX(z: number): number {
  return 25 + 4 * Math.sin(z * 0.011 + 0.6) + 2 * Math.sin(z * 0.037 + 1.3);
}

/** 0 = 冰原一侧，1 = 熔岩一侧，河道中间平滑过渡 */
export function fireSide(x: number, z: number): number {
  return smoothstep(-7, 7, x - riverX(z));
}

export interface Massif {
  x: number;
  z: number;
  rx: number;
  rz: number;
  h: number;
  /** 0 = 冰，1 = 火 */
  fire: number;
}

/** 赛道之间和赛道外侧的山体。摆放位置都留出了离路面 ≥ 30 m 的距离。 */
export const MASSIFS: Massif[] = [
  // 冰原一侧
  { x: -255, z: -300, rx: 62, rz: 40, h: 58, fire: 0 }, // S 弯和冰台直道之间的冰峰
  { x: -235, z: 60, rx: 195, rz: 225, h: 96, fire: 0 }, // 起点直道西侧的冰川（起点直道右手边的冰壁）
  // 熔岩一侧
  { x: 235, z: -315, rx: 165, rz: 60, h: 74, fire: 1 }, // 冰桥东头的火山
  { x: 100, z: -120, rx: 30, rz: 42, h: 21, fire: 1 }, // 熔岩河与熔岩直道之间的玄武岩台地
  { x: 112, z: -10, rx: 30, rz: 38, h: 25, fire: 1 },
  { x: 96, z: 105, rx: 32, rz: 40, h: 19, fire: 1 },
];

/** 冰原上的冻湖（冰台直道北侧） */
export const FROZEN_LAKE = { x: -120, z: -296, rx: 62, rz: 24, y: -2.75 };
/** 高架 2 下面的熔岩湖 */
export const LAVA_LAKE = { x: 105, z: 243, rx: 90, rz: 36 };

export interface FallPath {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  width: number;
}

/** 熔岩瀑布：从山顶 (x0,z0) 顺着山体流到山脚 (x1,z1) */
export const FALLS: FallPath[] = [
  // 火山南坡，正对冰桥
  { x0: 170, z0: -312, x1: 168, z1: -256, width: 9 },
  { x0: 222, z0: -318, x1: 224, z1: -252, width: 12 },
  { x0: 280, z0: -312, x1: 284, z1: -258, width: 8 },
  // 东侧峡谷壁，熔岩段旁边
  { x0: 545, z0: 60, x1: 462, z1: 66, width: 11 },
  { x0: 548, z0: 150, x1: 464, z1: 146, width: 9 },
  // 玄武岩台地西坡，流向熔岩河
  { x0: 100, z0: -120, x1: 66, z1: -118, width: 6 },
  { x0: 112, z0: -8, x1: 76, z1: -12, width: 7 },
  { x0: 96, z0: 106, x1: 60, z1: 102, width: 6 },
];

/** 椭圆内部为 1、边缘为 0 */
function ellipse(x: number, z: number, cx: number, cz: number, rx: number, rz: number): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return 1 - Math.sqrt(dx * dx + dz * dz);
}

// 赛道包围盒（留出 40 m 谷底才开始起山）
const BOX = { cx: 14.5, cz: -83.5, hx: 399.5, hz: 348.5 };

export interface Nearest {
  /** 采样点下标，-1 表示附近没有 */
  i: number;
  dist: number;
  y: number;
  hw: number;
}

const CELL = 32;
const key = (cx: number, cz: number): number => (cx + 512) * 4096 + (cz + 512);

export class World {
  /** 地形网格覆盖的范围 */
  readonly bounds = { minX: -560, maxX: 600, minZ: -620, maxZ: 480 };
  private readonly all = new Map<number, number[]>();
  private readonly ground = new Map<number, number[]>();

  constructor(readonly track: Track) {
    const { n, px, pz, py } = track;
    for (let i = 0; i < n; i++) {
      const k = key(Math.floor(px[i]! / CELL), Math.floor(pz[i]! / CELL));
      let list = this.all.get(k);
      if (!list) this.all.set(k, (list = []));
      list.push(i);
      if (py[i]! < 6.5) {
        let g = this.ground.get(k);
        if (!g) this.ground.set(k, (g = []));
        g.push(i);
      }
    }
  }

  /** 离 (x,z) 最近的赛道采样点。groundOnly = 只看地面路段（高架下面不算）。找不到时 dist = Infinity。 */
  nearest(x: number, z: number, out: Nearest, groundOnly = false): Nearest {
    const map = groundOnly ? this.ground : this.all;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const { px, pz, py, hw } = this.track;
    let best = Infinity;
    let bi = -1;
    for (let ax = -1; ax <= 1; ax++) {
      for (let az = -1; az <= 1; az++) {
        const list = map.get(key(cx + ax, cz + az));
        if (!list) continue;
        for (const i of list) {
          const dx = x - px[i]!;
          const dz = z - pz[i]!;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) {
            best = d2;
            bi = i;
          }
        }
      }
    }
    out.i = bi;
    out.dist = bi < 0 ? Infinity : Math.sqrt(best);
    out.y = bi < 0 ? 0 : py[bi]!;
    out.hw = bi < 0 ? 0 : hw[bi]!;
    return out;
  }

  /** 天然地形（没有路基）：谷底、河道、湖、山 */
  baseHeight(x: number, z: number): number {
    const side = fireSide(x, z);
    const n1 = fbm(x * 0.012, z * 0.012, 4);
    const n2 = fbm(x * 0.05 + 7, z * 0.05 - 3, 3);
    // 离赛道包围盒的距离：负数在赛道范围内
    const e = Math.max(Math.abs(x - BOX.cx) - BOX.hx, Math.abs(z - BOX.cz) - BOX.hz);
    // 冰原：雪堆起伏
    const ice = -3.1 + 2.7 * n1 + 0.5 * n2;
    // 熔岩：噪声集中在 0.5 附近，所以放大后再取阈值——约三成谷底低于熔岩面，形成一个个熔岩池；
    // 靠近峡谷壁的谷底抬高一截，熔岩不会漫到山脚
    const fire = Math.min(0.6, Math.max(-4.4, -2.6 + 22 * (n1 - 0.45))) + 0.6 * (n2 - 0.5) + 3.2 * smoothstep(-75, -5, e);
    let h = lerp(ice, fire, side);

    // 熔岩河道
    const dr = Math.abs(x - riverX(z));
    h = lerp(h, -6.5, 1 - smoothstep(8, 15, dr));

    // 高架 2 下面的熔岩湖
    const lake = ellipse(x, z, LAVA_LAKE.x, LAVA_LAKE.z, LAVA_LAKE.rx, LAVA_LAKE.rz);
    if (lake > 0) h = lerp(h, -6.5, smoothstep(0, 0.3, lake));

    // 瀑布脚下冲出的熔岩池
    for (const f of FALLS) {
      const d = Math.hypot(x - f.x1, z - f.z1);
      if (d < 20) h = lerp(h, -4.6, 1 - smoothstep(9, 20, d));
    }

    // 冻湖：湖底压到冰面以下
    const fl = ellipse(x, z, FROZEN_LAKE.x, FROZEN_LAKE.z, FROZEN_LAKE.rx, FROZEN_LAKE.rz);
    if (fl > 0) h = lerp(h, FROZEN_LAKE.y - 0.7, smoothstep(0, 0.35, fl) * (1 - side));

    // 山体：外缘陡起、顶部起伏
    for (const m of MASSIFS) {
      const t = ellipse(x, z, m.x, m.z, m.rx, m.rz);
      if (t <= 0) continue;
      const shape = smoothstep(0, 0.55, t);
      const rough = 0.62 + 0.55 * ridged(x * 0.014 + m.x * 0.01, z * 0.014 + m.z * 0.01, 4);
      h += m.h * shape * rough;
    }

    // 峡谷外圈：离赛道包围盒 40 m 以外起山
    if (e > 0) {
      const wob = 30 * (fbm(x * 0.007 + 3, z * 0.007 + 9, 3) - 0.5);
      const rim = smoothstep(40 + wob, 190 + wob, e);
      h += rim * (50 + 70 * fbm(x * 0.0045 + 1.7, z * 0.0045 + 4.2, 3)) * (0.65 + 0.7 * ridged(x * 0.009, z * 0.009, 4));
    }
    return h;
  }

  private readonly tmp: Nearest = { i: -1, dist: Infinity, y: 0, hw: 0 };

  /** 实际地形：地面路段旁边垫出路基，爬坡和高架路段下面压低到桥体以下 */
  height(x: number, z: number): number {
    const b = this.baseHeight(x, z);
    const n = this.nearest(x, z, this.tmp, true);
    let h = b;
    if (n.i >= 0) {
      const inner = n.hw + 1.5;
      const outer = inner + 14;
      if (n.dist < outer) {
        // 路面越高，路基越淡出：2.5 m 以下完全垫起来，6 m 以上就是桥
        const fade = smoothstep(2.5, 6, n.y);
        const target = lerp(n.y - 0.6, b, fade);
        h = lerp(b, target, 1 - smoothstep(inner, outer, n.dist));
      }
    }
    // 路面保护：不管离哪一段最近，路边 6 m 内地形都不许高过「路面 − 路基 / 桥体厚度」。
    // 天然地形里的雪堆、岩石丘可能比爬坡段的路还高，不压住就会从路面上冒出来。
    const m = this.nearest(x, z, this.tmp);
    if (m.i >= 0 && m.dist < m.hw + 12) {
      const cap = lerp(m.y - 0.6, m.y - 2.2, smoothstep(2.5, 5, m.y));
      const lim = lerp(cap, h, smoothstep(m.hw + 6, m.hw + 12, m.dist));
      if (h > lim) h = lim;
    }
    return h;
  }

  /** 到熔岩瀑布中心线的最近距离（给地形染发光用） */
  fallDistance(x: number, z: number): number {
    let best = Infinity;
    for (const f of FALLS) {
      const ex = f.x1 - f.x0;
      const ez = f.z1 - f.z0;
      const t = clamp01(((x - f.x0) * ex + (z - f.z0) * ez) / (ex * ex + ez * ez));
      const d = Math.hypot(x - f.x0 - ex * t, z - f.z0 - ez * t) - f.width * 0.5;
      if (d < best) best = d;
    }
    return best;
  }
}
