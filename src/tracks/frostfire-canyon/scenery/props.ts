import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rng } from '../../../core/rng';
import { canvasTexture } from '../../../render/textures';
import type { TrackFrame } from '../../../sim/track';
import type { Quality } from '../../../sim/types';
import { vnoise } from '../../shared/noise';
import { InstSet, shardGeometry } from './instances';
import { buildSteam } from './sky';
import { Bag, tintEmissive } from './terrain';
import { FALLS, FROZEN_LAKE, LAVA_LAKE, LAVA_Y, MASSIFS, World, fireSide, type Nearest } from './world';

/**
 * 场景里的散件：冰柱、发光水晶、岩石、玄武岩柱、雾凇松、熔岩瀑布、蒸汽、桥底冰凌。
 * 全部按「到赛道中心线的最近距离」和地形高度来摆，不会压到路面上。
 */

const pal = (list: number[]): THREE.Color[] => list.map((c) => new THREE.Color(c));
const ICE = pal([0x58e0ff, 0x6f9bff, 0xb07aff, 0x9ff4ff, 0x4dc3ff]);
const FIRE = pal([0xffb040, 0xff6a20, 0xff3d18, 0xffd060]);

function frame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

function drawFall(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#ff5a00';
  ctx.fillRect(0, 0, w, h);
  let seed = 2468;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 46; i++) {
    const x = rnd() * w;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    const a = 0.45 + rnd() * 0.5;
    g.addColorStop(0, `rgba(255,232,120,${a})`);
    g.addColorStop(0.5, `rgba(255,170,40,${a * 0.6})`);
    g.addColorStop(1, `rgba(255,232,120,${a})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 2 + rnd() * 9, h);
  }
  for (let i = 0; i < 30; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const rx = 5 + rnd() * 14;
    const ry = 10 + rnd() * 30;
    ctx.fillStyle = 'rgba(46,9,0,0.82)';
    for (const oy of [-h, 0, h]) {
      ctx.beginPath();
      ctx.ellipse(x, y + oy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function rockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // 位置相同的顶点得到相同的位移，面与面之间不会裂开
    const k = 0.72 + 0.6 * vnoise(v.x * 1.9 + 5 + v.y * 1.3, v.z * 1.9 - 2 + v.y * 0.7);
    p.setXYZ(i, v.x * k, v.y * k * 0.8, v.z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 雾凇松：三层圆锥，每层尖端挂雪 */
function pineGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, bottom: THREE.Color, top: THREE.Color): void => {
    const p = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    g.computeBoundingBox();
    const y0 = g.boundingBox!.min.y;
    const y1 = g.boundingBox!.max.y;
    for (let i = 0; i < p.count; i++) {
      c.copy(bottom).lerp(top, Math.pow((p.getY(i) - y0) / (y1 - y0), 1.5));
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  };
  const trunk = new THREE.CylinderGeometry(0.14, 0.2, 0.8, 5);
  trunk.translate(0, 0.4, 0);
  paint(trunk, new THREE.Color(0x120e0c), new THREE.Color(0x1c1612));
  const dark = new THREE.Color(0x0b222c);
  const snow = new THREE.Color(0xb4d2ec);
  const tiers: [number, number, number][] = [
    [1.25, 1.7, 1.35],
    [0.95, 1.5, 2.3],
    [0.62, 1.35, 3.15],
  ];
  for (const [r, h, y] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, 7);
    cone.translate(0, y, 0);
    paint(cone, dark, snow);
  }
  const merged = mergeGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  merged.computeVertexNormals();
  return merged;
}

export interface Props {
  group: THREE.Group;
  steam: THREE.Points | null;
  update(dt: number, time: number, pointScale: number): void;
}

export function buildProps(world: World, heightAt: (x: number, z: number) => number, rng: Rng, quality: Quality, crystals: InstSet, bag: Bag): Props {
  const group = new THREE.Group();
  group.name = 'frostfire-props';
  const track = world.track;
  const dense = quality !== 'low';
  const f = frame();
  const near: Nearest = { i: -1, dist: Infinity, y: 0, hw: 0 };
  const nearG: Nearest = { i: -1, dist: Infinity, y: 0, hw: 0 };
  const dir = new THREE.Vector3();

  const tunnelFeat = track.features.find((ft) => ft.type === 'tunnel');
  /** 离任何路段（含高架）都够远，且不在冰洞外壳里 */
  const clear = (x: number, z: number, margin: number): boolean => {
    world.nearest(x, z, near);
    if (near.i >= 0 && near.dist < near.hw + margin) return false;
    world.nearest(x, z, nearG, true);
    if (nearG.i >= 0 && nearG.dist < nearG.hw + margin) return false;
    if (tunnelFeat && tunnelFeat.type === 'tunnel' && near.i >= 0) {
      const s = near.i * track.ds;
      if (s > tunnelFeat.s0 - 8 && s < tunnelFeat.s1 + 8 && near.dist < 42) return false;
    }
    return true;
  };
  const slopeAt = (x: number, z: number): number =>
    Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
  const inLava = (x: number, z: number): boolean => fireSide(x, z) > 0.5 && heightAt(x, z) < LAVA_Y + 0.3;
  const inLake = (x: number, z: number): boolean =>
    Math.hypot((x - FROZEN_LAKE.x) / FROZEN_LAKE.rx, (z - FROZEN_LAKE.z) / FROZEN_LAKE.rz) < 1.05;

  const cluster = (x: number, z: number, n: number, size: number, palette: THREE.Color[], spread = 0.7): void => {
    for (let i = 0; i < n; i++) {
      const a = rng.next() * 6.283;
      const r = i === 0 ? 0 : rng.next() * size * spread;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const h = size * (0.45 + rng.next() * 0.75) * (i === 0 ? 1.3 : 1);
      const w = h * (0.15 + rng.next() * 0.08);
      const tilt = i === 0 ? 0.06 : 0.15 + rng.next() * 0.5;
      dir.set(Math.cos(a) * Math.sin(tilt), Math.cos(tilt), Math.sin(a) * Math.sin(tilt));
      crystals.addDir(px, heightAt(px, pz) - 0.3, pz, dir, w, h, w, rng.next() * 6.283, rng.pick(palette));
    }
  };

  // ------------------------------------------------------------ 路边水晶：冰原一侧是冰晶，熔岩一侧是火晶
  for (let s = 0; s < track.length; s += dense ? 22 : 40) {
    track.frameAt(s, f);
    if (f.y > 3) continue;
    const side = Math.round(s / 22) % 2 === 0 ? 1 : -1;
    const d = side * (f.hw + 2.5 + rng.next() * 0.9);
    const x = f.x + f.rx * d;
    const z = f.z + f.rz * d;
    if (!clear(x, z, 1.8) || inLava(x, z)) continue;
    cluster(x, z, rng.next() < 0.45 ? 3 : 2, 1.2 + rng.next() * 1.1, fireSide(x, z) < 0.5 ? ICE : FIRE);
  }

  // ------------------------------------------------------------ 冰柱
  const ice = new InstSet();
  const pillar = (x: number, z: number, h: number, r: number): void => {
    ice.add(x, heightAt(x, z) - 0.6, z, r, h, r, (rng.next() - 0.5) * 0.22, rng.next() * 6.283, (rng.next() - 0.5) * 0.22);
  };
  // 起点直道西侧：冰壁脚下的一排冰柱
  for (let z = -335; z <= 190; z += 6 + rng.next() * 6) {
    const x = -(13 + rng.next() * 11);
    const h = 3 + rng.next() * rng.next() * 12;
    const r = 0.6 + h * 0.1;
    if (clear(x, z, 3 + r) && !inLake(x, z)) pillar(x, z, h, r);
  }
  // 冰原各处
  const iceFields: [number, number, number, number, number][] = [
    [-345, -30, -385, -222, 80],
    [-430, -45, -190, 270, 110],
    [-400, -12, -350, 200, 34],
  ];
  for (const [x0, x1, z0, z1, count] of iceFields) {
    for (let i = 0; i < count * (dense ? 1 : 0.5); i++) {
      const x = rng.range(x0, x1);
      const z = rng.range(z0, z1);
      const h = 2.5 + rng.next() * rng.next() * 13;
      const r = 0.6 + h * 0.1;
      if (!clear(x, z, 3 + r) || inLake(x, z) || inLava(x, z)) continue;
      if (slopeAt(x, z) > 1.3 || heightAt(x, z) > 62) continue;
      pillar(x, z, h, r);
    }
  }

  // ------------------------------------------------------------ 水晶丛
  const crystalFields: [number, number, number, number, number][] = [
    [-345, -30, -385, -222, 46],
    [-400, -12, -350, 200, 26],
  ];
  for (const [x0, x1, z0, z1, count] of crystalFields) {
    for (let i = 0; i < count * (dense ? 1 : 0.5); i++) {
      const x = rng.range(x0, x1);
      const z = rng.range(z0, z1);
      const size = 1.4 + rng.next() * rng.next() * 4.5;
      if (!clear(x, z, 2.5 + size * 0.5) || inLake(x, z) || inLava(x, z) || slopeAt(x, z) > 1.4) continue;
      cluster(x, z, 2 + rng.int(0, 3), size, ICE);
    }
  }
  // 冻湖北岸的巨型冰晶：从冰台直道上抬头就能看见
  for (let i = 0; i < 7; i++) {
    const x = FROZEN_LAKE.x - 52 + i * 17 + rng.range(-4, 4);
    const z = FROZEN_LAKE.z - FROZEN_LAKE.rz - 6 - rng.next() * 6;
    cluster(x, z, 3, 13 + rng.next() * 9, ICE, 0.45);
  }
  // 熔岩一侧的火晶
  for (let i = 0; i < 70 * (dense ? 1 : 0.5); i++) {
    const x = rng.range(44, 470);
    const z = rng.range(-260, 290);
    const size = 1 + rng.next() * rng.next() * 3.4;
    if (!clear(x, z, 2.5 + size * 0.5) || inLava(x, z) || slopeAt(x, z) > 1.4) continue;
    cluster(x, z, 2 + rng.int(0, 2), size, FIRE);
  }

  // ------------------------------------------------------------ 岩石（熔岩一侧）
  const rocks = new InstSet();
  const rock = (x: number, z: number, s: number): void => {
    rocks.add(x, heightAt(x, z) + s * 0.15, z, s * rng.range(0.7, 1.3), s * rng.range(0.5, 1.1), s * rng.range(0.7, 1.3), rng.next() * 6.283, rng.next() * 6.283, rng.next() * 6.283, new THREE.Color().setHSL(0.06, 0.12, 0.07 + rng.next() * 0.06));
  };
  for (let s = 0; s < track.length; s += dense ? 9 : 18) {
    track.frameAt(s, f);
    if (f.y > 3) continue;
    const side = rng.sign();
    const d = side * (f.hw + 3.2 + rng.next() * 15);
    const x = f.x + f.rx * d;
    const z = f.z + f.rz * d;
    const sc = 0.5 + rng.next() * rng.next() * 2.6;
    if (fireSide(x, z) < 0.5 || !clear(x, z, 2.4 + sc) || inLava(x, z)) continue;
    rock(x, z, sc);
  }
  for (let i = 0; i < 110 * (dense ? 1 : 0.5); i++) {
    const x = rng.range(44, 500);
    const z = rng.range(-270, 300);
    const sc = 0.8 + rng.next() * rng.next() * 4;
    if (!clear(x, z, 3 + sc) || inLava(x, z) || slopeAt(x, z) > 1.5) continue;
    rock(x, z, sc);
  }

  // ------------------------------------------------------------ 玄武岩柱：台地边缘、熔岩湖岸、熔岩河岸
  const columns = new InstSet();
  const columnCluster = (cx: number, cz: number, n: number, r: number, tall: number): void => {
    for (let i = 0; i < n; i++) {
      const a = rng.next() * 6.283;
      const d = Math.sqrt(rng.next()) * n * 0.42 * r;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      const rr = r * (0.8 + rng.next() * 0.4);
      const h = 1.5 + tall * (1 - d / (n * 0.42 * r + 0.01)) * (0.4 + rng.next() * 0.6);
      const shade = 0.05 + rng.next() * 0.05;
      columns.add(x, heightAt(x, z) - 1.2, z, rr, h + 1.2, rr, 0, Math.floor(rng.next() * 6) * (Math.PI / 3), 0, new THREE.Color().setRGB(shade * 1.15, shade, shade * 0.92));
    }
  };
  for (const m of MASSIFS) {
    if (m.fire < 0.5) continue;
    const n = m.h > 40 ? 0 : 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rng.next() * 0.5;
      const x = m.x + Math.cos(a) * m.rx * 0.78;
      const z = m.z + Math.sin(a) * m.rz * 0.78;
      if (clear(x, z, 10) && !inLava(x, z)) columnCluster(x, z, 14, 1.5, 9);
    }
  }
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (0.15 + (0.7 * i) / 8) + (i % 2 ? Math.PI : 0);
    const x = LAVA_LAKE.x + Math.cos(a) * (LAVA_LAKE.rx + 6);
    const z = LAVA_LAKE.z + Math.sin(a) * (LAVA_LAKE.rz + 5);
    if (clear(x, z, 8) && !inLava(x, z)) columnCluster(x, z, 12, 1.4, 7);
  }
  for (let i = 0; i < 16 * (dense ? 1 : 0.5); i++) {
    const z = rng.range(-250, 200);
    const x = rng.range(44, 455);
    if (clear(x, z, 9) && !inLava(x, z) && heightAt(x, z) < 6) columnCluster(x, z, 9 + rng.int(0, 6), 1.3, 6);
  }

  // ------------------------------------------------------------ 雾凇松
  const pines = new InstSet();
  const pine = (x: number, z: number): void => {
    const sc = 1.3 + rng.next() * 1.5;
    pines.add(x, heightAt(x, z) - 0.2, z, sc, sc * (0.9 + rng.next() * 0.4), sc, 0, rng.next() * 6.283, 0);
  };
  const pineFields: [number, number, number, number, number][] = [
    [-31, -13, -335, 185, 30],
    [-345, -60, -372, -338, 34],
    [-190, -55, -270, -238, 18],
    [-130, -45, -160, 200, 44],
    [-425, -398, -430, -352, 14],
    [-70, -8, -458, -428, 16],
  ];
  for (const [x0, x1, z0, z1, count] of pineFields) {
    for (let i = 0; i < count * (dense ? 1 : 0.5); i++) {
      const x = rng.range(x0, x1);
      const z = rng.range(z0, z1);
      if (!clear(x, z, 4.5) || inLake(x, z) || inLava(x, z) || slopeAt(x, z) > 0.75 || heightAt(x, z) > 40) continue;
      pine(x, z);
    }
  }

  // ------------------------------------------------------------ 桥底冰凌
  for (let s = 0; s < track.length; s += dense ? 1.4 : 2.8) {
    track.frameAt(s, f);
    if (f.y < 6.5) continue;
    for (const side of [-1, 1]) {
      const d = side * (f.hw + 0.2 + rng.next() * 0.3);
      const h = 0.5 + rng.next() * rng.next() * 2.3;
      ice.add(f.x + f.rx * d, f.y - 1.36, f.z + f.rz * d, h * 0.085, h, h * 0.085, Math.PI, rng.next() * 6.283, 0);
    }
  }

  // ------------------------------------------------------------ 熔岩瀑布
  const fpos: number[] = [];
  const fuv: number[] = [];
  const fidx: number[] = [];
  const steamSpots: THREE.Vector3[] = [];
  for (const fall of FALLS) {
    const dx = fall.x1 - fall.x0;
    const dz = fall.z1 - fall.z0;
    const len = Math.hypot(dx, dz);
    const n = Math.ceil(len / 2.5);
    const px = -dz / len;
    const pz = dx / len;
    const base = fpos.length / 3;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const cx = fall.x0 + dx * t;
      const cz = fall.z0 + dz * t;
      const w = fall.width * (0.75 + 0.5 * t);
      for (const side of [-1, 1]) {
        const x = cx + px * side * w * 0.5;
        const z = cz + pz * side * w * 0.5;
        fpos.push(x, Math.max(heightAt(x, z), LAVA_Y) + 1.0, z);
        fuv.push(side * 0.5 + 0.5, (len * t) / (fall.width * 2));
      }
      if (i < n) {
        const a = base + i * 2;
        fidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    steamSpots.push(new THREE.Vector3(fall.x1, Math.max(heightAt(fall.x1, fall.z1), LAVA_Y) + 0.4, fall.z1));
  }
  // 路边熔岩池上冒的热气
  for (let i = 0; i < 400 && steamSpots.length < FALLS.length + 44; i++) {
    const x = rng.range(44, 470);
    const z = rng.range(-260, 295);
    world.nearest(x, z, near);
    if (near.i < 0 || near.dist > 75 || heightAt(x, z) > LAVA_Y - 0.5) continue;
    steamSpots.push(new THREE.Vector3(x, LAVA_Y + 0.3, z));
  }
  const fallGeo = bag.own(new THREE.BufferGeometry());
  fallGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
  fallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2));
  fallGeo.setIndex(fidx);
  const fallTex = bag.own(canvasTexture(128, 256, drawFall, { repeat: true, anisotropy: 4 }));
  const fallMat = bag.own(
    new THREE.MeshBasicMaterial({
      map: fallTex,
      color: new THREE.Color(2.3, 1.8, 1.35),
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const falls = new THREE.Mesh(fallGeo, fallMat);
  falls.name = 'lava-falls';
  group.add(falls);

  // ------------------------------------------------------------ 实例化
  const shard = bag.own(shardGeometry());
  const crystalMat = bag.own(
    tintEmissive(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.1, emissive: 0xffffff, emissiveIntensity: 0.8, flatShading: true })),
  );
  const crystalMesh = crystals.build(shard, crystalMat, bag);
  if (crystalMesh) {
    crystalMesh.name = 'crystals';
    group.add(crystalMesh);
  }
  const iceMat = bag.own(
    new THREE.MeshStandardMaterial({ color: 0x9ccaf2, roughness: 0.2, metalness: 0.05, emissive: 0x1c4f96, emissiveIntensity: 0.6, flatShading: true }),
  );
  const iceMesh = ice.build(shard, iceMat, bag, true);
  if (iceMesh) {
    iceMesh.name = 'ice-pillars';
    group.add(iceMesh);
  }
  const rockMesh = rocks.build(
    bag.own(rockGeometry()),
    bag.own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.05, flatShading: true })),
    bag,
    true,
  );
  if (rockMesh) {
    rockMesh.name = 'rocks';
    group.add(rockMesh);
  }
  const colGeo = bag.own(new THREE.CylinderGeometry(1, 1, 1, 6, 1));
  colGeo.translate(0, 0.5, 0);
  const colMesh = columns.build(colGeo, bag.own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0.15, flatShading: true })), bag, true);
  if (colMesh) {
    colMesh.name = 'basalt-columns';
    group.add(colMesh);
  }
  const pineMesh = pines.build(bag.own(pineGeometry()), bag.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true })), bag, true);
  if (pineMesh) {
    pineMesh.name = 'pines';
    group.add(pineMesh);
  }

  const steam = buildSteam(steamSpots, bag);
  group.add(steam);

  return {
    group,
    steam,
    update(dt: number, time: number, pointScale: number): void {
      // 瀑布顺着山体往下流；水晶缓慢呼吸
      fallTex.offset.y -= dt * 0.85;
      crystalMat.emissiveIntensity = 0.8 + 0.12 * Math.sin(time * 1.7);
      const u = (steam.material as THREE.ShaderMaterial).uniforms;
      u.uTime!.value = time;
      u.uScale!.value = pointScale;
    },
  };
}
