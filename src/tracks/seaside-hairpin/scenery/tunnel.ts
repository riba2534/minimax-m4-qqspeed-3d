import * as THREE from 'three';
import { canvasTexture } from '../../../render/textures';
import type { Track, TrackFrame } from '../../../sim/track';
import { THEME } from '../theme';
import type { Terrain } from './terrain';
import { clamp, type Kit } from './util';

/** 拱形隧道：内壁拱筒 + 两端的洞门墙 + 灯带和顶灯。洞顶的山体在 terrain.ts 的洞顶片里。 */
const SPRING = 3.4;
const RISE = 4.4;
const ARC_SEGS = 22;
/** 洞门墙和拱筒都从洞口线往外探出 1.5 m，和洞顶片的前沿对齐 */
const FACE_OUT = 1.5;

interface OutlinePoint {
  d: number;
  y: number;
  /** 指向洞内（路面中心）的法线 */
  nd: number;
  ny: number;
  /** 沿轮廓的累计长度占比 0..1 */
  v: number;
}

function outline(a: number): OutlinePoint[] {
  const raw: { d: number; y: number; ox: number; oy: number }[] = [];
  const add = (d: number, y: number, ox: number, oy: number): void => {
    const l = Math.hypot(ox, oy) || 1;
    raw.push({ d, y, ox: ox / l, oy: oy / l });
  };
  add(-a, -0.4, -1, 0);
  for (let k = 0; k <= ARC_SEGS; k++) {
    const th = Math.PI - (Math.PI * k) / ARC_SEGS;
    const c = Math.cos(th);
    const s = Math.sin(th);
    // 椭圆弧的外法线 ∝ (cosθ / 半宽, sinθ / 矢高)
    add(a * c, SPRING + RISE * s, c / a, s / RISE);
  }
  add(a, -0.4, 1, 0);
  let total = 0;
  const acc: number[] = [0];
  for (let i = 1; i < raw.length; i++) {
    total += Math.hypot(raw[i]!.d - raw[i - 1]!.d, raw[i]!.y - raw[i - 1]!.y);
    acc.push(total);
  }
  return raw.map((p, i) => ({ d: p.d, y: p.y, nd: -p.ox, ny: -p.oy, v: acc[i]! / total }));
}

/** 手工拼网格的小工具：顶点带法线和 UV，四边形按给定朝向自动定绕序。 */
class Geo {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, w);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number, nx: number, ny: number, nz: number): void {
    const P = this.pos;
    const ux = P[b * 3]! - P[a * 3]!;
    const uy = P[b * 3 + 1]! - P[a * 3 + 1]!;
    const uz = P[b * 3 + 2]! - P[a * 3 + 2]!;
    const vx = P[c * 3]! - P[a * 3]!;
    const vy = P[c * 3 + 1]! - P[a * 3 + 1]!;
    const vz = P[c * 3 + 2]! - P[a * 3 + 2]!;
    const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    if (dot >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number, nx: number, ny: number, nz: number): void {
    this.tri(a, b, c, nx, ny, nz);
    this.tri(a, c, d, nx, ny, nz);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function drawBore(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // 画布纵向 = 绕拱一圈：底部暗、拱顶亮
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#16181e');
  g.addColorStop(0.14, '#2b303a');
  g.addColorStop(0.5, '#4b515d');
  g.addColorStop(0.86, '#2b303a');
  g.addColorStop(1, '#16181e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // 衬砌分缝
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  for (let x = 0; x < w; x += 64) ctx.fillRect(x, 0, 3, h);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let x = 3; x < w; x += 64) ctx.fillRect(x, 0, 2, h);
  // 墙脚的反光带
  ctx.fillStyle = '#cfc9b0';
  ctx.fillRect(0, h * 0.175, w, h * 0.016);
  ctx.fillRect(0, h * 0.809, w, h * 0.016);
  // 渗水和烟熏的随机污迹
  let seed = 7;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.04 + rnd() * 0.08})`;
    ctx.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 40, 4 + rnd() * 30);
  }
}

function drawBoreGlow(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // 自发光贴图：模拟顶灯把拱顶照亮
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#000000');
  g.addColorStop(0.2, '#1c1a18');
  g.addColorStop(0.5, '#8a7a62');
  g.addColorStop(0.8, '#1c1a18');
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (let x = 0; x < w; x += 64) ctx.fillRect(x, 0, 3, h);
}

function drawStone(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#a59c8e';
  ctx.fillRect(0, 0, w, h);
  const rows = 8;
  const rh = h / rows;
  let seed = 11;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let r = 0; r < rows; r++) {
    const cols = 4;
    const cw = w / cols;
    const off = r % 2 === 0 ? 0 : cw / 2;
    for (let c = -1; c <= cols; c++) {
      const l = 0.82 + rnd() * 0.3;
      ctx.fillStyle = `rgb(${Math.round(178 * l)},${Math.round(168 * l)},${Math.round(152 * l)})`;
      ctx.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.12})`;
    ctx.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 3, 2 + rnd() * 3);
  }
}

/** 隧道总成。返回 null 表示赛道没有隧道。 */
export function buildTunnel(track: Track, terrain: Terrain, kit: Kit): void {
  const feat = track.features.find((f) => f.type === 'tunnel');
  if (!feat || feat.type !== 'tunnel') return;
  const { s0, s1 } = feat;
  const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  track.frameAt(s0, f);
  const a = f.hw + 0.9;
  const pts = outline(a);

  const bore = new Geo();
  const strips = new Geo();
  const stone = new Geo();
  const trim = new Geo();
  const lampSpots: { p: THREE.Vector3; yaw: number }[] = [];
  /** 截面上的点 (d, y) → 世界坐标，s 处 */
  const at = (s: number, d: number, y: number, out: THREE.Vector3): THREE.Vector3 => {
    track.frameAt(s, f);
    return out.set(f.x + f.rx * d, f.y + y, f.z + f.rz * d);
  };
  /** 灯位：位置 + 朝向（灯的长边横在路面上） */
  const spot = (s: number, d: number, y: number): void => {
    track.frameAt(s, f);
    lampSpots.push({ p: new THREE.Vector3(f.x + f.rx * d, f.y + y, f.z + f.rz * d), yaw: Math.atan2(f.tx, f.tz) });
  };
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();

  // ------------------------------------------------------------ 拱筒
  const stations = Math.ceil((s1 - s0 + 2 * FACE_OUT) / 4);
  const rings: number[][] = [];
  for (let k = 0; k <= stations; k++) {
    const s = s0 - FACE_OUT + ((s1 - s0 + 2 * FACE_OUT) * k) / stations;
    track.frameAt(s, f);
    const ring: number[] = [];
    for (const o of pts) {
      ring.push(
        bore.v(f.x + f.rx * o.d, f.y + o.y, f.z + f.rz * o.d, f.rx * o.nd, o.ny, f.rz * o.nd, (s - s0) / 8, o.v),
      );
    }
    rings.push(ring);
  }
  for (let k = 0; k < stations; k++) {
    for (let i = 0; i < pts.length - 1; i++) {
      const o = pts[i]!;
      bore.quad(rings[k]![i]!, rings[k + 1]![i]!, rings[k + 1]![i + 1]!, rings[k]![i + 1]!, f.rx * o.nd, o.ny, f.rz * o.nd);
    }
  }

  // ------------------------------------------------------------ 灯带：两侧起拱线上一条青色光带
  for (const side of [-1, 1]) {
    const d = side * (a - 0.07);
    const y0 = SPRING - 0.32;
    const y1 = SPRING - 0.06;
    let prev: [number, number] | null = null;
    for (let k = 0; k <= stations; k++) {
      const s = s0 - FACE_OUT + ((s1 - s0 + 2 * FACE_OUT) * k) / stations;
      track.frameAt(s, f);
      const lo = strips.v(f.x + f.rx * d, f.y + y0, f.z + f.rz * d, -f.rx * side, 0, -f.rz * side);
      const hi = strips.v(f.x + f.rx * d, f.y + y1, f.z + f.rz * d, -f.rx * side, 0, -f.rz * side);
      if (prev) strips.quad(prev[0], lo, hi, prev[1], -f.rx * side, 0, -f.rz * side);
      prev = [lo, hi];
    }
  }

  // ------------------------------------------------------------ 顶灯
  for (let s = s0 + 6; s < s1 - 2; s += 12) spot(s, 0, SPRING + RISE - 0.16);

  // ------------------------------------------------------------ 洞门墙
  const portal = (sFace: number, dir: number): void => {
    const roof = terrain.roof;
    if (!roof) return;
    const sFront = sFace + dir * FACE_OUT;
    track.frameAt(sFront, f);
    const roadY = f.y;
    const nx = f.tx * dir;
    const nz = f.tz * dir;
    const half = roof.half;
    // 墙顶对齐洞顶片的前沿；洞口以外的部分从地表以下 0.8 m 起砌
    const top = (d: number): number => terrain.roofTop(sFront, d) - roadY;
    const foot = (d: number): number => terrain.sample(f.x + f.rx * d, f.z + f.rz * d) - 0.8 - roadY;
    const cols: { d: number; yb: number }[] = [];
    const side = 7;
    for (let k = 0; k <= side; k++) cols.push({ d: -half + ((half - a) * k) / side, yb: -1.2 });
    for (let k = 0; k <= ARC_SEGS; k++) {
      const th = Math.PI - (Math.PI * k) / ARC_SEGS;
      cols.push({ d: a * Math.cos(th), yb: SPRING + RISE * Math.sin(th) });
    }
    for (let k = 0; k <= side; k++) cols.push({ d: a + ((half - a) * k) / side, yb: -1.2 });
    for (const c of cols) if (Math.abs(c.d) > a + 1e-6) c.yb = foot(c.d);

    const lo: number[] = [];
    const hi: number[] = [];
    for (const c of cols) {
      const x = f.x + f.rx * c.d;
      const z = f.z + f.rz * c.d;
      const t = Math.max(top(c.d), c.yb + 0.6);
      lo.push(stone.v(x, roadY + c.yb, z, nx, 0, nz, c.d / 5, c.yb / 5));
      hi.push(stone.v(x, roadY + t, z, nx, 0, nz, c.d / 5, t / 5));
    }
    for (let j = 0; j < cols.length - 1; j++) {
      if (Math.abs(cols[j + 1]!.d - cols[j]!.d) < 1e-6) continue;
      stone.quad(lo[j]!, lo[j + 1]!, hi[j + 1]!, hi[j]!, nx, 0, nz);
    }

    // 拱圈：洞口外沿一圈浅色的边
    const ring = 1.25;
    track.frameAt(sFront + dir * 0.08, f);
    let prevIn = -1;
    let prevOut = -1;
    for (const o of pts) {
      const vi = trim.v(f.x + f.rx * o.d, f.y + o.y, f.z + f.rz * o.d, nx, 0, nz);
      const vo = trim.v(
        f.x + f.rx * (o.d - o.nd * ring),
        f.y + o.y - o.ny * ring,
        f.z + f.rz * (o.d - o.nd * ring),
        nx,
        0,
        nz,
      );
      if (prevIn >= 0) trim.quad(prevIn, vi, vo, prevOut, nx, 0, nz);
      prevIn = vi;
      prevOut = vo;
    }
    // 压顶：墙面顶上探出的一条边
    track.frameAt(sFront + dir * 0.22, f);
    let prevB = -1;
    let prevT = -1;
    for (let j = 0; j < cols.length; j++) {
      const c = cols[j]!;
      const x = f.x + f.rx * c.d;
      const z = f.z + f.rz * c.d;
      const t = Math.max(top(c.d), c.yb + 0.6);
      const vb = trim.v(x, roadY + t - 0.55, z, nx, 0, nz);
      const vt = trim.v(x, roadY + t + 0.3, z, nx, 0, nz);
      // 最外一段已经埋进山体，不做压顶（否则会在山坡上露出一条细线）
      if (prevB >= 0 && Math.abs(c.d) < half - 3 && Math.abs(c.d - cols[j - 1]!.d) > 1e-6) trim.quad(prevB, vb, vt, prevT, nx, 0, nz);
      prevB = vb;
      prevT = vt;
    }
    // 门灯
    for (const sgn of [-1, 1]) spot(sFront + dir * 0.5, sgn * (a + 2.6), 4.6);
  };
  portal(s0, -1);
  portal(s1, 1);

  // ------------------------------------------------------------ 材质与网格
  const boreTex = kit.own(canvasTexture(512, 256, drawBore, { repeat: true, anisotropy: 8 }));
  const glowTex = kit.own(canvasTexture(64, 256, drawBoreGlow, { repeat: true }));
  const boreMat = kit.own(
    new THREE.MeshStandardMaterial({
      map: boreTex,
      emissiveMap: glowTex,
      emissive: new THREE.Color(1, 1, 1),
      emissiveIntensity: 0.6,
      roughness: 0.72,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
  );
  const boreMesh = new THREE.Mesh(kit.own(bore.build()), boreMat);
  boreMesh.name = 'tunnel-bore';
  kit.add(boreMesh);

  const stripMat = kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(THEME.wall.neon).multiplyScalar(2.2), side: THREE.DoubleSide }));
  const stripMesh = new THREE.Mesh(kit.own(strips.build()), stripMat);
  stripMesh.name = 'tunnel-strips';
  kit.add(stripMesh);

  const stoneTex = kit.own(canvasTexture(256, 256, drawStone, { repeat: true, anisotropy: 8 }));
  const stoneMat = kit.own(new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.92, metalness: 0 }));
  const stoneMesh = new THREE.Mesh(kit.own(stone.build()), stoneMat);
  stoneMesh.name = 'tunnel-portal';
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  kit.add(stoneMesh);

  const trimMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xe9e2d4, roughness: 0.6, metalness: 0.05 }));
  const trimMesh = new THREE.Mesh(kit.own(trim.build()), trimMat);
  trimMesh.name = 'tunnel-trim';
  kit.add(trimMesh);

  const lampGeo = kit.own(new THREE.BoxGeometry(1.7, 0.14, 0.5));
  const lampMat = kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.8, 0.5).multiplyScalar(2.6) }));
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, lampSpots.length);
  const m4 = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  lampSpots.forEach((lp, i) => {
    qt.setFromAxisAngle(up, lp.yaw);
    lamps.setMatrixAt(i, m4.compose(lp.p, qt, new THREE.Vector3(1, 1, 1)));
  });
  lamps.instanceMatrix.needsUpdate = true;
  lamps.computeBoundingSphere();
  lamps.name = 'tunnel-lamps';
  kit.own(lamps);
  kit.add(lamps);
}
