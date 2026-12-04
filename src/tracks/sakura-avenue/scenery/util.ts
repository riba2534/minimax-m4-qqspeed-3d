import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, mod, smoothstep } from '../../../core/math';
import type { Track } from '../../../sim/track';

/** 赛道中心线最近点查询结果 */
export interface Near {
  /** 到中心线的水平距离 */
  dist: number;
  /** 最近点的弧长 */
  s: number;
  /** 在中心线哪一侧：-1 左，+1 右 */
  side: number;
  /** 最近点的路面半宽 */
  hw: number;
  /** 最近点的路面高度（不含飞坡） */
  y: number;
}

export function makeNear(): Near {
  return { dist: 0, s: 0, side: 1, hw: 0, y: 0 };
}

/**
 * 赛道中心线的空间索引：把采样点按 8 m 格子记下每格最近的一个，
 * 查询时只在它附近几段上做精确投影。场景摆放和地形都要问「离赛道多远」。
 */
export class TrackIndex {
  private readonly cell = 8;
  private readonly minX: number;
  private readonly minZ: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly best: Int32Array;

  constructor(readonly track: Track) {
    const b = track.bounds;
    this.minX = b.minX - 16;
    this.minZ = b.minZ - 16;
    this.cols = Math.ceil((b.maxX - b.minX + 32) / this.cell) + 1;
    this.rows = Math.ceil((b.maxZ - b.minZ + 32) / this.cell) + 1;
    this.best = new Int32Array(this.cols * this.rows);
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cx = this.minX + (c + 0.5) * this.cell;
        const cz = this.minZ + (r + 0.5) * this.cell;
        let bi = 0;
        let bd = Infinity;
        for (let i = 0; i < track.n; i += 2) {
          const dx = track.px[i]! - cx;
          const dz = track.pz[i]! - cz;
          const d = dx * dx + dz * dz;
          if (d < bd) {
            bd = d;
            bi = i;
          }
        }
        this.best[r * this.cols + c] = bi;
      }
    }
  }

  nearest(x: number, z: number, out: Near): Near {
    const t = this.track;
    const n = t.n;
    const c = clamp(Math.floor((x - this.minX) / this.cell), 0, this.cols - 1);
    const r = clamp(Math.floor((z - this.minZ) / this.cell), 0, this.rows - 1);
    const i0 = this.best[r * this.cols + c]!;
    let bestD = Infinity;
    let bestA = i0;
    let bestT = 0;
    for (let k = -4; k <= 4; k++) {
      const a = mod(i0 + k, n);
      const b = (a + 1) % n;
      const ax = t.px[a]!;
      const az = t.pz[a]!;
      const ex = t.px[b]! - ax;
      const ez = t.pz[b]! - az;
      const u = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      const dx = x - (ax + ex * u);
      const dz = z - (az + ez * u);
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        bestA = a;
        bestT = u;
      }
    }
    const b = (bestA + 1) % n;
    const cx = lerp(t.px[bestA]!, t.px[b]!, bestT);
    const cz = lerp(t.pz[bestA]!, t.pz[b]!, bestT);
    const rx = lerp(t.rx[bestA]!, t.rx[b]!, bestT);
    const rz = lerp(t.rz[bestA]!, t.rz[b]!, bestT);
    const lat = (x - cx) * rx + (z - cz) * rz;
    out.dist = Math.sqrt(bestD);
    out.s = mod((bestA + bestT) * t.ds, t.length);
    out.side = lat >= 0 ? 1 : -1;
    out.hw = lerp(t.hw[bestA]!, t.hw[b]!, bestT);
    out.y = lerp(t.py[bestA]!, t.py[b]!, bestT);
    return out;
  }

  /** 这个点离赛道边缘至少还有 margin 米（不压路面、不贴护栏） */
  clear(x: number, z: number, margin: number, out: Near = makeNear()): boolean {
    this.nearest(x, z, out);
    return out.dist >= out.hw + margin;
  }
}

// ---------------------------------------------------------------- 噪声

function hash2(ix: number, iz: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 二维值噪声，0..1 */
export function vnoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** 分形噪声，0..1 */
export function fbm(x: number, z: number, octaves = 4): number {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x * f + i * 17.3, z * f - i * 9.1);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** 点到折线的距离 */
export function polylineDist(x: number, z: number, pts: readonly (readonly [number, number])[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const u = clamp(((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    const d = Math.hypot(x - (a[0] + ex * u), z - (a[1] + ez * u));
    if (d < best) best = d;
  }
  return best;
}

/** 沿折线的弧长（用于河面贴图等） */
export function polylineLength(pts: readonly (readonly [number, number])[]): number {
  let len = 0;
  for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]);
  return len;
}

// ---------------------------------------------------------------- 资源登记

/** 场景里加进去的东西和它们占的资源，dispose 时一起清掉 */
export class Kit {
  private readonly items: { dispose(): void }[] = [];
  private readonly objects: THREE.Object3D[] = [];

  own<T extends { dispose(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }

  add<T extends THREE.Object3D>(parent: THREE.Object3D, obj: T): T {
    parent.add(obj);
    this.objects.push(obj);
    return obj;
  }

  dispose(): void {
    for (const o of this.objects) o.removeFromParent();
    for (const i of this.items) i.dispose();
    this.objects.length = 0;
    this.items.length = 0;
  }
}

// ---------------------------------------------------------------- 几何体拼装

export type ColorFn = (p: THREE.Vector3, out: THREE.Color) => void;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

export function colorOf(c: THREE.ColorRepresentation): ColorFn {
  const col = new THREE.Color(c);
  return (_p, out) => out.copy(col);
}

/**
 * 把许多小几何体按材质颜色拼成一个带顶点色的几何体。
 * 一个物件一种材质一次 draw call，颜色全靠顶点色区分。
 */
export class MeshBuilder {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly base = new THREE.Matrix4();

  /** 之后加的几何体都先按这个变换摆到世界里（一个物件摆一次） */
  at(x: number, y: number, z: number, rotY = 0, scale = 1): this {
    this.base.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(scale, scale, scale));
    return this;
  }

  /** pos / rot（欧拉角，弧度）/ scale 是这块几何体相对整件的变换；raw = true 时不套用 at() */
  add(
    geo: THREE.BufferGeometry,
    color: THREE.ColorRepresentation | ColorFn | undefined,
    pos: readonly [number, number, number] = [0, 0, 0],
    rot: readonly [number, number, number] = [0, 0, 0],
    scale: readonly [number, number, number] | number = 1,
    raw = false,
  ): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.deleteAttribute('uv');
    if (typeof scale === 'number') _s.set(scale, scale, scale);
    else _s.set(scale[0], scale[1], scale[2]);
    _m.compose(_p.set(pos[0], pos[1], pos[2]), _q.setFromEuler(_e.set(rot[0], rot[1], rot[2])), _s);
    if (!raw) _m.premultiply(this.base);
    g.applyMatrix4(_m);
    const posAttr = g.getAttribute('position');
    // 几何体自带顶点色（花瓣团）时不再覆盖
    if (color !== undefined || !g.getAttribute('color')) {
      const col = new Float32Array(posAttr.count * 3);
      const fn = typeof color === 'function' ? color : colorOf(color ?? 0xffffff);
      for (let i = 0; i < posAttr.count; i++) {
        fn(_p.fromBufferAttribute(posAttr, i), _c);
        col[i * 3] = _c.r;
        col[i * 3 + 1] = _c.g;
        col[i * 3 + 2] = _c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    this.parts.push(g);
    return this;
  }

  /** 两点之间的一根方梁 */
  beam(a: THREE.Vector3, b: THREE.Vector3, thick: number, color: THREE.ColorRepresentation | ColorFn, depth = thick): this {
    const len = a.distanceTo(b);
    const g = new THREE.BoxGeometry(thick, len, depth);
    _q.setFromUnitVectors(_s.set(0, 1, 0), _p.subVectors(b, a).normalize());
    _e.setFromQuaternion(_q);
    return this.add(g, color, [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], [_e.x, _e.y, _e.z], 1, true);
  }

  /** 两点之间的一根圆枝（a 端粗 r0，b 端细 r1） */
  limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, color: THREE.ColorRepresentation | ColorFn, sides = 5): this {
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, true);
    _q.setFromUnitVectors(_s.set(0, 1, 0), _p.subVectors(b, a).normalize());
    _e.setFromQuaternion(_q);
    return this.add(g, color, [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], [_e.x, _e.y, _e.z], 1, true);
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    if (!merged) throw new Error('MeshBuilder：没有可合并的几何体');
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    return merged;
  }
}

/** 摆放实例用的临时对象 */
export const tmpObj = new THREE.Object3D();

/**
 * 把一批实例按位置分块，每块一个 InstancedMesh。
 * 整条赛道的树如果只有一个 InstancedMesh，视锥裁剪就形同虚设；分块后只画看得见的那几块。
 */
export function instancedChunks<T>(
  items: readonly T[],
  cellOf: (t: T) => readonly [number, number],
  cellSize: number,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  setup: (mesh: THREE.InstancedMesh, list: readonly T[]) => void,
): THREE.InstancedMesh[] {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const c = cellOf(it);
    const key = `${Math.floor(c[0] / cellSize)},${Math.floor(c[1] / cellSize)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push(it);
  }
  const out: THREE.InstancedMesh[] = [];
  for (const list of groups.values()) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    setup(mesh, list);
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    out.push(mesh);
  }
  return out;
}

/** 0..1 的确定性伪随机（摆放用，和 ctx.rng 无关，保证每次进赛道长得一样） */
export function rnd(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export { clamp, lerp, mod, smoothstep };
