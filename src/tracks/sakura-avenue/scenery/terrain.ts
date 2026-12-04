import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from '../../../render/textures';
import type { Track } from '../../../sim/track';
import { vnoise } from '../../shared/noise';
import { BANK_TOP, BANK_Y, BED_Y, BRIDGE, FLOWER_FIELDS, HILLS, PLAZAS, POND, RIVER, WATER_Y } from './layout';
import { type Kit, type Near, type TrackIndex, clamp, fbm, lerp, makeNear, polylineDist, rnd, smoothstep } from './util';

export interface Ground {
  /** 地形网格 */
  mesh: THREE.Mesh;
  /** 地形高度，和网格三角面一致（摆放物件用） */
  height(x: number, z: number): number;
  /** 解析高度，不经过网格 */
  raw(x: number, z: number): number;
  /** 到最近水体（河、池）岸线的距离，水里为负 */
  waterDist(x: number, z: number): number;
  /** 河面贴图，update 里滚动 */
  waterTex: THREE.Texture;
}

/** 一条坐标轴：中间等距，向两端按等比放大，省掉远处的顶点 */
function axis(lo: number, hi: number, fine: number, margin: number, growth: number): number[] {
  const n = Math.max(1, Math.round((hi - lo) / fine));
  const step = (hi - lo) / n;
  const mid: number[] = [];
  for (let i = 0; i <= n; i++) mid.push(lo + i * step);
  const head: number[] = [];
  let s = step;
  let p = lo;
  while (p > lo - margin) {
    s *= growth;
    p -= s;
    head.push(p);
  }
  const tail: number[] = [];
  s = step;
  p = hi;
  while (p < hi + margin) {
    s *= growth;
    p += s;
    tail.push(p);
  }
  return head.reverse().concat(mid, tail);
}

function findCell(arr: readonly number[], v: number): number {
  let lo = 0;
  let hi = arr.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid]! <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const GRASS_A = new THREE.Color('#7fb565');
const GRASS_B = new THREE.Color('#a9d27a');
const GRASS_C = new THREE.Color('#5f9c58');
const HILL_A = new THREE.Color('#5a9a5c');
const HILL_B = new THREE.Color('#47855a');
const BLOSSOM = new THREE.Color('#e6a9bf');
const PETAL = new THREE.Color('#f6cdd9');
const RAPE = new THREE.Color('#ecd54a');
const PAVE = new THREE.Color('#c2b198');
const SAND = new THREE.Color('#cdbb9c');
const BED = new THREE.Color('#3c5c63');

function drawGrassDetail(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f1f1ec';
  ctx.fillRect(0, 0, w, h);
  const r = rnd(7);
  for (let i = 0; i < 5200; i++) {
    const v = 200 + Math.floor(r() * 55);
    ctx.fillStyle = `rgba(${v - 14},${v},${v - 20},0.55)`;
    const s = 1 + r() * 2.4;
    ctx.fillRect(r() * w, r() * h, s, s * (1 + r() * 2));
  }
  // 草里零星的小野花
  const petals = ['#ffffff', '#fff3b0', '#ffd3e0', '#ffe9f0'];
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = petals[Math.floor(r() * petals.length)]!;
    ctx.beginPath();
    ctx.arc(r() * w, r() * h, 0.9 + r() * 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawWater(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#5bb6dc');
  g.addColorStop(0.5, '#4aa6d2');
  g.addColorStop(1, '#5bb6dc');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const r = rnd(11);
  ctx.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const x = r() * w;
    const y = r() * h;
    const len = 14 + r() * 46;
    ctx.strokeStyle = `rgba(255,255,255,${0.06 + r() * 0.16})`;
    ctx.lineWidth = 1 + r() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + len * 0.3, y - 4, x + len * 0.6, y + 4, x + len, y);
    ctx.stroke();
  }
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.4})`;
    ctx.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
}

/**
 * 地形：跟着路面起伏的草地，河道与水池，远处一圈山。
 * 路面高度在 -1.2 到 4.7 之间变化，一块平板地面会把路埋掉，所以地形在路边贴着路面，
 * 离远了才过渡到起伏的野地。
 */
export function buildTerrain(
  scene: THREE.Object3D,
  track: Track,
  index: TrackIndex,
  kit: Kit,
  low: boolean,
  sunDir: THREE.Vector3,
): Ground {
  const near: Near = makeNear();
  const n = track.n;
  const ds = track.ds;

  const bridgeFactor = (s: number): number =>
    smoothstep(BRIDGE.s0, BRIDGE.s0 + BRIDGE.ramp, s) * (1 - smoothstep(BRIDGE.s1 - BRIDGE.ramp, BRIDGE.s1, s));

  // 路面高程场：桥下那一段换成岸面高度，其余是路面贴地高度
  const step = 3;
  const m = Math.ceil(n / step);
  const fx = new Float32Array(m);
  const fz = new Float32Array(m);
  const fy = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    const j = i * step;
    fx[i] = track.px[j]!;
    fz[i] = track.pz[j]!;
    fy[i] = lerp(track.py[j]! - 0.45, BANK_Y, bridgeFactor(j * ds));
  }
  const follow = (x: number, z: number): number => {
    let sw = 0;
    let sy = 0;
    for (let i = 0; i < m; i++) {
      const dx = x - fx[i]!;
      const dz = z - fz[i]!;
      const d2 = dx * dx + dz * dz + 9;
      const w = 1 / (d2 * d2);
      sw += w;
      sy += w * fy[i]!;
    }
    return sy / sw;
  };

  const waterDist = (x: number, z: number): number => {
    const pe = Math.hypot((x - POND.x) / POND.rx, (z - POND.z) / POND.rz);
    return Math.min(polylineDist(x, z, RIVER), (pe - 1) * Math.min(POND.rx, POND.rz));
  };

  const carve = (x: number, z: number): number => {
    const river = BED_Y + (BANK_TOP - BED_Y) * smoothstep(5, 14, polylineDist(x, z, RIVER));
    const pe = Math.hypot((x - POND.x) / POND.rx, (z - POND.z) / POND.rz);
    // 池底在中心抬起成小岛
    const pond = BED_Y + (BANK_TOP - BED_Y) * smoothstep(0.74, 1.06, pe) + 5.2 * (1 - smoothstep(0.1, 0.24, pe));
    return Math.min(river, pond);
  };

  const raw = (x: number, z: number): number => {
    index.nearest(x, z, near);
    const rho = near.dist;
    const wd = waterDist(x, z);
    const v = smoothstep(14, 120, wd);
    // 野地只向上起伏：离赛道越远越高，外圈抬成一道山梁把网格边缘藏起来
    let wild = -0.5 + (0.3 + 0.034 * Math.min(rho, 460)) * fbm(x / 170 + 3.1, z / 170 - 1.7) * v;
    wild += 0.00011 * Math.max(0, rho - 230) ** 2;
    for (const b of HILLS) wild += b.h * Math.exp(-((x - b.x) ** 2 + (z - b.z) ** 2) / (b.r * b.r));
    const blend = smoothstep(near.hw + 1.2, near.hw + 30, rho);
    const h = blend >= 1 ? wild : lerp(follow(x, z), wild, blend);
    // 只在河道和池塘附近下切：离水 5 米内照旧钳到河床 / 池底，14 米外完全放开，
    // 中间过渡，免得把远处的小丘和山梁一起削平
    return lerp(Math.min(h, carve(x, z)), h, smoothstep(5, 14, wd));
  };

  // ------------------------------------------------------------ 网格
  const b = track.bounds;
  const pad = 70;
  const fine = low ? 9 : 4.6;
  const xs = axis(b.minX - pad, b.maxX + pad, fine, 620, 1.13);
  const zs = axis(b.minZ - pad, b.maxZ + pad, fine, 620, 1.13);
  const nx = xs.length;
  const nz = zs.length;
  const H = new Float32Array(nx * nz);
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  const c = new THREE.Color();
  const tmp = new THREE.Color();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i]!;
      const z = zs[j]!;
      const k = j * nx + i;
      const h = raw(x, z);
      H[k] = h;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / 7;
      uv[k * 2 + 1] = z / 7;

      // ---- 顶点色：草地 → 远山 → 路边落花 → 花田 / 广场 → 水边
      const rho = near.dist;
      const hw = near.hw;
      const n1 = fbm(x / 55, z / 55, 3);
      c.copy(GRASS_A).lerp(GRASS_B, n1).lerp(GRASS_C, vnoise(x / 9, z / 9) * 0.3);
      if (rho > 110) {
        const far = smoothstep(110, 320, rho);
        tmp.copy(HILL_A).lerp(HILL_B, n1);
        c.lerp(tmp, far);
        // 远山上成片的樱林
        const grove = smoothstep(0.52, 0.72, fbm(x / 120 + 7, z / 120 - 3)) * 0.42;
        c.lerp(BLOSSOM, far * grove);
      }
      const edge = 1 - smoothstep(hw + 1, hw + 15, rho);
      c.lerp(PETAL, edge * (0.22 + 0.4 * vnoise(x / 6, z / 6)));
      for (const f of FLOWER_FIELDS) {
        const e = Math.hypot((x - f.x) / f.rx, (z - f.z) / f.rz);
        c.lerp(RAPE, (1 - smoothstep(0.7, 1.0, e)) * 0.9);
      }
      for (const p of PLAZAS) {
        const e = Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz);
        c.lerp(PAVE, (1 - smoothstep(0.8, 1.0, e)) * 0.95);
      }
      if (h < -0.9) {
        c.lerp(SAND, smoothstep(-0.9, -1.7, h));
        c.lerp(BED, smoothstep(-1.9, -3.6, h));
      }
      col[k * 3] = c.r;
      col[k * 3 + 1] = c.g;
      col[k * 3 + 2] = c.b;
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let q = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const bb = a + 1;
      const cc = a + nx;
      const dd = cc + 1;
      idx[q++] = a;
      idx[q++] = cc;
      idx[q++] = bb;
      idx[q++] = bb;
      idx[q++] = cc;
      idx[q++] = dd;
    }
  }
  const geo = kit.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const detail = kit.own(canvasTexture(256, 256, drawGrassDetail, { repeat: true, anisotropy: 8 }));
  const mat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.96, metalness: 0 }));
  const mesh = kit.add(scene, new THREE.Mesh(geo, mat));
  mesh.name = 'terrain';
  mesh.receiveShadow = true;

  // 和网格三角面（沿 b–c 对角线剖分）一致的插值
  const height = (x: number, z: number): number => {
    const i = findCell(xs, x);
    const j = findCell(zs, z);
    const u = clamp((x - xs[i]!) / (xs[i + 1]! - xs[i]!), 0, 1);
    const v = clamp((z - zs[j]!) / (zs[j + 1]! - zs[j]!), 0, 1);
    const a = H[j * nx + i]!;
    const bb = H[j * nx + i + 1]!;
    const cc = H[(j + 1) * nx + i]!;
    const dd = H[(j + 1) * nx + i + 1]!;
    return u + v <= 1 ? a + (bb - a) * u + (cc - a) * v : dd + (cc - dd) * (1 - u) + (bb - dd) * (1 - v);
  };

  // ------------------------------------------------------------ 水面
  const waterTex = kit.own(canvasTexture(256, 256, drawWater, { repeat: true, anisotropy: 8 }));
  const wGeo = kit.own(new THREE.PlaneGeometry(660, 1700));
  wGeo.rotateX(-Math.PI / 2);
  const wUv = wGeo.getAttribute('uv');
  for (let i = 0; i < wUv.count; i++) wUv.setXY(i, wUv.getX(i) * (660 / 26), wUv.getY(i) * (1700 / 26));
  const wMat = kit.own(
    new THREE.MeshStandardMaterial({ map: waterTex, roughness: 0.2, metalness: 0.05, transparent: true, opacity: 0.9, envMapIntensity: 0.7 }),
  );
  const water = kit.add(scene, new THREE.Mesh(wGeo, wMat));
  water.position.set(175, WATER_Y, 880);
  water.name = 'water';
  water.renderOrder = 1;

  // ------------------------------------------------------------ 远景：山环 + 雪顶主峰 + 托底圆盘
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const r = rnd(2024);
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, base: THREE.Color, top: THREE.Color, snowLine: number): void => {
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    const p = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const cc = new Float32Array(p.count * 3);
    let yMax = -Infinity;
    let yMin = Infinity;
    for (let i = 0; i < p.count; i++) {
      yMax = Math.max(yMax, p.getY(i));
      yMin = Math.min(yMin, p.getY(i));
    }
    for (let i = 0; i < p.count; i++) {
      const t = (p.getY(i) - yMin) / (yMax - yMin || 1);
      c.copy(base).lerp(top, t);
      // 雪线参差一点
      const snow = snowLine < 1 ? smoothstep(snowLine - 0.05, snowLine + 0.05, t + (vnoise(p.getX(i) * 0.02, p.getZ(i) * 0.02) - 0.5) * 0.16) : 0;
      c.lerp(tmp.set(0xffffff), snow);
      const lit = 0.74 + 0.26 * Math.max(0, nrm.getX(i) * sunDir.x + nrm.getY(i) * sunDir.y + nrm.getZ(i) * sunDir.z);
      cc[i * 3] = c.r * lit;
      cc[i * 3 + 1] = c.g * lit;
      cc[i * 3 + 2] = c.b * lit;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    parts.push(g);
  };
  // 山体：截顶圆锥加噪声，顶部起伏成山脊；近一圈矮、远一圈高，颜色越远越淡
  const mountain = (dist: number, ang: number, h: number, rad: number, seed: number): THREE.BufferGeometry => {
    const g = new THREE.CylinderGeometry(rad * 0.1, rad, h, 10, 4, true);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const t = (y + h / 2) / h;
      const k = 0.72 + 0.56 * vnoise(Math.atan2(z, x) * 1.9 + seed, t * 2.6 + seed * 0.7);
      p.setXYZ(i, x * k, y + (vnoise(x * 0.004 + seed, z * 0.004 - seed) - 0.5) * h * 0.5 * t, z * k);
    }
    g.rotateY(seed);
    g.translate(cx + Math.cos(ang) * dist, h / 2 - 30, cz + Math.sin(ang) * dist);
    return g;
  };
  const N = low ? 16 : 24;
  for (let ring = 0; ring < 2; ring++) {
    for (let k = 0; k < N; k++) {
      const ang = ((k + ring * 0.5) / N) * Math.PI * 2 + r() * 0.16;
      const h = ring === 0 ? 120 + r() * 150 : 280 + r() * 260;
      const rad = h * (2.0 + r() * 0.9);
      const dist = (ring === 0 ? 1750 : 2700) + rad + r() * 320;
      paint(
        mountain(dist, ang, h, rad, k * 3.7 + ring * 11),
        new THREE.Color(ring === 0 ? '#6f8fbf' : '#93a9d8'),
        new THREE.Color(ring === 0 ? '#a9bbe2' : '#cdd7f2'),
        ring === 0 ? 1 : 0.86,
      );
    }
  }
  {
    // 雪顶主峰：正对主直道的方向（+z），跑起来一抬头就能看到
    const g = new THREE.CylinderGeometry(22, 640, 480, 12, 6, true);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k2 = 1 + (vnoise(p.getX(i) * 0.006 + 5, p.getZ(i) * 0.006) - 0.5) * 0.42 * (1 - (y + 240) / 480);
      p.setX(i, p.getX(i) * k2);
      p.setZ(i, p.getZ(i) * k2);
    }
    g.translate(250, 480 / 2 - 30, 1750);
    paint(g, new THREE.Color('#7f93c8'), new THREE.Color('#b9c6ea'), 0.56);
  }
  const mGeo = kit.own(mergeGeometries(parts, false)!);
  for (const p of parts) p.dispose();
  const mMat = kit.own(new THREE.MeshBasicMaterial({ vertexColors: true }));
  const mountains = kit.add(scene, new THREE.Mesh(mGeo, mMat));
  mountains.name = 'mountains';
  mountains.frustumCulled = false;

  const sGeo = kit.own(new THREE.CircleGeometry(3800, 40));
  sGeo.rotateX(-Math.PI / 2);
  const sMat = kit.own(new THREE.MeshBasicMaterial({ color: 0x86b070 }));
  const skirt = kit.add(scene, new THREE.Mesh(sGeo, sMat));
  skirt.position.set(cx, WATER_Y - 0.7, cz);
  skirt.name = 'skirt';

  return { mesh, height, raw, waterDist, waterTex };
}
