import * as THREE from 'three';
import type { Rng } from '../../../core/rng';
import { canvasTexture } from '../../../render/textures';
import type { Track, TrackFrame } from '../../../sim/track';
import { TOWN, landInfo, type Terrain } from './terrain';
import { TrackIndex, lerp, setInstances, smoothstep, trs, type Kit, type Nearest } from './util';

/** 摆东西用：沿赛道摆、按任意点摆，都先问「离赛道够远吗」。 */
export class Placer {
  private readonly near: Nearest = { dist: Infinity, s: 0, d: 0, y: 0, hw: 0 };
  private readonly f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  private readonly proj = { idx: 0, s: 0, d: 0 };

  constructor(
    readonly track: Track,
    readonly index: TrackIndex,
    readonly terrain: Terrain,
    readonly rng: Rng,
  ) {}

  /** (x, z) 到最近的赛道边缘的净距（任何路段都算）；附近没有赛道返回 999 */
  clearance(x: number, z: number): number {
    this.index.nearest(x, z, this.near);
    return this.near.dist === Infinity ? 999 : this.near.dist - this.near.hw;
  }

  /** 任意点落位：离赛道边缘至少 minClear、不在水里，返回地面高度；不合法返回 null */
  ground(x: number, z: number, minClear: number, minY = 0.8): number | null {
    if (this.clearance(x, z) < minClear) return null;
    const y = this.terrain.sample(x, z);
    return y >= minY ? y : null;
  }

  /** 在不在隧道口和洞顶上（那里不能种树、摆路灯） */
  inTunnel(s: number, d: number): boolean {
    const roof = this.terrain.roof;
    return !!roof && s > roof.s0 - 6 && s < roof.s1 + 6 && Math.abs(d) < roof.half + 4;
  }

  /** 这个点是不是在洞顶片上（那里不能种东西，会从隧道顶上穿出来） */
  onRoof(x: number, z: number): boolean {
    const roof = this.terrain.roof;
    if (!roof) return false;
    this.track.project(x, z, -1, this.proj);
    return this.proj.s > roof.s0 - 4 && this.proj.s < roof.s1 + 4 && Math.abs(this.proj.d) < roof.half + 4;
  }

  /**
   * 沿赛道 (s, d) 落位：地面高度和行车面高度差不能超过 maxStep（否则是在边坡上）。
   * 行车面默认用 heightAt（含飞坡）：飞坡顶起 3 m 的那一段，地面比行车面低太多，物件自然就不会摆上去。
   * withRamp = false 时按基础路面算，只用来判断「旧规则下这里会不会摆东西」（见 lampSpots / palmSpots）。
   */
  along(
    s: number,
    d: number,
    minClear: number,
    maxStep = 1.3,
    withRamp = true,
  ): { x: number; y: number; z: number; yaw: number; tx: number; tz: number; rx: number; rz: number; roadY: number } | null {
    const f = this.track.frameAt(s, this.f);
    const x = f.x + f.rx * d;
    const z = f.z + f.rz * d;
    const roadY = withRamp ? this.track.heightAt(s) : f.y;
    if (this.inTunnel(s, d)) return null;
    const y = this.ground(x, z, minClear);
    if (y === null || Math.abs(y - roadY) > maxStep) return null;
    return { x, y, z, yaw: Math.atan2(f.tx, f.tz), tx: f.tx, tz: f.tz, rx: f.rx, rz: f.rz, roadY };
  }
}

export interface Seg {
  s0: number;
  s1: number;
  len: number;
  /** 曲率符号：右弯为正，直道为 0 */
  sign: number;
}

/** 找出赛道上满足条件（按曲率）的连续区段，跳过太短的 */
export function segments(track: Track, test: (curv: number) => boolean, minLen: number): Seg[] {
  const { n, ds, curv } = track;
  // 从一个不满足条件的位置开始扫，区间就不会被起点切断
  let start = 0;
  while (start < n && test(curv[start]!)) start++;
  const out: Seg[] = [];
  if (start >= n) return out;
  let i = 0;
  while (i < n) {
    const j = (start + i) % n;
    if (!test(curv[j]!)) {
      i++;
      continue;
    }
    let len = 0;
    let sum = 0;
    while (i + len < n && test(curv[(start + i + len) % n]!)) {
      sum += curv[(start + i + len) % n]!;
      len++;
    }
    if (len * ds >= minLen) {
      const s0 = ((start + i) % n) * ds;
      out.push({ s0, s1: s0 + len * ds, len: len * ds, sign: Math.sign(sum) });
    }
    i += len;
  }
  return out;
}

/** 位置 + 朝向（绕 Y）+ 缩放 → 实例矩阵 */
const inst = (x: number, y: number, z: number, yaw: number, s = 1, sy = s): THREE.Matrix4 => trs(x, y, z, yaw, s, sy, s);

// ---------------------------------------------------------------- 棕榈树
export function palmGeometries(): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const H = 8;
  const BEND = 1.3;
  const RINGS = 7;
  const RAD = 6;
  const tp: number[] = [];
  const tc: number[] = [];
  const ti: number[] = [];
  for (let i = 0; i <= RINGS; i++) {
    const t = i / RINGS;
    const r = lerp(0.3, 0.15, t) * (i === 0 ? 1.4 : 1);
    for (let k = 0; k < RAD; k++) {
      const a = (k / RAD) * Math.PI * 2;
      tp.push(BEND * t * t + Math.cos(a) * r, H * t, Math.sin(a) * r);
      const band = i % 2 === 0 ? 1 : 0.72;
      tc.push(0.2 * band, 0.14 * band, 0.09 * band);
    }
  }
  for (let i = 0; i < RINGS; i++) {
    for (let k = 0; k < RAD; k++) {
      const a = i * RAD + k;
      const b = i * RAD + ((k + 1) % RAD);
      ti.push(a, a + RAD, b, b, a + RAD, b + RAD);
    }
  }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  trunk.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
  trunk.setIndex(ti);
  trunk.computeVertexNormals();

  // 叶子：每片是一条从树冠向外、先扬后垂的带子，中脉高、两侧垂下去
  const lp: number[] = [];
  const lc: number[] = [];
  const li: number[] = [];
  const FRONDS = 10;
  const SEG = 6;
  for (let f = 0; f < FRONDS; f++) {
    const az = (f / FRONDS) * Math.PI * 2 + (f % 2) * 0.3;
    const len = 3.3 + 0.5 * (f % 3);
    const lift = f % 2 === 0 ? 0.66 : 0.4;
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    const base = lp.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const u = s / SEG;
      const out = len * u * 0.92;
      const up = len * (lift * u - 0.92 * u * u);
      const w = 0.6 * Math.pow(1 - u, 0.55) * (0.35 + 0.65 * smoothstep(0, 0.2, u)) + 0.03;
      const cx = BEND + dx * out;
      const cy = H + up;
      const cz = dz * out;
      lp.push(cx + dz * w, cy - 0.3 * w, cz - dx * w, cx, cy, cz, cx - dz * w, cy - 0.3 * w, cz + dx * w);
      const g = lerp(0.75, 1.25, u);
      lc.push(0.05 * g, 0.17 * g, 0.04 * g, 0.09 * g, 0.24 * g, 0.05 * g, 0.05 * g, 0.17 * g, 0.04 * g);
    }
    for (let s = 0; s < SEG; s++) {
      const a = base + s * 3;
      const b = a + 3;
      li.push(a, b, b + 1, a, b + 1, a + 1, a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
  leaves.setIndex(li);
  leaves.computeVertexNormals();
  return { trunk, leaves };
}

export interface PalmSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 整体缩放 */
  sc: number;
  /** 高度方向的额外缩放 */
  sy: number;
  /** 沿赛道的弧长（只对沿赛道种的那几棵有意义） */
  s: number;
  /** 叶子颜色的明暗系数（取随机数的顺序要和位置一致，后面摆的东西才不会被挤乱） */
  tint: number;
  warm: number;
}

/** 棕榈的位置：直道两侧、发卡弯内侧的小平台、海滩上零星几棵 */
export function palmSpots(p: Placer, low: boolean): PalmSpot[] {
  const { rng, track } = p;
  const spots: PalmSpot[] = [];
  // at 为 null 表示「旧规则下这里会种，但按行车面算太高」：随机数照样取，只是最后不种
  const add = (at: { x: number; y: number; z: number } | null, sc: number, yaw: number, s: number): void => {
    const sy = sc * (0.9 + rng.next() * 0.25);
    const tint = 0.85 + rng.next() * 0.35;
    const warm = 0.95 + rng.next() * 0.1;
    if (at) spots.push({ x: at.x, y: at.y, z: at.z, yaw, sc, sy, s, tint, warm });
  };
  const straights = segments(track, (c) => Math.abs(c) < 1 / 300, 50);
  const step = low ? 52 : 26;
  for (const seg of straights) {
    for (let s = seg.s0 + 12; s < seg.s1 - 8; s += step) {
      for (const side of [-1, 1]) {
        // 短直道只种一侧，免得和弯道里的东西挤在一起
        if (seg.len < 110 && side !== (Math.round(s / step) % 2 === 0 ? 1 : -1)) continue;
        const hw = track.halfWidthAt(s);
        const sj = s + rng.range(-4, 4);
        const d = side * (hw + 3.9 + rng.range(0, 1.8));
        const sc = rng.range(0.8, 1.25);
        const yaw = rng.range(0, Math.PI * 2);
        // 和路灯同理：按基础路面也会种的位置照常取随机数，飞坡上被刷掉的树不取，后面的摆位才不变
        if (p.along(sj, d, 3.2, 1.3, false)) add(p.along(sj, d, 3.2), sc, yaw, s);
      }
    }
  }
  // 发卡弯内侧的小平台：一个弯两三棵
  for (const seg of segments(track, (c) => Math.abs(c) > 1 / 45, 40)) {
    const mid = (seg.s0 + seg.s1) / 2;
    for (let k = 0; k < (low ? 1 : 3); k++) {
      const s = mid + rng.range(-12, 12);
      const d = -seg.sign * rng.range(11, 16);
      if (p.along(s, d, 4, 1.3, false)) add(p.along(s, d, 4), rng.range(0.9, 1.3), rng.range(0, Math.PI * 2), s);
    }
  }
  // 海滩上零星几棵
  for (let k = 0; k < (low ? 14 : 34); k++) {
    const x = rng.range(-270, 170);
    const z = rng.range(318, 340);
    const y = p.ground(x, z, 4, 1.3);
    if (y !== null) add({ x, y, z }, rng.range(0.75, 1.1), rng.range(0, Math.PI * 2), -1);
  }
  return spots;
}

export function buildPalms(p: Placer, kit: Kit, low: boolean): void {
  const list = palmSpots(p, low).map((t) => ({
    m: inst(t.x, t.y - 0.2, t.z, t.yaw, t.sc, t.sy),
    c: new THREE.Color(t.tint, t.tint * t.warm, t.tint * 0.9),
  }));
  const g = palmGeometries();
  const trunkMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  const leafMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }));
  const trunk = new THREE.InstancedMesh(kit.own(g.trunk), trunkMat, list.length);
  const leaves = new THREE.InstancedMesh(kit.own(g.leaves), leafMat, list.length);
  setInstances(trunk, list);
  setInstances(leaves, list);
  for (const m of [trunk, leaves]) {
    m.castShadow = true;
    m.receiveShadow = true;
    kit.own(m);
    kit.add(m);
  }
  trunk.name = 'palm-trunks';
  leaves.name = 'palm-leaves';
}

// ---------------------------------------------------------------- 路灯
/** 灯杆到路边的距离：灯臂长 1.9 m、灯头再探出 0.5 m（放大后最多 2.11 m），杆子离路边 3.2 m 时灯头尖还在半宽 + 1 m 以外 */
const LAMP_OFFSET = 3.2;

export interface LampSpot {
  x: number;
  y: number;
  z: number;
  /** 灯臂伸向路面 */
  yaw: number;
  sc: number;
  s: number;
  /** 灯杆在路的哪一侧（右为正） */
  side: number;
  hw: number;
}

/** 路灯的位置：直道上左右交错，发卡弯外侧各三盏。飞坡段因为高度校验自然被跳过。 */
export function lampSpots(p: Placer, low: boolean): LampSpot[] {
  const { rng, track } = p;
  const spots: LampSpot[] = [];
  const put = (s: number, side: number): void => {
    const hw = track.halfWidthAt(s);
    // 随机数只在「按基础路面、旧间距也会立灯」的位置取：飞坡上被刷掉的灯不取，
    // 这样后面礁石、树、房子拿到的随机序列和改之前一样，摆位不变
    const sc = p.along(s, side * (hw + 1.9), 1.4, 1.0, false) ? 0.95 + rng.next() * 0.12 : 1;
    const at = p.along(s, side * (hw + LAMP_OFFSET), 1.4, 1.0);
    if (!at) return;
    // 灯臂伸向路面：本地 +x → -side × 右向
    spots.push({ x: at.x, y: at.y, z: at.z, yaw: Math.atan2(side * at.rz, -side * at.rx), sc, s, side, hw });
  };
  const gap = low ? 64 : 32;
  for (const seg of segments(track, (c) => Math.abs(c) < 1 / 300, 50)) {
    const g = seg.len > 150 ? gap : gap * 1.5;
    for (let s = seg.s0 + 10; s < seg.s1 - 6; s += g) {
      put(s, -1);
      put(s + g / 2, 1);
    }
  }
  // 发卡弯外侧各三盏，把弯道照出来
  for (const seg of segments(track, (c) => Math.abs(c) > 1 / 45, 40)) {
    for (let k = 0; k < (low ? 1 : 3); k++) put(seg.s0 + ((k + 0.5) / 3) * seg.len, -seg.sign);
  }
  return spots;
}

export function buildLamps(p: Placer, kit: Kit, low: boolean): void {
  const spots = lampSpots(p, low);
  const mats = spots.map((l) => inst(l.x, l.y - 0.1, l.z, l.yaw, l.sc));
  const poleGeo = kit.own(new THREE.CylinderGeometry(0.07, 0.11, 7, 6).translate(0, 3.5, 0));
  const armGeo = kit.own(new THREE.BoxGeometry(1.9, 0.08, 0.08).translate(0.9, 6.95, 0));
  const poleMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.5, metalness: 0.6 }));
  const pole = new THREE.InstancedMesh(poleGeo, poleMat, mats.length);
  const arm = new THREE.InstancedMesh(armGeo, poleMat, mats.length);
  const headGeo = kit.own(new THREE.BoxGeometry(0.95, 0.12, 0.36).translate(1.5, 6.86, 0));
  const headMat = kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.84, 0.56).multiplyScalar(2.6) }));
  const head = new THREE.InstancedMesh(headGeo, headMat, mats.length);
  setInstances(pole, mats.map((m) => ({ m })));
  setInstances(arm, mats.map((m) => ({ m })));
  setInstances(head, mats.map((m) => ({ m })));
  for (const m of [pole, arm, head]) {
    kit.own(m);
    kit.add(m);
  }
  pole.castShadow = true;
  pole.name = 'lamp-poles';
  arm.name = 'lamp-arms';
  head.name = 'lamp-heads';
}

// ---------------------------------------------------------------- 礁石
function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    // 同一个顶点在不同三角形里各出现一次：按位置取哈希，重复的才会一起变形
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const k = 0.7 + 0.55 * (h - Math.floor(h));
    pos.setXYZ(i, x * k, y * k * 0.85, z * k);
  }
  g.computeVertexNormals();
  return g;
}

export function buildRocks(p: Placer, kit: Kit, low: boolean): void {
  const { rng, terrain } = p;
  const list: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const info = { h: 0, u: 0, rim: 0, town: 0, peak: 0, stack: 0 };
  const add = (x: number, z: number, size: number, wet: boolean): void => {
    const y = p.ground(x, z, 2.6, -1.6);
    if (y === null) return;
    const l = 0.55 + rng.next() * 0.5;
    const c = wet ? new THREE.Color(0.2 * l, 0.18 * l, 0.17 * l) : new THREE.Color(0.5 * l, 0.42 * l, 0.36 * l);
    list.push({
      m: trs(x, y - 0.25 * size, z, rng.range(0, 6.28), size * rng.range(0.8, 1.5), size * rng.range(0.55, 1.05), size * rng.range(0.8, 1.4), rng.range(-0.3, 0.3), rng.range(-0.3, 0.3)),
      c,
    });
  };
  const dens = low ? 0.5 : 1;
  // 海岸线：近处（赛道看得到的南岸）多，远处少
  for (let k = 0; k < 520 * dens; k++) {
    const near = k % 10 < 7;
    const x = near ? rng.range(-620, 260) : rng.range(-900, 620);
    const z = near ? rng.range(300, 470) : rng.range(-900, 470);
    const u = landInfo(x, z, info).u;
    if (u < -24 || u > 7) continue;
    add(x, z, rng.range(0.7, 3.4) * (u < 0 ? 1.25 : 1), u < 4);
  }
  // 发卡群的陡坎上
  for (let k = 0; k < 260 * dens; k++) {
    const x = rng.range(-10, 205);
    const z = rng.range(48, 325);
    const steep = Math.abs(terrain.sample(x + 2.5, z) - terrain.sample(x - 2.5, z)) + Math.abs(terrain.sample(x, z + 2.5) - terrain.sample(x, z - 2.5));
    if (steep < 1.5) continue;
    add(x, z, rng.range(0.5, 1.7), false);
  }
  // 岬角
  for (let k = 0; k < 110 * dens; k++) {
    const x = rng.range(-470, -265);
    const z = rng.range(300, 455);
    const u = landInfo(x, z, info).u;
    if (u < -28 || u > 32) continue;
    add(x, z, rng.range(0.8, 3.2), u < 4);
  }
  const geo = kit.own(rockGeometry());
  const mat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true }));
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  setInstances(mesh, list);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'rocks';
  kit.own(mesh);
  kit.add(mesh);
}

// ---------------------------------------------------------------- 发卡弯导向牌
function drawChevron(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#ffd23f';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#16181d';
  for (let i = 0; i < 3; i++) {
    const x = w * (0.08 + i * 0.3);
    ctx.beginPath();
    ctx.moveTo(x, h * 0.1);
    ctx.lineTo(x + w * 0.12, h * 0.1);
    ctx.lineTo(x + w * 0.26, h * 0.5);
    ctx.lineTo(x + w * 0.12, h * 0.9);
    ctx.lineTo(x, h * 0.9);
    ctx.lineTo(x + w * 0.14, h * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#16181d';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);
}

export function buildHairpinSigns(p: Placer, kit: Kit): void {
  const { track } = p;
  const boards: THREE.Matrix4[] = [];
  const posts: THREE.Matrix4[] = [];
  const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  for (const seg of segments(track, (c) => Math.abs(c) > 1 / 45, 40)) {
    // 弯道外侧；牌面朝路心，箭头顺着车流方向
    const side = -seg.sign;
    const count = 6;
    for (let k = 0; k < count; k++) {
      const s = seg.s0 + seg.len * (0.12 + (0.8 * k) / (count - 1));
      track.frameAt(s, f);
      const d = side * (f.hw + 2.7);
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      const y = p.ground(x, z, 1.6);
      if (y === null) continue;
      const yaw = Math.atan2(-side * f.rx, -side * f.rz);
      boards.push(trs(x, y + 1.75, z, yaw, 1, 1, 1, 0, side > 0 ? Math.PI : 0));
      posts.push(trs(x, y - 0.1, z, yaw));
    }
  }
  const tex = kit.own(canvasTexture(256, 128, drawChevron, { anisotropy: 8 }));
  const boardGeo = kit.own(new THREE.PlaneGeometry(2.7, 1.35));
  const boardMat = kit.own(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.3, 1.3, 1.3), side: THREE.DoubleSide }));
  const board = new THREE.InstancedMesh(boardGeo, boardMat, boards.length);
  setInstances(board, boards.map((m) => ({ m })));
  board.name = 'hairpin-signs';
  kit.own(board);
  kit.add(board);
  const postGeo = kit.own(new THREE.BoxGeometry(0.1, 1.9, 0.1).translate(0, 0.95, -0.06));
  const postMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.6, metalness: 0.5 }));
  const post = new THREE.InstancedMesh(postGeo, postMat, posts.length * 2);
  const ms: { m: THREE.Matrix4 }[] = [];
  for (const m of posts) {
    for (const sx of [-1, 1]) ms.push({ m: m.clone().multiply(new THREE.Matrix4().makeTranslation(sx * 1.05, 0, 0)) });
  }
  setInstances(post, ms);
  post.name = 'hairpin-sign-posts';
  kit.own(post);
  kit.add(post);
}

// ---------------------------------------------------------------- 灌木和树
/** 阔叶树 / 灌木：台地和小岛山坡上撒一些，别让画面只剩一片平地 */
export function buildVegetation(p: Placer, kit: Kit, low: boolean): void {
  const { rng, terrain, track } = p;
  const bushes: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const trees: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const trunks: THREE.Matrix4[] = [];
  const bushCols = [0x4f6a35, 0x6b7a3a, 0x3f5a30, 0x7d8444, 0x556b2f, 0x8a8a4a];
  const treeCols = [0x2f4a2a, 0x3d5a30, 0x4a6a35, 0x35502c];
  const b = track.bounds;
  const tries = low ? 520 : 1150;
  for (let k = 0; k < tries; k++) {
    // 六成撒在赛道周围，四成撒在岛上别处
    const near = k % 5 < 3;
    const x = near ? rng.range(b.minX - 70, b.maxX + 70) : rng.range(-760, 520);
    const z = near ? rng.range(b.minZ - 70, b.maxZ + 60) : rng.range(-520, 330);
    if (x > TOWN.x0 - 4 && x < TOWN.x1 + 4 && z > TOWN.z0 - 4 && z < TOWN.z1 + 2) continue;
    if (p.onRoof(x, z)) continue;
    const y = p.ground(x, z, 4.5, 2.8);
    if (y === null) continue;
    const steep = Math.abs(terrain.sample(x + 2, z) - terrain.sample(x - 2, z)) + Math.abs(terrain.sample(x, z + 2) - terrain.sample(x, z - 2));
    if (steep > 1.5) continue;
    const clear = p.clearance(x, z);
    const yaw = rng.range(0, Math.PI * 2);
    if (clear > 8 && rng.chance(0.3)) {
      const h = rng.range(5, 9);
      const r = h * rng.range(0.36, 0.48);
      trunks.push(trs(x, y - 0.2, z, yaw, 1, h * 0.62, 1));
      trees.push({ m: trs(x, y + h * 0.7, z, yaw, r, r * rng.range(0.6, 0.78), r), c: new THREE.Color(rng.pick(treeCols)).multiplyScalar(rng.range(0.8, 1.15)) });
    } else {
      const s = rng.range(0.6, 1.7);
      bushes.push({ m: trs(x, y + s * 0.25, z, yaw, s * rng.range(0.9, 1.4), s * rng.range(0.55, 0.85), s * rng.range(0.9, 1.4)), c: new THREE.Color(rng.pick(bushCols)).multiplyScalar(rng.range(0.75, 1.15)) });
    }
  }
  // 灌木和树冠用同一个「石头」几何体（压扁），只是颜色和大小不同
  const blob = kit.own(rockGeometry());
  const leafMat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }));
  const bush = new THREE.InstancedMesh(blob, leafMat, bushes.length);
  setInstances(bush, bushes);
  bush.receiveShadow = true;
  bush.name = 'bushes';
  const crown = new THREE.InstancedMesh(blob, leafMat, trees.length);
  setInstances(crown, trees);
  crown.castShadow = true;
  crown.receiveShadow = true;
  crown.name = 'tree-crowns';
  const trunkGeo = kit.own(new THREE.CylinderGeometry(0.16, 0.26, 1, 6).translate(0, 0.5, 0));
  const trunkMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 0.9 }));
  const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, trunks.length);
  setInstances(trunk, trunks.map((m) => ({ m })));
  trunk.castShadow = true;
  trunk.name = 'tree-trunks';
  for (const m of [bush, crown, trunk]) {
    kit.own(m);
    kit.add(m);
  }
}
