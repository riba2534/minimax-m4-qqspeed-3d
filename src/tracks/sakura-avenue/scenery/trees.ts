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
  /** 每帧调用：保证场景里投影灯的阴影相机看得见投影体所在的那一层 */
  sync(scene: THREE.Object3D): void;
  /** 离开赛道时把阴影相机的图层还原 */
  release(): void;
}

/** 投影体所在的图层：主相机看不到，只有阴影相机多开了这一层 */
const SHADOW_LAYER = 1;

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

/** 一棵树的骨架：树干顶端、枝干两端、花团位置和朝向 */
interface Skeleton {
  top: THREE.Vector3;
  limbs: [THREE.Vector3, THREE.Vector3][];
  blobs: { x: number; y: number; z: number; r: number; rot: number }[];
}

/** 普通樱花树的骨架：略斜的树干 + 几根斜枝 + 伞状花团。fine = false 时少一根枝、少一团花 */
function sakuraSkeleton(seed: number, fine: boolean): Skeleton {
  const r = rnd(seed);
  const top = new THREE.Vector3((r() - 0.5) * 0.7, 2.3 + r() * 0.7, (r() - 0.5) * 0.7);
  const limbs: Skeleton['limbs'] = [];
  const blobs: Skeleton['blobs'] = [];
  const n = fine ? 4 : 3;
  for (let i = 0; i < n; i++) {
    const az = (i / n) * Math.PI * 2 + r() * 0.8;
    const el = 0.5 + r() * 0.4;
    const len = 2.1 + r() * 1.1;
    const end = new THREE.Vector3(top.x + Math.cos(az) * Math.cos(el) * len, top.y + Math.sin(el) * len, top.z + Math.sin(az) * Math.cos(el) * len);
    limbs.push([top, end]);
    blobs.push({ x: end.x, y: end.y + 0.5, z: end.z, r: 1.55 + r() * 0.6, rot: 0 });
  }
  blobs.push({ x: top.x, y: top.y + 2.3, z: top.z, r: 1.95, rot: 0 });
  if (fine) blobs.push({ x: top.x + (r() - 0.5) * 2, y: top.y + 1.3, z: top.z + (r() - 0.5) * 2, r: 1.5, rot: 0 });
  for (const b of blobs) b.rot = r() * 6;
  return { top, limbs, blobs };
}

/** 拱廊里的树：本地 +x 朝路中心，长枝探到路面上方，路面上空的花团底面不低于 5.2 m */
function tunnelSkeleton(seed: number): Skeleton {
  const top = new THREE.Vector3(1.1, 3.4, 0);
  const limbs: Skeleton['limbs'] = [];
  let prev = top;
  for (const [x, y, z] of [
    [2.6, 5.6, 0.9],
    [4.8, 7.2, -0.8],
    [7.0, 8.3, 0.4],
    [9.4, 9.0, -0.2],
  ] as const) {
    const p = new THREE.Vector3(x, y, z);
    limbs.push([prev, p]);
    prev = p;
  }
  const r = rnd(seed);
  const blobs = (
    [
      [2.4, 6.1, 1.0, 2.0],
      [4.6, 7.5, -0.9, 2.3],
      [6.9, 8.7, 0.5, 2.4],
      [9.4, 9.6, -0.3, 2.5],
      [0.6, 7.4, 0.0, 2.3],
      [-1.6, 6.0, 1.6, 2.0],
      [-1.8, 5.8, -1.8, 2.1],
      [0.2, 5.4, -2.6, 1.8],
      [0.4, 5.6, 2.8, 1.9],
    ] as const
  ).map(([x, y, z, rad]) => ({ x, y, z, r: rad, rot: r() * 6 }));
  return { top, limbs, blobs };
}

/**
 * 按骨架搭一棵树。detail：1 近景、2 低面数。
 * caster = true 时搭的是投影体：同一副骨架，花团换成二十面体并放大 12%（补回内接多面体缩掉的体积），
 * 枝干只留三四根棱。树影的形状和范围和看得见的树一致，三角形只有三分之一。
 */
function treeGeo(
  sk: Skeleton,
  trunk: readonly [number, number],
  limb: readonly [number, number],
  blobSeed: number,
  detail: number,
  caster = false,
): THREE.BufferGeometry {
  const mb = new MeshBuilder();
  mb.limb(new THREE.Vector3(0, -0.3, 0), sk.top, trunk[0], trunk[1], BARK, caster ? 4 : 6);
  for (const [a, b] of sk.limbs) mb.limb(a, b, limb[0], limb[1], BARK, caster ? 3 : 5);
  sk.blobs.forEach((b, k) => {
    const g = blob(caster ? b.r * 1.12 : b.r, caster ? 0 : detail, blobSeed + k, 0.78, PINK_LOW, PINK_TOP);
    mb.add(g, caster ? BARK : undefined, [b.x, b.y, b.z], [0, b.rot, 0]);
  });
  return mb.build();
}

/** 普通樱花树。detail 1：近景；detail 2：低面数（低画质和散种用） */
export function sakuraGeo(seed: number, detail: number): THREE.BufferGeometry {
  return treeGeo(sakuraSkeleton(seed, detail === 1), [0.32, 0.2], [0.15, 0.07], seed * 7, detail);
}

function tunnelGeo(seed: number, detail: number): THREE.BufferGeometry {
  return treeGeo(tunnelSkeleton(seed), [0.42, 0.26], [0.2, 0.11], seed * 5, detail);
}

function sakuraCaster(seed: number): THREE.BufferGeometry {
  return treeGeo(sakuraSkeleton(seed, true), [0.32, 0.2], [0.15, 0.07], seed * 7, 0, true);
}

function tunnelCaster(seed: number): THREE.BufferGeometry {
  return treeGeo(tunnelSkeleton(seed), [0.42, 0.26], [0.2, 0.11], seed * 5, 0, true);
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
 * 近处的用圆润的花团；它们的树影由一份低面数的投影体来投：投影体只在阴影通道里画，
 * 主通道完全不受影响。远处的用低面数版、不投影。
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
  const target = low ? 220 : 600;
  let count = 0;
  for (let i = 0; i < 16000 && count < target; i++) {
    const x = b.minX - 300 + R() * (b.maxX - b.minX + 600);
    const z = b.minZ - 300 + R() * (b.maxZ - b.minZ + 600);
    const before = scatSakura.length + scatLeaf.length + scatPine.length;
    scatter(x, z);
    count += scatSakura.length + scatLeaf.length + scatPine.length - before;
  }

  const mat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  // 投影体不需要颜色和深度写入：万一被主相机画到（主相机也开了第 1 层）也不会留下任何像素
  const casterMat = kit.own(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  const tints = [new THREE.Color(1, 1, 1), new THREE.Color(1, 0.91, 0.95), new THREE.Color(1, 0.83, 0.9), new THREE.Color(0.95, 0.93, 1), new THREE.Color(1, 0.96, 0.9)];
  const setup = (tinted: boolean) => (mesh: THREE.InstancedMesh, list: readonly TreeItem[]): void => {
    list.forEach((t, i) => {
      tmpObj.position.set(t.x, t.y, t.z);
      tmpObj.rotation.set(0, t.rot, 0);
      tmpObj.scale.setScalar(t.scale);
      tmpObj.updateMatrix();
      mesh.setMatrixAt(i, tmpObj.matrix);
      if (tinted) mesh.setColorAt(i, tints[t.tint]!);
    });
  };
  /** role：near 近景（接收树影）；none 不参与阴影；caster 只投影不显示 */
  const addAll = (items: TreeItem[], geo: THREE.BufferGeometry, role: 'near' | 'none' | 'caster', cellSize = 260): void => {
    const caster = role === 'caster';
    for (const m of instancedChunks(items, (t) => [t.x, t.z], cellSize, geo, caster ? casterMat : mat, setup(!caster))) {
      m.castShadow = caster;
      m.receiveShadow = role === 'near';
      if (caster) m.layers.set(SHADOW_LAYER);
      kit.own(m);
      kit.add(scene, m);
    }
  };
  const half = (list: TreeItem[]): [TreeItem[], TreeItem[]] => [list.filter((_, i) => i % 2 === 0), list.filter((_, i) => i % 2 === 1)];
  const [a1, a2] = half(rowA);
  const [b1, b2] = half(rowB);
  const [s1, s2] = half(scatSakura);
  if (low) {
    // 低画质没有阴影，近景树全部换成低面数版
    addAll(a1, kit.own(sakuraGeo(11, 2)), 'none');
    addAll(a2, kit.own(sakuraGeo(29, 2)), 'none');
    addAll(tunnel, kit.own(tunnelGeo(5, 2)), 'none', 120);
    addAll(b1, kit.own(sakuraGeo(53, 2)), 'none');
    addAll(b2, kit.own(sakuraGeo(71, 2)), 'none');
  } else {
    addAll(a1, kit.own(sakuraGeo(11, 1)), 'near');
    addAll(a2, kit.own(sakuraGeo(29, 1)), 'near');
    addAll(tunnel, kit.own(tunnelGeo(5, 1)), 'near', 120);
    addAll(b1, kit.own(sakuraGeo(53, 1)), 'none');
    addAll(b2, kit.own(sakuraGeo(71, 1)), 'none');
    // 投影体分块更细：阴影相机只罩住焦点周围 180 m，细一点的分块被卷进来的树更少
    addAll(a1, kit.own(sakuraCaster(11)), 'caster', 90);
    addAll(a2, kit.own(sakuraCaster(29)), 'caster', 90);
    addAll(tunnel, kit.own(tunnelCaster(5)), 'caster', 90);
  }
  addAll(s1, kit.own(sakuraGeo(83, 2)), 'none');
  addAll(s2, kit.own(sakuraGeo(97, 2)), 'none');
  addAll(scatLeaf, kit.own(broadleafGeo(3)), 'none');
  addAll(scatPine, kit.own(pineGeo()), 'none');

  // 阴影通道按阴影相机自己的图层挑物体（主相机只开了第 0 层时是这样）：
  // 给投影灯的阴影相机多开第 1 层，投影体才会被画进阴影贴图。
  const linked = new Set<THREE.DirectionalLight>();
  const sync = (root: THREE.Object3D): void => {
    root.traverse((o) => {
      const l = o as THREE.DirectionalLight;
      if (l.isDirectionalLight && l.castShadow && (l.shadow.camera.layers.mask & (1 << SHADOW_LAYER)) === 0) {
        l.shadow.camera.layers.enable(SHADOW_LAYER);
        linked.add(l);
      }
    });
  };
  sync(scene);

  return {
    roadside,
    sync,
    release(): void {
      for (const l of linked) l.shadow.camera.layers.disable(SHADOW_LAYER);
      linked.clear();
    },
  };
}
