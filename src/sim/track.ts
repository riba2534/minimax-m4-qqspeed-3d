import { clamp, lerp, mod } from '../core/math';

/** 赛道在弧长 s 处的截面信息 */
export interface TrackFrame {
  s: number;
  x: number;
  y: number;
  z: number;
  /** 水平单位切向 */
  tx: number;
  tz: number;
  /** 水平单位右向 */
  rx: number;
  rz: number;
  /** 基础路面坡度 dy / ds（不含飞坡） */
  slope: number;
  hw: number;
  /** 有符号曲率，右弯为正 */
  curv: number;
}

/** 给 frameAt 当输出参数用的空截面 */
export function makeFrame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

/** 点在赛道上的投影 */
export interface TrackProjection {
  idx: number;
  s: number;
  d: number;
}

export type ResolvedFeature =
  | { type: 'boost'; s: number; len: number; d: number; width: number }
  | { type: 'ramp'; s: number; len: number; drop: number; height: number }
  | { type: 'itemRow'; s: number; boxes: { s: number; d: number }[] }
  | { type: 'tunnel'; s0: number; s1: number }
  | { type: 'scenery'; s0: number; s1: number; kind: string };

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

const SEARCH_WINDOW = 28; // 局部搜索半径（采样点数）

/**
 * 赛道几何：一条闭合样条按等弧长采样后的查找表。
 * 纯数据 + 纯函数，不依赖渲染，Node 里可以直接跑。
 */
export class Track {
  readonly length: number;
  readonly n: number;
  readonly ds: number;
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly pz: Float64Array;
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  readonly rx: Float64Array;
  readonly rz: Float64Array;
  readonly hw: Float64Array;
  readonly slope: Float64Array;
  readonly curv: Float64Array;
  /** AI 行车线横向偏移 */
  readonly lineD: Float64Array;
  /** AI 目标速度剖面 m/s */
  readonly lineV: Float64Array;
  /** 每个控制点对应的弧长 */
  readonly cpS: number[];
  readonly cpCount: number;
  readonly features: ResolvedFeature[];
  readonly ramps: Extract<ResolvedFeature, { type: 'ramp' }>[];
  readonly boosts: Extract<ResolvedFeature, { type: 'boost' }>[];
  /** 小地图折线 [x0, z0, x1, z1, ...] */
  readonly minimap: number[];
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(init: {
    length: number;
    n: number;
    px: Float64Array;
    py: Float64Array;
    pz: Float64Array;
    tx: Float64Array;
    tz: Float64Array;
    rx: Float64Array;
    rz: Float64Array;
    hw: Float64Array;
    slope: Float64Array;
    curv: Float64Array;
    lineD: Float64Array;
    lineV: Float64Array;
    cpS: number[];
    features: ResolvedFeature[];
  }) {
    this.length = init.length;
    this.n = init.n;
    this.ds = init.length / init.n;
    this.px = init.px;
    this.py = init.py;
    this.pz = init.pz;
    this.tx = init.tx;
    this.tz = init.tz;
    this.rx = init.rx;
    this.rz = init.rz;
    this.hw = init.hw;
    this.slope = init.slope;
    this.curv = init.curv;
    this.lineD = init.lineD;
    this.lineV = init.lineV;
    this.cpS = init.cpS;
    this.cpCount = init.cpS.length;
    this.features = init.features;
    this.ramps = init.features.filter((f) => f.type === 'ramp');
    this.boosts = init.features.filter((f) => f.type === 'boost');

    const step = Math.max(1, Math.floor(init.n / 240));
    const mm: number[] = [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < init.n; i += step) {
      mm.push(init.px[i]!, init.pz[i]!);
    }
    for (let i = 0; i < init.n; i++) {
      minX = Math.min(minX, init.px[i]!);
      maxX = Math.max(maxX, init.px[i]!);
      minZ = Math.min(minZ, init.pz[i]!);
      maxZ = Math.max(maxZ, init.pz[i]!);
    }
    this.minimap = mm;
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  /** 弧长 s 处的截面。s 会自动绕回 [0, length)。 */
  frameAt(s: number, out: TrackFrame): TrackFrame {
    const n = this.n;
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % n;
    const f = u - Math.floor(u);
    const j = (i + 1) % n;
    let tx = lerp(this.tx[i]!, this.tx[j]!, f);
    let tz = lerp(this.tz[i]!, this.tz[j]!, f);
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    out.s = mod(s, this.length);
    out.x = lerp(this.px[i]!, this.px[j]!, f);
    out.y = lerp(this.py[i]!, this.py[j]!, f);
    out.z = lerp(this.pz[i]!, this.pz[j]!, f);
    out.tx = tx;
    out.tz = tz;
    out.rx = -tz;
    out.rz = tx;
    out.slope = lerp(this.slope[i]!, this.slope[j]!, f);
    out.hw = lerp(this.hw[i]!, this.hw[j]!, f);
    out.curv = lerp(this.curv[i]!, this.curv[j]!, f);
    return out;
  }

  /** 赛道朝向（行驶方向） */
  headingAt(s: number): number {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const j = (i + 1) % this.n;
    return Math.atan2(this.tx[i]! + this.tx[j]!, this.tz[i]! + this.tz[j]!);
  }

  halfWidthAt(s: number): number {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const f = u - Math.floor(u);
    return lerp(this.hw[i]!, this.hw[(i + 1) % this.n]!, f);
  }

  curvatureAt(s: number): number {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const f = u - Math.floor(u);
    return lerp(this.curv[i]!, this.curv[(i + 1) % this.n]!, f);
  }

  /** 飞坡在弧长 s 处额外抬高的高度 */
  rampHeightAt(s: number): number {
    if (this.ramps.length === 0) return 0;
    const sm = mod(s, this.length);
    let h = 0;
    for (const r of this.ramps) {
      const u = mod(sm - r.s, this.length);
      if (u <= r.len) h += r.height * (u / r.len);
      else if (u <= r.len + r.drop) h += r.height * (1 - (u - r.len) / r.drop);
    }
    return h;
  }

  /** 车辆实际接触的地面高度（基础路面 + 飞坡） */
  heightAt(s: number): number {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const f = u - Math.floor(u);
    return lerp(this.py[i]!, this.py[(i + 1) % this.n]!, f) + this.rampHeightAt(s);
  }

  /** 地面坡度 dy / ds（含飞坡） */
  groundSlopeAt(s: number): number {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const f = u - Math.floor(u);
    let sl = lerp(this.slope[i]!, this.slope[(i + 1) % this.n]!, f);
    if (this.ramps.length > 0) {
      const sm = mod(s, this.length);
      for (const r of this.ramps) {
        const w = mod(sm - r.s, this.length);
        if (w <= r.len) sl += r.height / r.len;
        else if (w <= r.len + r.drop) sl -= r.height / r.drop;
      }
    }
    return sl;
  }

  /** 赛道坐标 (s, d) → 世界坐标，y 取车辆接触的地面高度 */
  worldAt(s: number, d: number, out: Vec3Like): Vec3Like {
    const u = mod(s, this.length) / this.ds;
    const i = Math.floor(u) % this.n;
    const f = u - Math.floor(u);
    const j = (i + 1) % this.n;
    let tx = lerp(this.tx[i]!, this.tx[j]!, f);
    let tz = lerp(this.tz[i]!, this.tz[j]!, f);
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    out.x = lerp(this.px[i]!, this.px[j]!, f) - tz * d;
    out.z = lerp(this.pz[i]!, this.pz[j]!, f) + tx * d;
    out.y = lerp(this.py[i]!, this.py[j]!, f) + this.rampHeightAt(s);
    return out;
  }

  /**
   * 把世界坐标投影到赛道上。hint 传上一次结果的 idx（局部搜索，O(1)），
   * 不知道位置时传 -1（全局搜索）。
   */
  project(x: number, z: number, hint: number, out: TrackProjection): TrackProjection {
    const n = this.n;
    const px = this.px;
    const pz = this.pz;
    let best = 0;
    let bestD2 = Infinity;
    if (hint < 0) {
      for (let j = 0; j < n; j++) {
        const dx = x - px[j]!;
        const dz = z - pz[j]!;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = j;
        }
      }
    } else {
      for (let k = -SEARCH_WINDOW; k <= SEARCH_WINDOW; k++) {
        const j = mod(hint + k, n);
        const dx = x - px[j]!;
        const dz = z - pz[j]!;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = j;
        }
      }
    }

    // 在相邻两段上精确投影
    const a0 = mod(best - 1, n);
    const b0 = mod(best + 1, n);
    const segA = this.segDist2(x, z, a0, best);
    const segB = this.segDist2(x, z, best, b0);
    const a = segA.d2 <= segB.d2 ? a0 : best;
    const b = segA.d2 <= segB.d2 ? best : b0;
    const t = segA.d2 <= segB.d2 ? segA.t : segB.t;

    const cx = lerp(px[a]!, px[b]!, t);
    const cz = lerp(pz[a]!, pz[b]!, t);
    let rx = lerp(this.rx[a]!, this.rx[b]!, t);
    let rz = lerp(this.rz[a]!, this.rz[b]!, t);
    const rl = Math.hypot(rx, rz) || 1;
    rx /= rl;
    rz /= rl;

    out.idx = t < 0.5 ? a : b;
    out.s = mod((a + t) * this.ds, this.length);
    out.d = (x - cx) * rx + (z - cz) * rz;
    return out;
  }

  private segDist2(x: number, z: number, a: number, b: number): { t: number; d2: number } {
    const ax = this.px[a]!;
    const az = this.pz[a]!;
    const ex = this.px[b]! - ax;
    const ez = this.pz[b]! - az;
    const l2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - ax) * ex + (z - az) * ez) / l2, 0, 1);
    const dx = x - (ax + ex * t);
    const dz = z - (az + ez * t);
    return { t, d2: dx * dx + dz * dz };
  }

  /** 发车格：0 号最靠前。返回 (s, d)。 */
  gridSlot(slot: number): { s: number; d: number } {
    const row = Math.floor(slot / 2);
    const col = slot % 2;
    return {
      s: mod(this.length - (8 + row * 10 + col * 5), this.length),
      d: col === 0 ? -3.2 : 3.2,
    };
  }

  /** 控制点参数 at（可为小数、可超过 cpCount）→ 弧长 */
  cpToS(at: number): number {
    const N = this.cpCount;
    const a = mod(at, N);
    const i = Math.floor(a);
    const f = a - i;
    const s0 = this.cpS[i]!;
    const s1 = i + 1 < N ? this.cpS[i + 1]! : this.length;
    return mod(s0 + (s1 - s0) * f, this.length);
  }

  /** 弧长 → 控制点参数 */
  sToCp(s: number): number {
    const N = this.cpCount;
    const sm = mod(s, this.length);
    let i = 0;
    while (i + 1 < N && this.cpS[i + 1]! <= sm) i++;
    const s0 = this.cpS[i]!;
    const s1 = i + 1 < N ? this.cpS[i + 1]! : this.length;
    return i + clamp((sm - s0) / (s1 - s0 || 1), 0, 1);
  }
}
