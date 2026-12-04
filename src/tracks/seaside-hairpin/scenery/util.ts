import * as THREE from 'three';
import type { Track } from '../../../sim/track';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 整数格点哈希 → [0, 1) */
export function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 二维值噪声，输出 [0, 1] */
export function vnoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

export function fbm(x: number, z: number, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x, z);
    norm += amp;
    x = x * 2.03 + 17.3;
    z = z * 2.03 - 9.1;
    amp *= 0.5;
  }
  return sum / norm;
}

export interface Nearest {
  /** 到中心线的水平距离；附近没有赛道时为 Infinity */
  dist: number;
  /** 弧长 */
  s: number;
  /** 带符号横向偏移，右为正 */
  d: number;
  /** 路面高度（不含飞坡） */
  y: number;
  hw: number;
}

/**
 * 赛道中心线的空间哈希。摆场景物件时要问「这里离赛道多远」，
 * 逐点遍历 1100 多个采样太慢，按 40 m 的格子分桶后只查相邻 9 格。
 */
export class TrackIndex {
  private readonly cell = 40;
  private readonly buckets = new Map<number, number[]>();

  constructor(readonly track: Track) {
    const { px, pz, n } = track;
    for (let i = 0; i < n; i++) {
      const k = this.key(Math.floor(px[i]! / this.cell), Math.floor(pz[i]! / this.cell));
      const b = this.buckets.get(k);
      if (b) b.push(i);
      else this.buckets.set(k, [i]);
    }
  }

  private key(cx: number, cz: number): number {
    return (cx + 2048) * 4096 + (cz + 2048);
  }

  /** 离 (x, z) 最近的赛道点。保证 40 m 以内一定能找到。 */
  nearest(x: number, z: number, out: Nearest): Nearest {
    const { px, pz, py, rx, rz, hw, n, ds } = this.track;
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = -1;
    let bestD2 = Infinity;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const b = this.buckets.get(this.key(cx + ox, cz + oz));
        if (!b) continue;
        for (const i of b) {
          const dx = x - px[i]!;
          const dz = z - pz[i]!;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = i;
          }
        }
      }
    }
    if (best < 0) {
      out.dist = Infinity;
      out.s = 0;
      out.d = 0;
      out.y = 0;
      out.hw = 0;
      return out;
    }
    // 投影到相邻两段上，距离才连续（不会随采样点一跳一跳）
    let dist2 = Infinity;
    let bs = 0;
    let bd = 0;
    let by = 0;
    let bhw = 0;
    for (const a of [(best - 1 + n) % n, best]) {
      const b = (a + 1) % n;
      const ax = px[a]!;
      const az = pz[a]!;
      const ex = px[b]! - ax;
      const ez = pz[b]! - az;
      const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1);
      const qx = ax + ex * t;
      const qz = az + ez * t;
      const dx = x - qx;
      const dz = z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 < dist2) {
        dist2 = d2;
        bs = (a + t) * ds;
        by = lerp(py[a]!, py[b]!, t);
        bhw = lerp(hw[a]!, hw[b]!, t);
        bd = dx * lerp(rx[a]!, rx[b]!, t) + dz * lerp(rz[a]!, rz[b]!, t);
      }
    }
    out.dist = Math.sqrt(dist2);
    out.s = bs % this.track.length;
    out.d = bd;
    out.y = by;
    out.hw = bhw;
    return out;
  }
}

/** 场景物件的登记簿：dispose 时把加进场景的东西全部删掉并释放。 */
export class Kit {
  readonly root = new THREE.Group();
  private readonly items: { dispose(): void }[] = [];

  constructor(name: string) {
    this.root.name = name;
  }

  own<T extends { dispose(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }

  add<T extends THREE.Object3D>(o: T): T {
    this.root.add(o);
    return o;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const i of this.items) i.dispose();
    this.items.length = 0;
  }
}

/** 把一堆变换写进 InstancedMesh */
export function setInstances(
  mesh: THREE.InstancedMesh,
  list: { m: THREE.Matrix4; c?: THREE.Color }[],
): void {
  list.forEach((it, i) => {
    mesh.setMatrixAt(i, it.m);
    if (it.c) mesh.setColorAt(i, it.c);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/** 位置 + 欧拉角(YXZ) + 缩放 → 矩阵 */
export function trs(x: number, y: number, z: number, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

/**
 * 把一张规则网格（xs × zs 个顶点）按 block × block 格切成若干块，每块一个 Mesh、各带包围球，
 * three 的视锥裁剪才会生效。所有块共用同一份顶点缓冲（只各有一份索引），GPU 上还是一份数据。
 * keep 返回 false 的格子不建（地形沉在海面下的、海面被陆地盖住的），整块都没有格子就不建这个块。
 */
export function chunkGrid(
  kit: Kit,
  name: string,
  xs: number[],
  zs: number[],
  yAt: (i: number, j: number) => number,
  attrs: Record<string, THREE.BufferAttribute>,
  material: THREE.Material,
  block: number,
  keep: (i: number, j: number) => boolean,
): THREE.Mesh[] {
  const nx = xs.length;
  const nz = zs.length;
  const meshes: THREE.Mesh[] = [];
  for (let bj = 0; bj < nz - 1; bj += block) {
    for (let bi = 0; bi < nx - 1; bi += block) {
      const i1 = Math.min(bi + block, nx - 1);
      const j1 = Math.min(bj + block, nz - 1);
      const idx: number[] = [];
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let j = bj; j <= j1; j++) {
        for (let i = bi; i <= i1; i++) {
          const y = yAt(i, j);
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      for (let j = bj; j < j1; j++) {
        for (let i = bi; i < i1; i++) {
          if (!keep(i, j)) continue;
          const a = j * nx + i;
          const b = a + 1;
          const d = a + nx;
          const e = d + 1;
          idx.push(a, d, b, b, d, e);
        }
      }
      if (idx.length === 0) continue;
      const geo = kit.own(new THREE.BufferGeometry());
      for (const key in attrs) geo.setAttribute(key, attrs[key]!);
      geo.setIndex(idx);
      const box = new THREE.Box3(new THREE.Vector3(xs[bi]!, y0, zs[bj]!), new THREE.Vector3(xs[i1]!, y1, zs[j1]!));
      geo.boundingBox = box;
      // 顶点着色器里可能有几十厘米的起伏，包围球放大 1 m 留余量
      geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      geo.boundingSphere.radius += 1;
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = name;
      meshes.push(mesh);
    }
  }
  return meshes;
}

/** 坐标轴：core 段密、island 段稍疏、往外按 growth 倍放大到 far（地形和海面共用） */
export function axis2(coreMin: number, coreMax: number, coreStep: number, islandMin: number, islandMax: number, islandStep: number, far: number, growth: number): number[] {
  const out: number[] = [];
  for (let v = coreMin; v <= coreMax + 1e-6; v += coreStep) out.push(v);
  for (let v = coreMax + islandStep; v <= islandMax + 1e-6; v += islandStep) out.push(v);
  const head: number[] = [];
  for (let v = coreMin - islandStep; v >= islandMin - 1e-6; v -= islandStep) head.push(v);
  let s = islandStep;
  let v = islandMax;
  while (v < far) {
    s *= growth;
    v += s;
    out.push(v);
  }
  s = islandStep;
  v = islandMin;
  while (v > -far) {
    s *= growth;
    v -= s;
    head.push(v);
  }
  return head.reverse().concat(out);
}
