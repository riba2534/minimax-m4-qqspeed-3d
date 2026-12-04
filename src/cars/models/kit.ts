import * as THREE from 'three';

/** [x, y, z] */
export type P3 = readonly [number, number, number];
/** 截面上的点 [x, y] */
export type P2 = readonly [number, number];
/** 放样时按「截面序号 i、圈上段序号 j」决定材质；返回 null 表示不生成这一块 */
export type MatFn = (i: number, j: number) => string | null;
export type CapMat = string | ((x: number, y: number) => string | null);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
export const mix3 = (a: P3, b: P3, t: number): P3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** 分段线性剖面：keys 是 [z, 值]，区间外取端点值 */
export function prof(keys: readonly (readonly [number, number])[]): (z: number) => number {
  return (z) => {
    if (z <= keys[0]![0]) return keys[0]![1];
    for (let i = 1; i < keys.length; i++) {
      const [z1, v1] = keys[i]!;
      if (z <= z1) {
        const [z0, v0] = keys[i - 1]!;
        return lerp(v0, v1, (z - z0) / (z1 - z0 || 1));
      }
    }
    return keys[keys.length - 1]![1];
  };
}

/** 过各关键点的平滑剖面（三次 Hermite，切线取相邻两段的平均斜率） */
export function spline(keys: readonly (readonly [number, number])[]): (z: number) => number {
  const n = keys.length;
  const slope = keys.map(([z, v], i) => {
    if (i === 0) return (keys[1]![1] - v) / (keys[1]![0] - z || 1);
    if (i === n - 1) return (v - keys[i - 1]![1]) / (z - keys[i - 1]![0] || 1);
    return 0.5 * ((v - keys[i - 1]![1]) / (z - keys[i - 1]![0] || 1) + (keys[i + 1]![1] - v) / (keys[i + 1]![0] - z || 1));
  });
  return (z) => {
    if (z <= keys[0]![0]) return keys[0]![1];
    for (let i = 1; i < n; i++) {
      const [z1, v1] = keys[i]!;
      if (z <= z1) {
        const [z0, v0] = keys[i - 1]!;
        const h = z1 - z0 || 1;
        const t = (z - z0) / h;
        const t2 = t * t;
        const t3 = t2 * t;
        return (
          (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * slope[i - 1]! + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * slope[i]!
        );
      }
    }
    return keys[n - 1]![1];
  };
}

/** 轮拱高度：圆心 (zw, yw)、半径 r 的圆弧，n 越大越方；不在拱内时返回 base */
export function arch(z: number, zw: number, yw: number, r: number, base: number, n = 2): number {
  const d = Math.abs(z - zw) / r;
  if (d >= 1) return base;
  return Math.max(base, yw + r * Math.pow(1 - Math.pow(d, n), 1 / n));
}

/** 沿 z 的截面站位：基础步长 step，fine 区间内加密；关键站位优先保留 */
export function stations(
  z0: number,
  z1: number,
  step: number,
  fine: readonly { from: number; to: number; step: number }[] = [],
): number[] {
  const keys: number[] = [z0, z1];
  for (const f of fine) {
    const n = Math.max(1, Math.ceil((f.to - f.from) / f.step));
    for (let i = 0; i <= n; i++) keys.push(f.from + ((f.to - f.from) * i) / n);
  }
  keys.sort((a, b) => a - b);
  const gap = Math.min(step * 0.45, 0.03);
  const out: number[] = [];
  const nearKey = (z: number): boolean => {
    for (const k of keys) if (Math.abs(k - z) < gap) return true;
    return false;
  };
  const n = Math.max(1, Math.round((z1 - z0) / step));
  for (let i = 0; i <= n; i++) {
    const z = lerp(z0, z1, i / n);
    if (!nearKey(z)) out.push(z);
  }
  let prev = -Infinity;
  for (const k of keys) {
    if (k - prev > 1e-6) out.push(k);
    prev = k;
  }
  return out.sort((a, b) => a - b);
}

/** 一个截面的参数（只描述右半边，x ≥ 0） */
export interface Sec {
  /** 腰线处半宽 */
  w: number;
  /** 腰线高度 */
  belt: number;
  /** 顶面中心高度 */
  top: number;
  /** 底面高度 */
  floor: number;
  /** 侧裙下沿高度（轮拱处就是轮拱高度） */
  sill: number;
  /** 侧裙下沿相对腰线的内收 */
  tuck: number;
  /** 顶面弧度指数：2 圆拱，越大越平 */
  crown: number;
  /** 肩部圆角半径（横向）；纵向不超过 top - belt */
  sh: number;
  /** 侧面外鼓 */
  bulge: number;
  /** 顶面高度覆盖（翼子板隆起等） */
  topFn?: (x: number) => number;
}

/** 截面细分：侧面、肩部、顶面各分几段 */
export interface Shape {
  side: number;
  shoulder: number;
  top: number;
}

/**
 * 右半圈点，从底面中心出发、沿 +x 一侧向上到顶面中心。
 * 段序号：0 = 底面，1..side = 侧面，side+1..side+shoulder = 肩部，其后是顶面。
 */
export function section(s: Sec, shape: Shape): P2[] {
  const pts: P2[] = [
    [0, s.floor],
    [s.w - s.tuck, s.sill],
  ];
  const wx = s.w - s.tuck;
  for (let k = 1; k <= shape.side; k++) {
    const t = k / shape.side;
    pts.push([wx + s.tuck * t + s.bulge * Math.sin(Math.PI * t), lerp(s.sill, s.belt, t)]);
  }
  const ex = Math.max(1e-4, s.w - s.sh);
  const shv = s.topFn ? Math.min(s.sh, 0.06) : Math.max(0, Math.min(s.sh, s.top - s.belt));
  for (let k = 1; k <= shape.shoulder; k++) {
    const a = (k / shape.shoulder) * Math.PI * 0.5;
    pts.push([ex + s.sh * Math.cos(a), s.belt + shv * Math.sin(a)]);
  }
  const ey = s.belt + shv;
  for (let k = 1; k <= shape.top; k++) {
    const x = ex * (1 - k / shape.top);
    pts.push([x, s.topFn ? s.topFn(x) : s.top - (s.top - ey) * Math.pow(x / ex, s.crown)]);
  }
  return pts;
}

/** 右半圈 → 整圈（从 +Z 看逆时针）。seg 返回整圈段序号 j 属于哪一部分 */
export function fullRing(half: readonly P2[], z: number): P3[] {
  const k = half.length;
  const ring: P3[] = [];
  for (let i = 0; i < k; i++) ring.push([half[i]![0], half[i]![1], z]);
  for (let i = k - 2; i >= 1; i--) ring.push([-half[i]![0], half[i]![1], z]);
  return ring;
}

export type SegKind = 'bottom' | 'side' | 'shoulder' | 'top';

/** 半圈上的段数（= 半圈点数 - 1） */
export const halfSegs = (shape: Shape): number => 1 + shape.side + shape.shoulder + shape.top;

/** 整圈段序号 j → 它在截面里的部位 */
export function segKind(j: number, shape: Shape): SegKind {
  const half = 2 + shape.side + shape.shoulder + shape.top;
  const k = j < half - 1 ? j : 2 * half - 3 - j;
  if (k === 0) return 'bottom';
  if (k <= shape.side) return 'side';
  if (k <= shape.side + shape.shoulder) return 'shoulder';
  return 'top';
}

/** 某一部位在整圈上的段序号（左右各一段，[j0, j1] 含两端）。from / to 是该部位内的比例 */
export function segRange(
  shape: Shape,
  kind: SegKind,
  from = 0,
  to = 1,
): { right: [number, number]; left: [number, number] } {
  const n = kind === 'bottom' ? 1 : shape[kind];
  const base = kind === 'bottom' ? 0 : kind === 'side' ? 1 : kind === 'shoulder' ? 1 + shape.side : 1 + shape.side + shape.shoulder;
  const k0 = base + Math.floor(clamp(from, 0, 1) * n);
  const k1 = base + Math.ceil(clamp(to, 0, 1) * n) - 1;
  const last = 2 * (base + n) + 1;
  return { right: [k0, k1], left: [last - k1, last - k0] };
}

/** 整圈段序号 j → 半圈上的段序号 k（0 = 底面，往上是侧面、肩部、顶面） */
export function halfSegIndex(j: number, shape: Shape): number {
  const last = 2 * halfSegs(shape) - 1;
  return j < halfSegs(shape) ? j : last - j;
}

/** 从一个部位的比例位置到另一个部位的比例位置，跨部位连续的一段（左右各一） */
export function span(
  shape: Shape,
  from: readonly [SegKind, number],
  to: readonly [SegKind, number],
): { right: [number, number]; left: [number, number] } {
  const a = segRange(shape, from[0], from[1], from[1]).right[0];
  const b = segRange(shape, to[0], to[1], to[1]).right[1];
  const last = 2 * halfSegs(shape) - 1;
  return { right: [a, b], left: [last - b, last - a] };
}

/** 跨中线的顶面 n 段（车顶 / 引擎盖条纹用） */
export function centerSegs(shape: Shape, n: number): [number, number] {
  const k = halfSegs(shape) + 1;
  return [k - 1 - n, k - 2 + n];
}

/** 把半圈点绕 (0, cy) 缩放（车头 / 车尾收口用） */
export function shrink(half: readonly P2[], cy: number, s: number): P2[] {
  return half.map(([x, y]) => [x * s, cy + (y - cy) * s] as P2);
}

/**
 * 折痕法线：同一个位置的顶点，夹角小于 crease 的相邻面共用平均法线，否则保持硬边。
 * three 自带的 toCreasedNormals 按 1 cm 量化位置，车身细节（毫米级）会被错误合并，所以自己写。
 */
export function creaseNormals(p: readonly number[], crease: number): number[] {
  const faces = p.length / 9;
  const unit = new Float64Array(faces * 3);
  const area = new Float64Array(faces * 3);
  for (let f = 0; f < faces; f++) {
    const o = f * 9;
    const ux = p[o + 3]! - p[o]!;
    const uy = p[o + 4]! - p[o + 1]!;
    const uz = p[o + 5]! - p[o + 2]!;
    const vx = p[o + 6]! - p[o]!;
    const vy = p[o + 7]! - p[o + 1]!;
    const vz = p[o + 8]! - p[o + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    area[f * 3] = nx;
    area[f * 3 + 1] = ny;
    area[f * 3 + 2] = nz;
    unit[f * 3] = nx / len;
    unit[f * 3 + 1] = ny / len;
    unit[f * 3 + 2] = nz / len;
  }
  const cosT = Math.cos(crease);
  const groups = new Map<string, number[]>();
  for (let v = 0; v < faces * 3; v++) {
    const o = v * 3;
    const key = `${Math.round(p[o]! * 2e4)},${Math.round(p[o + 1]! * 2e4)},${Math.round(p[o + 2]! * 2e4)}`;
    const g = groups.get(key);
    if (g) g.push(v);
    else groups.set(key, [v]);
  }
  const out = new Array<number>(faces * 9);
  for (const g of groups.values()) {
    for (const v of g) {
      const f = Math.floor(v / 3) * 3;
      let x = 0;
      let y = 0;
      let z = 0;
      for (const w of g) {
        const g3 = Math.floor(w / 3) * 3;
        const d = unit[f]! * unit[g3]! + unit[f + 1]! * unit[g3 + 1]! + unit[f + 2]! * unit[g3 + 2]!;
        if (w === v || d >= cosT) {
          x += area[g3]!;
          y += area[g3 + 1]!;
          z += area[g3 + 2]!;
        }
      }
      const len = Math.hypot(x, y, z) || 1;
      out[v * 3] = x / len;
      out[v * 3 + 1] = y / len;
      out[v * 3 + 2] = z / len;
    }
  }
  return out;
}

/** 放样网格 (i, j) 处的外法线：沿圈方向和沿截面方向的切线叉乘 */
function gridNormal(rings: readonly (readonly P3[])[], i: number, j: number): P3 {
  const n = rings.length;
  const m = rings[0]!.length;
  const wrap = (k: number): number => ((k % m) + m) % m;
  const a = rings[clamp(i, 0, n - 1)]![wrap(j + 1)]!;
  const b = rings[clamp(i, 0, n - 1)]![wrap(j - 1)]!;
  const c = rings[clamp(i + 1, 0, n - 1)]![wrap(j)]!;
  const d = rings[clamp(i - 1, 0, n - 1)]![wrap(j)]!;
  const ux = a[0] - b[0];
  const uy = a[1] - b[1];
  const uz = a[2] - b[2];
  const vx = c[0] - d[0];
  const vy = c[1] - d[1];
  const vz = c[2] - d[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  return len < 1e-12 ? [0, 0, 0] : [nx / len, ny / len, nz / len];
}

const _m3 = new THREE.Matrix3();
const _v = new THREE.Vector3();

/** 位移 + 欧拉角（XYZ 顺序）的变换矩阵 */
export function at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z);
}

/**
 * 按材质分桶收集三角形，最后每种材质合并成一个网格（一次 draw call）。
 * 所有面逆时针为正面；镜像变换下自动翻转绕序。
 */
export class Kit {
  private readonly pos = new Map<string, number[]>();
  private readonly nor = new Map<string, number[]>();
  private readonly uv = new Map<string, number[]>();
  private m = new THREE.Matrix4();
  private flip = false;

  private xf(p: P3): P3 {
    const e = this.m.elements;
    return [
      e[0]! * p[0] + e[4]! * p[1] + e[8]! * p[2] + e[12]!,
      e[1]! * p[0] + e[5]! * p[1] + e[9]! * p[2] + e[13]!,
      e[2]! * p[0] + e[6]! * p[1] + e[10]! * p[2] + e[14]!,
    ];
  }

  /** 在给定变换下执行 fn（可嵌套）；变换含镜像时三角形绕序自动翻转 */
  with(m: THREE.Matrix4, fn: () => void): void {
    const prevM = this.m;
    this.m = prevM.clone().multiply(m);
    this.flip = this.m.determinant() < 0;
    fn();
    this.m = prevM;
    this.flip = prevM.determinant() < 0;
  }

  /** 左右对称做两遍 */
  mirrorX(fn: () => void): void {
    fn();
    this.with(new THREE.Matrix4().makeScale(-1, 1, 1), fn);
  }

  private push(mat: string, p: readonly number[], n: readonly number[], u?: readonly number[]): void {
    let bp = this.pos.get(mat);
    if (!bp) this.pos.set(mat, (bp = []));
    let bn = this.nor.get(mat);
    if (!bn) this.nor.set(mat, (bn = []));
    for (let i = 0; i < p.length; i++) {
      bp.push(p[i]!);
      bn.push(n[i]!);
    }
    if (u) {
      let bu = this.uv.get(mat);
      if (!bu) this.uv.set(mat, (bu = []));
      for (let i = 0; i < u.length; i++) bu.push(u[i]!);
    }
  }

  /** 一个平直着色的三角形（局部坐标） */
  tri(mat: string, a: P3, b: P3, c: P3): void {
    this.soup(mat, [a, b, c], 0);
  }

  quad(mat: string, a: P3, b: P3, c: P3, d: P3): void {
    this.soup(mat, [a, b, c, a, c, d], 0);
  }

  /**
   * 一批三角形（局部坐标，3 个一组），整体算折痕法线后并入桶。
   * crease = 0 表示每个面平直着色。uvs 与 tris 一一对应（每顶点 [u, v]）。
   */
  soup(mat: string, tris: readonly P3[], crease = 0.6, uvs?: readonly P2[]): void {
    const p: number[] = [];
    const u: number[] = [];
    for (let i = 0; i < tris.length; i += 3) {
      const A = this.xf(tris[i]!);
      let B = this.xf(tris[i + 1]!);
      let C = this.xf(tris[i + 2]!);
      let i1 = i + 1;
      let i2 = i + 2;
      if (this.flip) {
        [B, C] = [C, B];
        [i1, i2] = [i2, i1];
      }
      const ux = B[0] - A[0];
      const uy = B[1] - A[1];
      const uz = B[2] - A[2];
      const vx = C[0] - A[0];
      const vy = C[1] - A[1];
      const vz = C[2] - A[2];
      if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-10) continue;
      p.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]);
      if (uvs) u.push(uvs[i]![0], uvs[i]![1], uvs[i1]![0], uvs[i1]![1], uvs[i2]![0], uvs[i2]![1]);
    }
    if (p.length === 0) return;
    this.push(mat, p, creaseNormals(p, crease), uvs ? u : undefined);
  }

  /** 并入一个现成的几何体。crease 省略时沿用几何体自带的法线 */
  add(mat: string, geo: THREE.BufferGeometry, crease?: number): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const src = g.getAttribute('position');
    const sn = crease === undefined ? g.getAttribute('normal') : null;
    const p: number[] = [];
    const n: number[] = [];
    if (sn) _m3.getNormalMatrix(this.m);
    const count = src.count - (src.count % 3);
    for (let i = 0; i < count; i += 3) {
      // 镜像变换把三角形绕序翻成了顺时针（法线朝里、会被背面剔除），交换后两个顶点恢复逆时针。
      // 法线矩阵对镜像同样成立，所以自带法线照常变换、不用再取反。
      for (const k of this.flip ? [i, i + 2, i + 1] : [i, i + 1, i + 2]) {
        _v.fromBufferAttribute(src, k).applyMatrix4(this.m);
        p.push(_v.x, _v.y, _v.z);
        if (sn) {
          _v.fromBufferAttribute(sn, k).applyMatrix3(_m3).normalize();
          n.push(_v.x, _v.y, _v.z);
        }
      }
    }
    this.push(mat, p, sn ? n : creaseNormals(p, crease ?? 0.6));
  }

  /**
   * 放样：rings 沿 z 递增，每圈点数相同，从 +Z 看逆时针。
   * mat 可以是材质名，也可以按（截面序号 i、圈上段序号 j）逐块决定。
   */
  loft(mat: string | MatFn, rings: readonly (readonly P3[])[], crease = 0.6, capRear?: CapMat, capFront?: CapMat): void {
    const n = rings.length;
    const m = rings[0]!.length;
    const by = new Map<string, P3[]>();
    for (let i = 0; i < n - 1; i++) {
      const r0 = rings[i]!;
      const r1 = rings[i + 1]!;
      for (let j = 0; j < m; j++) {
        const key = typeof mat === 'string' ? mat : mat(i, j);
        if (!key) continue;
        let list = by.get(key);
        if (!list) by.set(key, (list = []));
        const j1 = (j + 1) % m;
        const a = r0[j]!;
        const b = r0[j1]!;
        const c = r1[j1]!;
        const d = r1[j]!;
        list.push(a, b, c, a, c, d);
      }
    }
    for (const [key, list] of by) this.soup(key, list, crease);
    if (capRear) this.cap(capRear, rings[0]!, -1);
    if (capFront) this.cap(capFront, rings[n - 1]!, 1);
  }

  /** 用一圈点封口。facing = -1 朝 -Z（车头），1 朝 +Z（车尾）；mat(x, y) 决定每块的材质 */
  cap(mat: CapMat, ring: readonly P3[], facing: 1 | -1, cols = 6): void {
    const half = (ring.length + 2) / 2;
    for (let k = 0; k < half - 1; k++) {
      const r0 = ring[k]!;
      const r1 = ring[k + 1]!;
      const l0: P3 = [-r0[0], r0[1], r0[2]];
      const l1: P3 = [-r1[0], r1[1], r1[2]];
      for (let c = 0; c < cols; c++) {
        const a = mix3(r0, l0, c / cols);
        const b = mix3(r1, l1, c / cols);
        const cc = mix3(r1, l1, (c + 1) / cols);
        const d = mix3(r0, l0, (c + 1) / cols);
        const key = typeof mat === 'string' ? mat : mat((a[0] + cc[0]) / 2, (a[1] + cc[1]) / 2);
        if (!key) continue;
        if (facing > 0) this.quad(key, a, b, cc, d);
        else this.quad(key, a, d, cc, b);
      }
    }
  }

  /**
   * 贴在放样表面的一小块：把网格 (i0..i1, j0..j1) 沿法线外推 offset 后输出。
   * j 可以超过一圈（跨中线）。uvFn 给每个顶点算贴图坐标。
   */
  patch(
    mat: string,
    rings: readonly (readonly P3[])[],
    i0: number,
    i1: number,
    j0: number,
    j1: number,
    offset: number,
    uvFn?: (p: P3) => P2,
    crease = 0.6,
  ): void {
    const m = rings[0]!.length;
    const at = (i: number, j: number): P3 => {
      const p = rings[i]![((j % m) + m) % m]!;
      const q = gridNormal(rings, i, j);
      return [p[0] + q[0] * offset, p[1] + q[1] * offset, p[2] + q[2] * offset];
    };
    const tris: P3[] = [];
    const uvs: P2[] = [];
    const put = (p: P3): void => {
      tris.push(p);
      uvs.push(uvFn ? uvFn(p) : [0, 0]);
    };
    for (let i = i0; i < i1; i++) {
      for (let j = j0; j < j1; j++) {
        const a = at(i, j);
        const b = at(i, j + 1);
        const c = at(i + 1, j + 1);
        const d = at(i + 1, j);
        put(a);
        put(b);
        put(c);
        put(a);
        put(c);
        put(d);
      }
    }
    this.soup(mat, tris, crease, uvFn ? uvs : undefined);
  }

  /**
   * 放样表面上的任意四边形贴片：四个角用小数网格坐标 [截面序号, 圈上位置] 给出
   * （a → b 沿圈方向，a → d 沿截面方向），内部按 nu × nv 细分，位置和法线在网格上双线性插值。
   * 用来做斜的灯组、进气口这类不对齐网格的细节。
   */
  patchQuad(
    mat: string,
    rings: readonly (readonly P3[])[],
    a: P2,
    b: P2,
    c: P2,
    d: P2,
    offset: number,
    nu = 3,
    nv = 3,
    uvFn?: (p: P3) => P2,
  ): void {
    const n = rings.length;
    const m = rings[0]!.length;
    const wrap = (k: number): number => ((k % m) + m) % m;
    const sample = (fi: number, fj: number): P3 => {
      const i0 = clamp(Math.floor(fi), 0, n - 2);
      const ti = fi - i0;
      const j0 = Math.floor(fj);
      const tj = fj - j0;
      const w = [
        (1 - ti) * (1 - tj),
        (1 - ti) * tj,
        ti * (1 - tj),
        ti * tj,
      ];
      const ids: [number, number][] = [
        [i0, j0],
        [i0, j0 + 1],
        [i0 + 1, j0],
        [i0 + 1, j0 + 1],
      ];
      let x = 0;
      let y = 0;
      let z = 0;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      ids.forEach(([i, j], k) => {
        const p = rings[i]![wrap(j)]!;
        const q = gridNormal(rings, i, j);
        x += p[0] * w[k]!;
        y += p[1] * w[k]!;
        z += p[2] * w[k]!;
        nx += q[0] * w[k]!;
        ny += q[1] * w[k]!;
        nz += q[2] * w[k]!;
      });
      const len = Math.hypot(nx, ny, nz) || 1;
      return [x + (nx / len) * offset, y + (ny / len) * offset, z + (nz / len) * offset];
    };
    const at = (u: number, v: number): P3 => {
      const fi = (a[0] * (1 - u) + d[0] * u) * (1 - v) + (b[0] * (1 - u) + c[0] * u) * v;
      const fj = (a[1] * (1 - u) + d[1] * u) * (1 - v) + (b[1] * (1 - u) + c[1] * u) * v;
      return sample(fi, fj);
    };
    const tris: P3[] = [];
    const uvs: P2[] = [];
    const put = (p: P3): void => {
      tris.push(p);
      uvs.push(uvFn ? uvFn(p) : [0, 0]);
    };
    for (let iu = 0; iu < nu; iu++) {
      for (let iv = 0; iv < nv; iv++) {
        const u0 = iu / nu;
        const u1 = (iu + 1) / nu;
        const v0 = iv / nv;
        const v1 = (iv + 1) / nv;
        put(at(u0, v0));
        put(at(u0, v1));
        put(at(u1, v1));
        put(at(u0, v0));
        put(at(u1, v1));
        put(at(u1, v0));
      }
    }
    this.soup(mat, tris, 0.6, uvFn ? uvs : undefined);
  }

  /** 车身表面贴片，左右各一块：范围是「从部位 from 的比例位置到部位 to 的比例位置」 */
  patchBoth(
    mat: string,
    rings: readonly (readonly P3[])[],
    i0: number,
    i1: number,
    shape: Shape,
    from: readonly [SegKind, number],
    to: readonly [SegKind, number],
    offset: number,
  ): void {
    const r = span(shape, from, to);
    this.patch(mat, rings, i0, i1, r.right[0], r.right[1] + 1, offset);
    this.patch(mat, rings, i0, i1, r.left[0], r.left[1] + 1, offset);
  }

  /**
   * 六面体，平直着色。c[0..3] 是底面四角（沿周向），c[4..7] 是顶面四角，顺序一一对应。
   * 面的朝向自动按「法线背离中心」校正，顶点顺序给反了也不会内外翻转。
   */
  hexa(mat: string, c: readonly P3[]): void {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of c) {
      cx += p[0] / 8;
      cy += p[1] / 8;
      cz += p[2] / 8;
    }
    const face = (a: number, b: number, d: number, e: number): void => {
      const A = c[a]!;
      const B = c[b]!;
      const D = c[d]!;
      const E = c[e]!;
      const ux = B[0] - A[0];
      const uy = B[1] - A[1];
      const uz = B[2] - A[2];
      const vx = E[0] - A[0];
      const vy = E[1] - A[1];
      const vz = E[2] - A[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const ox = (A[0] + B[0] + D[0] + E[0]) / 4 - cx;
      const oy = (A[1] + B[1] + D[1] + E[1]) / 4 - cy;
      const oz = (A[2] + B[2] + D[2] + E[2]) / 4 - cz;
      if (nx * ox + ny * oy + nz * oz >= 0) this.quad(mat, A, B, D, E);
      else this.quad(mat, A, E, D, B);
    };
    face(0, 1, 2, 3);
    face(4, 5, 6, 7);
    face(0, 1, 5, 4);
    face(1, 2, 6, 5);
    face(2, 3, 7, 6);
    face(3, 0, 4, 7);
  }

  /**
   * 盒子：尺寸 [sx, sy, sz]，中心 [x, y, z]。top = [tx, tz, ox, oz] 让顶面相对底面缩放 / 偏移（楔形）。
   */
  box(
    mat: string,
    size: readonly [number, number, number],
    center: P3,
    rot?: readonly [number, number, number],
    top?: readonly [number, number, number, number],
  ): void {
    const hx = size[0] / 2;
    const hy = size[1] / 2;
    const hz = size[2] / 2;
    const tx = top ? top[0] : 1;
    const tz = top ? top[1] : 1;
    const ox = top ? top[2] : 0;
    const oz = top ? top[3] : 0;
    this.with(at(center[0], center[1], center[2], rot?.[0] ?? 0, rot?.[1] ?? 0, rot?.[2] ?? 0), () => {
      this.hexa(mat, [
        [-hx, -hy, -hz],
        [hx, -hy, -hz],
        [hx, -hy, hz],
        [-hx, -hy, hz],
        [-hx * tx + ox, hy, -hz * tz + oz],
        [hx * tx + ox, hy, -hz * tz + oz],
        [hx * tx + ox, hy, hz * tz + oz],
        [-hx * tx + ox, hy, hz * tz + oz],
      ]);
    });
  }

  /** 圆柱 / 圆台：r0 是 -轴端半径，r1 是 +轴端半径，轴向 axis */
  cyl(
    mat: string,
    r0: number,
    r1: number,
    len: number,
    seg: number,
    center: P3,
    axis: 'x' | 'y' | 'z' = 'y',
    open = false,
    crease = 0.9,
  ): void {
    const geo = new THREE.CylinderGeometry(r1, r0, len, seg, 1, open);
    const m = at(center[0], center[1], center[2]);
    if (axis === 'x') m.multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2));
    else if (axis === 'z') m.multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    this.with(m, () => this.add(mat, geo, crease));
    geo.dispose();
  }

  /**
   * 拉伸：pts 是 XY 平面内逆时针的轮廓，沿 Z 拉伸 depth 并居中。bevel > 0 时带倒角。
   * 配合 with(at(...)) 摆到任意朝向。
   */
  extrude(mat: string, pts: readonly P2[], depth: number, bevel = 0, crease = 0.5): void {
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: depth - bevel * 2,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 1,
      steps: 1,
      curveSegments: 1,
    });
    geo.translate(0, 0, -depth / 2);
    this.add(mat, geo, crease);
    geo.dispose();
  }

  /**
   * 沿 Z 轴的管子（排气管、喷口）：外壁 + 朝内的内壁 + 管口环 + 管底，从车尾方向能看到管腔。
   * rRear 是车尾一端的半径，rFront 是靠车头一端的半径。
   */
  pipe(outer: string, inner: string, rRear: number, rFront: number, len: number, seg: number, center: P3, wall = 0.012): void {
    const ring = (r: number, z: number): P3[] =>
      Array.from({ length: seg }, (_, i): P3 => {
        const a = (i / seg) * Math.PI * 2;
        return [r * Math.cos(a), r * Math.sin(a), z];
      });
    const h = len / 2;
    this.with(at(center[0], center[1], center[2]), () => {
      this.cyl(outer, rRear, rFront, len, seg, [0, 0, 0], 'z', true);
      this.loft(inner, [ring(rFront - wall, h), ring(rRear - wall, -h)], 0.9);
      this.loft(outer, [ring(rRear - wall, -h), ring(rRear, -h)], 0.9);
      this.cap(inner, ring(rFront - wall, h), -1, 1);
    });
  }

  /** 沿折线 / 曲线的圆管（排气管道、防滚架、光环） */
  tube(mat: string, pts: readonly P3[], radius: number, seg = 8, steps?: number, crease = 1): void {
    const curve = new THREE.CatmullRomCurve3(
      pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      false,
      'catmullrom',
      0.5,
    );
    const geo = new THREE.TubeGeometry(curve, steps ?? Math.max(4, pts.length * 4), radius, seg, false);
    this.add(mat, geo, crease);
    geo.dispose();
  }

  /** 每种材质一个几何体 */
  geometries(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [key, p] of this.pos) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor.get(key)!, 3));
      const u = this.uv.get(key);
      if (u) g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      g.computeBoundingSphere();
      out.set(key, g);
    }
    return out;
  }

  triangleCount(): number {
    let n = 0;
    for (const p of this.pos.values()) n += p.length / 9;
    return n;
  }
}
