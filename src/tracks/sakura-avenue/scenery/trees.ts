import * as THREE from 'three';
import type { Track, TrackFrame } from '../../../sim/track';
import { vnoise } from '../../shared/noise';
import { BRIDGE, FLOWER_FIELDS, PLAZAS, RESERVED, TUNNEL } from './layout';
import type { Ground } from './terrain';
import { type Kit, type TrackIndex, MeshBuilder, clamp, fbm, instancedChunks, makeNear, rnd, tmpObj } from './util';

interface TreeItem {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  tint: number;
}

export interface Trees {
  /** 路旁第一排樱花树的位置：落花往这些树下撒，灯笼往这些树上挂 */
  roadside: { x: number; z: number }[];
}

const PINK_LOW = new THREE.Color('#ee8fb0');
const PINK_TOP = new THREE.Color('#ffe9f0');
const GREEN_LOW = new THREE.Color('#3c8750');
const GREEN_TOP = new THREE.Color('#93d06e');
const PINE_LOW = new THREE.Color('#2c6344');
const PINE_TOP = new THREE.Color('#4f9158');
export const BARK = '#4a342e';

/** 一团花（树冠的一个球）：顶点按方向做一点起伏，每个面随机深浅，上亮下暗 */
function blob(radius: number, detail: number, seed: number, squash: number, low: THREE.Color, high: THREE.Color): THREE.BufferGeometry {
  // detail 0：二十面体（最省）；1：细分二十面体（近景，圆润）；2：十二面体（中景）
  const g = detail === 2 ? new THREE.DodecahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, detail === 1 ? 1 : 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const r = rnd(seed);
  const c = new THREE.Color();
  let face = 0.9;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    if (i % 3 === 0) face = 0.8 + r() * 0.2;
    const k = 1 + (vnoise(x * 2.3 + seed * 0.37, z * 2.3 + y * 1.9) - 0.5) * 0.55;
    p.setXYZ(i, x * k * radius, y * k * radius * squash, z * k * radius);
    if (detail > 0) {
      const l = Math.hypot(x, y / squash, z) || 1;
      nrm.setXYZ(i, x / l, y / squash / l, z / l);
    }
    c.copy(low).lerp(high, clamp(y * 0.62 + 0.5 + (face - 0.9) * 1.6, 0, 1));
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (detail === 0) g.computeVertexNormals();
  return g;
}

/** 普通樱花树：略斜的树干 + 几根斜枝 + 伞状花团。detail 2 是散种用的低面数版 */
export function sakuraGeo(seed: number, detail: number): THREE.BufferGeometry {
  const r = rnd(seed);
  const mb = new MeshBuilder();
  const top = new THREE.Vector3((r() - 0.5) * 0.7, 2.3 + r() * 0.7, (r() - 0.5) * 0.7);
  mb.limb(new THREE.Vector3(0, -0.3, 0), top, 0.32, 0.2, BARK, 6);
  const limbs = detail === 1 ? 4 : 3;
  const blobs: number[][] = [];
  for (let i = 0; i < limbs; i++) {
    const az = (i / limbs) * Math.PI * 2 + r() * 0.8;
    const el = 0.5 + r() * 0.4;
    const len = 2.1 + r() * 1.1;
    const end = new THREE.Vector3(top.x + Math.cos(az) * Math.cos(el) * len, top.y + Math.sin(el) * len, top.z + Math.sin(az) * Math.cos(el) * len);
    mb.limb(top, end, 0.15, 0.07, BARK);
    blobs.push([end.x, end.y + 0.5, end.z, 1.55 + r() * 0.6]);
  }
  blobs.push([top.x, top.y + 2.3, top.z, 1.95]);
  if (detail === 1) blobs.push([top.x + (r() - 0.5) * 2, top.y + 1.3, top.z + (r() - 0.5) * 2, 1.5]);
  blobs.forEach(([x, y, z, rad], k) => {
    mb.add(blob(rad!, detail, seed * 7 + k, 0.78, PINK_LOW, PINK_TOP), undefined, [x!, y!, z!], [0, r() * 6, 0]);
  });
  return mb.build();
}

/** 拱廊里的树：本地 +x 朝路中心，长枝探到路面上方，路面上空的花团底面不低于 5.2 m */
function tunnelGeo(seed: number): THREE.BufferGeometry {
  const r = rnd(seed);
  const mb = new MeshBuilder();
  const top = new THREE.Vector3(1.1, 3.4, 0);
  mb.limb(new THREE.Vector3(0, -0.3, 0), top, 0.42, 0.26, BARK, 6);
  let prev = top;
  for (const [x, y, z] of [
    [2.6, 5.6, 0.9],
    [4.8, 7.2, -0.8],
    [7.0, 8.3, 0.4],
    [9.4, 9.0, -0.2],
  ] as const) {
    const p = new THREE.Vector3(x, y, z);
    mb.limb(prev, p, 0.2, 0.11, BARK);
    prev = p;
  }
  const blobs: number[][] = [
    [2.4, 6.1, 1.0, 2.0],
    [4.6, 7.5, -0.9, 2.3],
    [6.9, 8.7, 0.5, 2.4],
    [9.4, 9.6, -0.3, 2.5],
    [0.6, 7.4, 0.0, 2.3],
    [-1.6, 6.0, 1.6, 2.0],
    [-1.8, 5.8, -1.8, 2.1],
    [0.2, 5.4, -2.6, 1.8],
    [0.4, 5.6, 2.8, 1.9],
  ];
  blobs.forEach(([x, y, z, rad], k) => {
    mb.add(blob(rad!, 1, seed * 5 + k, 0.78, PINK_LOW, PINK_TOP), undefined, [x!, y!, z!], [0, r() * 6, 0]);
  });
  return mb.build();
}

/** 阔叶树（樟树的样子），远景用 */
function broadleafGeo(seed: number): THREE.BufferGeometry {
  const r = rnd(seed);
  const mb = new MeshBuilder();
  const top = new THREE.Vector3(0, 3.2, 0);
  mb.limb(new THREE.Vector3(0, -0.3, 0), top, 0.36, 0.22, '#5a4334', 5);
  for (let k = 0; k < 4; k++) {
    const az = (k / 4) * Math.PI * 2 + r();
    const d = k === 0 ? 0 : 1.5 + r() * 0.8;
    mb.add(blob(1.9 + r() * 0.7, 2, seed * 3 + k, 0.85, GREEN_LOW, GREEN_TOP), undefined, [Math.cos(az) * d, 4.4 + r() * 1.4 - (k === 0 ? 0 : 0.8), Math.sin(az) * d], [0, r() * 6, 0]);
  }
  return mb.build();
}

/** 松树，远景用 */
function pineGeo(): THREE.BufferGeometry {
  const mb = new MeshBuilder();
  mb.limb(new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 2.2, 0), 0.3, 0.2, '#5a4334', 5);
  const tiers = [
    [2.3, 3.4, 2.6],
    [1.8, 3.0, 4.6],
    [1.2, 2.8, 6.5],
  ] as const;
  for (const [rad, h, y] of tiers) {
    const g = new THREE.ConeGeometry(rad, h, 6, 1, true);
    mb.add(g, (p, out) => out.copy(PINE_LOW).lerp(PINE_TOP, clamp((p.y - y + h / 2) / h, 0, 1)), [0, y, 0]);
  }
  return mb.build();
}

/**
 * 樱花树：路两旁各两排，拱廊里换成探到路面上方的大树，场内和远山再散种一批。
 * 近处的用圆润的花团并投射树影，远处的用低面数版、不投影。
 */
export function buildTrees(scene: THREE.Object3D, track: Track, index: TrackIndex, ground: Ground, kit: Kit, low: boolean): Trees {
  const R = rnd(4242);
  const near = makeNear();
  const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 10, curv: 0 };
  const L = track.length;
  const inTunnel = (s: number): boolean => s >= L + TUNNEL.s0 && s <= L + TUNNEL.s1;
  // 牌坊和横跨路面的灯笼串所在的位置不种树
  const keepOut = [-197, -52, -32, 28, 60, 92].map((s) => (s + L) % L);
  const blocked = (x: number, z: number): boolean => {
    for (const p of PLAZAS) if (Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz) < 1) return true;
    for (const p of FLOWER_FIELDS) if (Math.hypot((x - p.x) / p.rx, (z - p.z) / p.rz) < 1.02) return true;
    for (const p of RESERVED) if (Math.hypot(x - p.x, z - p.z) < p.r) return true;
    return ground.waterDist(x, z) < 10;
  };
  const tryAdd = (list: TreeItem[], x: number, z: number, margin: number, scale: number): boolean => {
    index.nearest(x, z, near);
    if (near.dist < near.hw + margin || blocked(x, z)) return false;
    list.push({ x, y: ground.height(x, z) - 0.2, z, rot: R() * Math.PI * 2, scale, tint: Math.floor(R() * 5) });
    return true;
  };

  const rowA: TreeItem[] = [];
  const rowB: TreeItem[] = [];
  const roadside: { x: number; z: number }[] = [];
  const step = low ? 22 : 12.5;
  for (let s = 0; s < L; s += step) {
    for (const side of [-1, 1]) {
      track.frameAt(s + (R() - 0.5) * 4, f);
      if (inTunnel(f.s) || (f.s > BRIDGE.s0 - 6 && f.s < BRIDGE.s1 + 6)) continue;
      if (keepOut.some((k) => Math.abs(k - f.s) < 3.5 || Math.abs(k + L - f.s) < 3.5)) continue;
      const d = side * (f.hw + 3.8 + R() * 1.6);
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      if (tryAdd(rowA, x, z, 3.2, 0.9 + R() * 0.3)) roadside.push({ x, z });
      if (R() < 0.62) {
        const d2 = side * (f.hw + 10 + R() * 9);
        tryAdd(rowB, f.x + f.rx * d2, f.z + f.rz * d2, 8, 1.0 + R() * 0.45);
      }
    }
  }

  // 拱廊：两侧的大树朝路心探出枝条
  const tunnel: TreeItem[] = [];
  for (let s = TUNNEL.s0 + 3; s <= TUNNEL.s1 - 2; s += low ? 12 : 7.5) {
    track.frameAt(s, f);
    for (const side of [-1, 1]) {
      const d = side * (f.hw + 3.3);
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      tunnel.push({
        x,
        y: ground.height(x, z) - 0.2,
        z,
        rot: Math.atan2(side * f.rz, -side * f.rx),
        scale: 0.95 + R() * 0.2,
        tint: Math.floor(R() * 5),
      });
      roadside.push({ x, z });
    }
  }

  // 散种：成片出现，离赛道远一点
  const scatSakura: TreeItem[] = [];
  const scatLeaf: TreeItem[] = [];
  const scatPine: TreeItem[] = [];
  const cell = 9;
  const seen = new Set<number>();
  const scatter = (x: number, z: number): void => {
    const key = Math.floor(x / cell) + Math.floor(z / cell) * 4096;
    if (seen.has(key)) return;
    index.nearest(x, z, near);
    if (near.dist < near.hw + 20 || blocked(x, z) || fbm(x / 85 + 11, z / 85 - 5) < 0.5) return;
    seen.add(key);
    const item: TreeItem = { x, y: ground.height(x, z) - 0.25, z, rot: R() * Math.PI * 2, scale: 1.15 + R() * 0.6, tint: Math.floor(R() * 5) };
    const k = R();
    (k < 0.58 ? scatSakura : k < 0.8 ? scatLeaf : scatPine).push(item);
  };
  const b = track.bounds;
  const target = low ? 280 : 600;
  let count = 0;
  for (let i = 0; i < 16000 && count < target; i++) {
    const x = b.minX - 300 + R() * (b.maxX - b.minX + 600);
    const z = b.minZ - 300 + R() * (b.maxZ - b.minZ + 600);
    const before = scatSakura.length + scatLeaf.length + scatPine.length;
    scatter(x, z);
    count += scatSakura.length + scatLeaf.length + scatPine.length - before;
  }

  const mat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  const tints = [new THREE.Color(1, 1, 1), new THREE.Color(1, 0.91, 0.95), new THREE.Color(1, 0.83, 0.9), new THREE.Color(0.95, 0.93, 1), new THREE.Color(1, 0.96, 0.9)];
  const setup = (mesh: THREE.InstancedMesh, list: readonly TreeItem[]): void => {
    list.forEach((t, i) => {
      tmpObj.position.set(t.x, t.y, t.z);
      tmpObj.rotation.set(0, t.rot, 0);
      tmpObj.scale.setScalar(t.scale);
      tmpObj.updateMatrix();
      mesh.setMatrixAt(i, tmpObj.matrix);
      mesh.setColorAt(i, tints[t.tint]!);
    });
  };
  const addAll = (items: TreeItem[], geo: THREE.BufferGeometry, shadow: boolean, cellSize = 260): void => {
    for (const m of instancedChunks(items, (t) => [t.x, t.z], cellSize, geo, mat, setup)) {
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      kit.own(m);
      kit.add(scene, m);
    }
  };
  const half = (list: TreeItem[]): [TreeItem[], TreeItem[]] => [list.filter((_, i) => i % 2 === 0), list.filter((_, i) => i % 2 === 1)];
  const [a1, a2] = half(rowA);
  addAll(a1, kit.own(sakuraGeo(11, 1)), true);
  addAll(a2, kit.own(sakuraGeo(29, 1)), true);
  addAll(tunnel, kit.own(tunnelGeo(5)), true, 120);
  const [b1, b2] = half(rowB);
  const [s1, s2] = half(scatSakura);
  addAll(b1, kit.own(sakuraGeo(53, 1)), false);
  addAll(b2, kit.own(sakuraGeo(71, 1)), false);
  addAll(s1, kit.own(sakuraGeo(83, 2)), false);
  addAll(s2, kit.own(sakuraGeo(97, 2)), false);
  addAll(scatLeaf, kit.own(broadleafGeo(3)), false);
  addAll(scatPine, kit.own(pineGeo()), false);

  return { roadside };
}
