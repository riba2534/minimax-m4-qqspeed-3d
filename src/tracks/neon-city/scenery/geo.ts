import * as THREE from 'three';
import type { Track } from '../../../sim/track';

export type RGB = readonly [number, number, number];
export type V3 = readonly [number, number, number];
export type UVRect = readonly [number, number, number, number];
export type UV = readonly [number, number];

export const WHITE: RGB = [1, 1, 1];
const FULL_UV: UVRect = [0, 0, 1, 1];

/** 十六进制颜色 → 线性 RGB，可再乘亮度倍数（> 1 的部分会被泛光提取出来） */
export function neon(hex: number, gain = 1): RGB {
  const c = new THREE.Color(hex);
  return [c.r * gain, c.g * gain, c.b * gain];
}

export const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * 静态几何的拼装器：把很多小零件攒进一个 BufferGeometry，一次绘制。
 * 赛道场景的物件都是程序生成的，逐个 Mesh 会有几百个 draw call，
 * 按材质合并后整条赛道只占几十个。
 */
export class Geo {
  private pos: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  private n = 0;

  get vertexCount(): number {
    return this.n;
  }

  /**
   * 四边形。p0 = 左下、p1 = 右下、p2 = 右上、p3 = 左上（从正面看），
   * 正面法线 = (p1 - p0) × (p3 - p0)。
   */
  quad(p0: V3, p1: V3, p2: V3, p3: V3, uv: UVRect = FULL_UV, c: RGB = WHITE, cTop: RGB = c): this {
    const b = this.n;
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    this.uv.push(uv[0], uv[1], uv[1], uv[2], uv[2], uv[3], uv[0], uv[3]);
    this.col.push(c[0], c[1], c[2], c[1], c[1], c[2], cTop[0], cTop[1], cTop[2], cTop[0], cTop[1], cTop[2]);
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.n += 4;
    return this;
  }

  /** 四边形，四个顶点各带自己的贴图坐标 */
  quad4(p0: V3, p1: V3, p2: V3, p3: V3, uv0: UV, uv1: UV, uv2: UV, uv3: UV, c: RGB = WHITE, cTop: RGB = c): this {
    const b = this.n;
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
    this.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1], uv3[0], uv3[1]);
    this.col.push(c[0], c[1], c[2], c[1], c[1], c[2], cTop[0], cTop[1], cTop[2], cTop[0], cTop[1], cTop[2]);
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.n += 4;
    return this;
  }

  /** 三角形，逆时针为正面 */
  tri(p0: V3, p1: V3, p2: V3, uv0: UV, uv1: UV, uv2: UV, c: RGB = WHITE): this {
    const b = this.n;
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    this.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
    this.col.push(c[0], c[1], c[2], c[1], c[1], c[2], c[2], c[2], c[2]);
    this.idx.push(b, b + 1, b + 2);
    this.n += 3;
    return this;
  }

  /** 朝上的水平矩形（中心 + 半宽 + 半深 + 朝向），用于贴地面的光斑 */
  floor(cx: number, y: number, cz: number, hw: number, hd: number, yaw: number, uv: UVRect = FULL_UV, c: RGB = WHITE): this {
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const p = (a: number, b: number): V3 => [cx + rx * a + fx * b, y, cz + rz * a + fz * b];
    return this.quad(p(-hw, -hd), p(-hw, hd), p(hw, hd), p(hw, -hd), uv, c);
  }

  /** 朝 (nx, nz) 方向竖立的矩形（招牌、广告牌）：从正面看，宽沿水平方向，贴图正立 */
  panel(cx: number, y0: number, cz: number, nx: number, nz: number, w: number, h: number, uv: UVRect = FULL_UV, c: RGB = WHITE): this {
    const l = Math.hypot(nx, nz) || 1;
    const rx = (nz / l) * (w / 2);
    const rz = (-nx / l) * (w / 2);
    return this.quad([cx - rx, y0, cz - rz], [cx + rx, y0, cz + rz], [cx + rx, y0 + h, cz + rz], [cx - rx, y0 + h, cz - rz], uv, c);
  }

  /** 朝上的水平矩形（中心 + 宽 + 深 + 朝向），楼顶、平台用 */
  top(cx: number, y: number, cz: number, w: number, d: number, yaw: number, uv: UVRect = FULL_UV, c: RGB = WHITE): this {
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const p = (a: number, b: number): V3 => [cx + rx * a + fx * b, y, cz + rz * a + fz * b];
    return this.quad(p(-w / 2, -d / 2), p(-w / 2, d / 2), p(w / 2, d / 2), p(w / 2, -d / 2), uv, c);
  }

  /**
   * 竖直长方体。yaw 是正面法线的朝向角：正面法线 = (sin yaw, 0, cos yaw)。
   * 侧面贴图由 side(面宽, 面高, 面序号) 给出；面序号 0 前 1 右 2 后 3 左。
   * faces 是要生成的面：1 前 2 右 4 后 8 左 16 顶 32 底，默认全部。
   */
  box(
    cx: number,
    y0: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    yaw: number,
    o: {
      side?: (width: number, height: number, face: number) => UVRect;
      faces?: number;
      color?: RGB;
      /** 四个侧面各自的颜色（朝向月光的一面亮一点） */
      colors?: readonly RGB[];
      topColor?: RGB;
      /** 顶部顶点颜色相对底部的倍数，用来给立面做上暗下亮的渐变 */
      shade?: number;
    } = {},
  ): this {
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const hw = w / 2;
    const hd = d / 2;
    const y1 = y0 + h;
    const c = o.color ?? WHITE;
    const ct = o.shade ? mul(c, o.shade) : c;
    const at = (a: number, b: number, y: number): V3 => [cx + rx * a + fx * b, y, cz + rz * a + fz * b];
    // 四个角：0 后左 1 后右 2 前右 3 前左；按 前 → 右 → 后 → 左 的顺序走一圈，法线都朝外
    const lo = [at(-hw, -hd, y0), at(hw, -hd, y0), at(hw, hd, y0), at(-hw, hd, y0)];
    const hi = [at(-hw, -hd, y1), at(hw, -hd, y1), at(hw, hd, y1), at(-hw, hd, y1)];
    const faces = o.faces ?? 63;
    const side = o.side;
    for (let k = 0; k < 4; k++) {
      if (!(faces & (1 << k))) continue;
      const a = lo[(7 - k) % 4]!;
      const b = lo[(6 - k) % 4]!;
      const fc = o.colors ? o.colors[k]! : c;
      this.quad(a, b, hi[(6 - k) % 4]!, hi[(7 - k) % 4]!, side ? side(k % 2 === 0 ? w : d, h, k) : FULL_UV, fc, o.shade ? mul(fc, o.shade) : fc);
    }
    const tc = o.topColor ?? ct;
    if (faces & 16) this.quad(hi[0]!, hi[3]!, hi[2]!, hi[1]!, FULL_UV, tc);
    if (faces & 32) this.quad(lo[0]!, lo[1]!, lo[2]!, lo[3]!, FULL_UV, c);
    return this;
  }

  /** 从 a 到 b 拉一根方管（霓虹灯管、钢梁） */
  beam(a: V3, b: V3, t: number, c: RGB = WHITE): this {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return this;
    // 找一个与轴垂直的参考方向
    let ux = -dz;
    let uz = dx;
    let ul = Math.hypot(ux, uz);
    if (ul < 1e-4) {
      ux = 1;
      uz = 0;
      ul = 1;
    }
    ux /= ul;
    uz /= ul;
    const h = t / 2;
    // 截面四个角：u 方向（水平）与 v = 轴 × u
    const vx = (dy * uz) / len;
    const vy = (dz * ux - dx * uz) / len;
    const vz = (-dy * ux) / len;
    const p = (base: V3, su: number, sv: number): V3 => [base[0] + ux * h * su + vx * h * sv, base[1] + vy * h * sv, base[2] + uz * h * su + vz * h * sv];
    const A = [p(a, -1, -1), p(a, 1, -1), p(a, 1, 1), p(a, -1, 1)];
    const B = [p(b, -1, -1), p(b, 1, -1), p(b, 1, 1), p(b, -1, 1)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(A[j]!, B[j]!, B[i]!, A[i]!, FULL_UV, c);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** 统一登记几何体 / 材质 / 贴图，dispose 时一次释放干净 */
export class Kit {
  readonly root = new THREE.Group();
  private readonly items: { dispose(): void }[] = [];

  own<T extends { dispose(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }

  mesh(geo: Geo | THREE.BufferGeometry, mat: THREE.Material, name = ''): THREE.Mesh {
    const g = geo instanceof Geo ? this.own(geo.build()) : this.own(geo);
    const m = new THREE.Mesh(g, this.own(mat));
    m.name = name;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    this.root.add(m);
    return m;
  }

  add<T extends THREE.Object3D>(obj: T): T {
    this.root.add(obj);
    return obj;
  }

  finish(scene: THREE.Scene): void {
    this.root.name = 'neon-city-scenery';
    scene.add(this.root);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const i of this.items) i.dispose();
    this.items.length = 0;
  }
}

/**
 * 加色混合的材质不能直接吃场景雾：雾会把颜色往雾色混，等于在远处凭空加亮。
 * 这里改成按雾的浓度衰减亮度。
 */
export function additiveFog(mat: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  mat.fog = true;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      /* glsl */ `
#ifdef USE_FOG
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  gl_FragColor.rgb *= 1.0 - fogFactor;
#endif`,
    );
  };
  return mat;
}

const CELL = 40;
const cellKey = (ix: number, iz: number): number => (ix + 2048) * 4096 + (iz + 2048);

/** 赛道占用情况查询：摆建筑、路灯时用来避开路面 */
export class TrackField {
  private readonly cells = new Map<number, number[]>();
  private readonly n: number;

  constructor(readonly track: Track) {
    this.n = track.n;
    for (let i = 0; i < track.n; i++) {
      const k = cellKey(Math.floor(track.px[i]! / CELL), Math.floor(track.pz[i]! / CELL));
      let list = this.cells.get(k);
      if (!list) this.cells.set(k, (list = []));
      list.push(i);
    }
  }

  /** 到中心线的最近水平距离、该处路面高度与半宽；40 m 以外返回 dist = 40 */
  nearest(x: number, z: number, out: { dist: number; y: number; hw: number }): void {
    const { px, pz, py, hw } = this.track;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let best = CELL * CELL;
    let bi = -1;
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(cellKey(ix, iz));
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
    if (bi < 0) {
      out.dist = CELL;
      out.y = 0;
      out.hw = 0;
      return;
    }
    out.dist = Math.sqrt(best);
    out.y = py[bi]!;
    out.hw = hw[bi]!;
  }

  /** (x, z) 离路面边缘是否至少 margin 米 */
  clear(x: number, z: number, margin: number): boolean {
    const { px, pz, hw } = this.track;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const list = this.cells.get(cellKey(ix, iz));
        if (!list) continue;
        for (const i of list) {
          const dx = x - px[i]!;
          const dz = z - pz[i]!;
          const reach = hw[i]! + margin;
          if (dx * dx + dz * dz < reach * reach) return false;
        }
      }
    }
    return true;
  }

  /** 朝向任意的矩形占地是否离路面足够远（沿四条边和中心取样） */
  rectClear(cx: number, cz: number, w: number, d: number, yaw: number, margin: number): boolean {
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const hw = w / 2;
    const hd = d / 2;
    const nx = Math.max(1, Math.ceil(w / 8));
    const nz = Math.max(1, Math.ceil(d / 8));
    for (let i = 0; i <= nx; i++) {
      const a = -hw + (w * i) / nx;
      if (!this.clear(cx + rx * a - fx * hd, cz + rz * a - fz * hd, margin)) return false;
      if (!this.clear(cx + rx * a + fx * hd, cz + rz * a + fz * hd, margin)) return false;
    }
    for (let i = 1; i < nz; i++) {
      const b = -hd + (d * i) / nz;
      if (!this.clear(cx - rx * hw + fx * b, cz - rz * hw + fz * b, margin)) return false;
      if (!this.clear(cx + rx * hw + fx * b, cz + rz * hw + fz * b, margin)) return false;
    }
    return this.clear(cx, cz, margin);
  }
}

export interface Footprint {
  x: number;
  z: number;
  w: number;
  d: number;
  yaw: number;
  stamp: number;
}

/** 楼栋占地登记表：防止楼和楼互相穿插 */
export class Lots {
  private readonly cells = new Map<number, Footprint[]>();
  private stamp = 0;

  constructor(private readonly cell = 48) {}

  private key(ix: number, iz: number): number {
    return (ix + 2048) * 4096 + (iz + 2048);
  }

  /** 与已有建筑都不重叠（留 gap 米缝隙）才登记并返回 true */
  tryAdd(f: Footprint, gap: number): boolean {
    const r = Math.hypot(f.w, f.d) / 2 + 40 + gap;
    const x0 = Math.floor((f.x - r) / this.cell);
    const x1 = Math.floor((f.x + r) / this.cell);
    const z0 = Math.floor((f.z - r) / this.cell);
    const z1 = Math.floor((f.z + r) / this.cell);
    const stamp = ++this.stamp;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const list = this.cells.get(this.key(ix, iz));
        if (!list) continue;
        for (const o of list) {
          if (o.stamp === stamp) continue;
          o.stamp = stamp;
          if (separated(f, o, gap)) continue;
          return false;
        }
      }
    }
    const rr = Math.hypot(f.w, f.d) / 2;
    for (let ix = Math.floor((f.x - rr) / this.cell); ix <= Math.floor((f.x + rr) / this.cell); ix++) {
      for (let iz = Math.floor((f.z - rr) / this.cell); iz <= Math.floor((f.z + rr) / this.cell); iz++) {
        const k = this.key(ix, iz);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(f);
      }
    }
    return true;
  }
}

/** 两个朝向不同的矩形在某个轴上的投影是否分开（分离轴定理） */
function separated(a: Footprint, b: Footprint, gap: number): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const axes: [number, number][] = [
    [Math.cos(a.yaw), -Math.sin(a.yaw)],
    [Math.sin(a.yaw), Math.cos(a.yaw)],
    [Math.cos(b.yaw), -Math.sin(b.yaw)],
    [Math.sin(b.yaw), Math.cos(b.yaw)],
  ];
  const ext = (f: Footprint, ax: number, az: number): number =>
    (f.w / 2) * Math.abs(Math.cos(f.yaw) * ax - Math.sin(f.yaw) * az) + (f.d / 2) * Math.abs(Math.sin(f.yaw) * ax + Math.cos(f.yaw) * az);
  for (const [ax, az] of axes) {
    if (Math.abs(dx * ax + dz * az) > ext(a, ax, az) + ext(b, ax, az) + gap) return true;
  }
  return false;
}

export interface TrackFrameLike {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  slope: number;
  hw: number;
  curv: number;
}

export const makeFrame = (): TrackFrameLike => ({ s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 });

/**
 * 沿赛道拉一条带子（人行道、导向牌、隧道壁）。
 * row 给出每个截面上的两个点 a、b 和沿程贴图坐标 u。
 * 不翻转时正面法线 = (b - a) × 前进方向：a 在左 b 在右时朝上，a 在下 b 在上时朝左（-r）。
 * 翻转时法线相反。
 */
export function trackStrip(
  geo: Geo,
  track: Track,
  s0: number,
  s1: number,
  step: number,
  row: (f: TrackFrameLike, i: number) => { a: V3; b: V3; u: number },
  color: RGB = WHITE,
  flip = false,
): void {
  const f = makeFrame();
  const n = Math.max(1, Math.round((s1 - s0) / step));
  let prev = row(track.frameAt(s0, f), 0);
  for (let i = 1; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const cur = row(track.frameAt(s, f), i);
    if (flip) geo.quad4(cur.b, prev.b, prev.a, cur.a, [cur.u, 1], [prev.u, 1], [prev.u, 0], [cur.u, 0], color);
    else geo.quad4(prev.a, prev.b, cur.b, cur.a, [prev.u, 0], [prev.u, 1], [cur.u, 1], [cur.u, 0], color);
    prev = cur;
  }
}
