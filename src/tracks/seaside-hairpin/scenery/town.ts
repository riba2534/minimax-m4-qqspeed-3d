import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Placer } from './props';
import { TOWN } from './terrain';
import { setInstances, trs, type Kit } from './util';

/** 给几何体整体染一个顶点色，方便把不同部件合并成一个网格 */
function tint<T extends THREE.BufferGeometry>(g: T, hex: number): T {
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number): THREE.BufferGeometry =>
  tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

/** 人字屋顶：底面 1×1，屋脊沿 x，高 1 */
function gableGeometry(): THREE.BufferGeometry {
  const A = [-0.5, 0, -0.5];
  const B = [0.5, 0, -0.5];
  const C = [0.5, 0, 0.5];
  const D = [-0.5, 0, 0.5];
  const E = [-0.5, 1, 0];
  const F = [0.5, 1, 0];
  const tris = [D, C, F, D, F, E, B, A, E, B, E, F, A, D, E, C, B, F];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  g.computeVertexNormals();
  return g;
}

interface House {
  x: number;
  y: number;
  z: number;
  yaw: number;
  w: number;
  h: number;
  d: number;
  wall: THREE.Color;
  roof: THREE.Color;
  roofH: number;
  /** 0 = 平顶（塔楼） */
  gable: number;
}

const WALLS = [0xf6efe2, 0xffd9a0, 0xffb199, 0xa8d8e8, 0xbfe3c6, 0xf7c6d0, 0xf2a65a, 0x9fc7e8, 0xe8d5b0, 0xfff3c4];
const ROOFS = [0xb5523b, 0x8f3b2e, 0x6d4c41, 0x455a64, 0xc0623f, 0x9c4a3a];
const LIT = new THREE.Color(1.0, 0.72, 0.36).multiplyScalar(1.9);
const DARK = new THREE.Color(0.05, 0.07, 0.12);
const DOOR = new THREE.Color(0.13, 0.08, 0.06);

export function buildTown(p: Placer, kit: Kit, low: boolean): void {
  const { rng, terrain } = p;
  const houses: House[] = [];
  const windows: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const spires: THREE.Matrix4[] = [];

  const addHouse = (x: number, z: number, yaw: number, w: number, d: number, floors: number, gable = 1): void => {
    // 四个角里取最低的地面，房子才不会有一角悬空
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let y = Infinity;
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      y = Math.min(y, terrain.sample(x + (lx * w * c + lz * d * s) * 0.5, z + (-lx * w * s + lz * d * c) * 0.5));
    }
    if (p.clearance(x, z) < Math.max(w, d) * 0.5 + 3) return;
    const h = floors * 3 + rng.range(0, 0.9);
    houses.push({
      x,
      y: y - 0.25,
      z,
      yaw,
      w,
      h,
      d,
      wall: new THREE.Color(rng.pick(WALLS)).multiplyScalar(rng.range(0.85, 1)),
      roof: new THREE.Color(rng.pick(ROOFS)).multiplyScalar(rng.range(0.8, 1.05)),
      roofH: rng.range(2.2, 3.4),
      gable,
    });
  };

  // ---- 小镇：四排房子，前排临街，后排依着山坡往上
  const rows = low ? [289, 251] : [289, 270, 251, 232];
  for (const z of rows) {
    for (let x = TOWN.x0 + 12; x < TOWN.x1 - 6; x += 11.6) {
      const xx = x + rng.range(-1.4, 1.4);
      // 起点看台和教堂广场留空
      if (z > 280 && xx > -162 && xx < -58) continue;
      if (z > 260 && xx > -60 && xx < -20) continue;
      if (rng.chance(0.1)) continue;
      addHouse(xx, z + rng.range(-1.2, 1.2), 0, rng.range(7, 10.4), rng.range(6.6, 9), z > 280 ? rng.int(2, 3) : rng.int(2, 3));
    }
  }
  // 教堂：长方形中殿 + 钟楼
  addHouse(-40, 268, 0, 10, 16, 3);
  addHouse(-40, 280.5, 0, 5, 5, 7, 0);
  const tower = houses[houses.length - 1]!;
  spires.push(trs(tower.x, tower.y + tower.h, tower.z, Math.PI / 4, 4.4, 5.2, 4.4));
  windows.push({ m: trs(tower.x, tower.y + tower.h - 2.6, tower.z + 2.56, 0, 2.3, 2.3, 0.1), c: LIT });
  // 台地上的几栋别墅
  for (let x = -30; x < 110; x += 21) addHouse(x + rng.range(-3, 3), -80 + rng.range(-3, 3), 0, rng.range(7, 10), rng.range(7, 9), 2);
  for (let x = -400; x < -225; x += 36) addHouse(x + rng.range(-5, 5), -27 + rng.range(-3, 3), 0, rng.range(7, 10), rng.range(7, 9), 2);

  const wallGeo = kit.own(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  const wallMat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.85 }));
  const roofGeo = kit.own(gableGeometry());
  const roofMat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.8 }));
  const winGeo = kit.own(new THREE.BoxGeometry(1, 1, 1));
  const winMat = kit.own(new THREE.MeshBasicMaterial());
  const walls = new THREE.InstancedMesh(wallGeo, wallMat, houses.length);
  const roofList: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const local = new THREE.Matrix4();
  const put = (m: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: THREE.Color): void => {
    windows.push({ m: m.clone().multiply(local.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz))), c });
  };
  for (const hs of houses) {
    const m = trs(hs.x, hs.y, hs.z, hs.yaw, hs.w, hs.h, hs.d);
    if (hs.gable) roofList.push({ m: trs(hs.x, hs.y + hs.h, hs.z, hs.yaw, hs.w * 1.1, hs.roofH, hs.d * 1.16), c: hs.roof });
    const floors = Math.max(1, Math.round(hs.h / 3));
    const n = Math.max(2, Math.floor(hs.w / 2.7));
    for (const face of [1, -1]) {
      for (let r = 0; r < floors; r++) {
        for (let i = 0; i < n; i++) {
          const xu = (i - (n - 1) / 2) / n;
          const yu = (r + 0.56) / floors;
          put(m, xu, yu, face * (0.5 + 0.03 / hs.d), 0.95 / hs.w, 1.15 / hs.h, 0.12 / hs.d, rng.chance(0.58) ? LIT : DARK);
        }
      }
      if (face === 1) put(m, 0, 1.1 / hs.h, 0.5 + 0.03 / hs.d, 1.15 / hs.w, 2.2 / hs.h, 0.14 / hs.d, DOOR);
    }
  }
  // 窗户和屋顶是边遍历边加的，实例数要等全部加完再定：
  // 平顶的钟楼没有屋顶，按房子数分配会多出一个落在世界原点的实例
  const wins = new THREE.InstancedMesh(winGeo, winMat, windows.length);
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, roofList.length);
  setInstances(walls, houses.map((h) => ({ m: trs(h.x, h.y, h.z, h.yaw, h.w, h.h, h.d), c: h.wall })));
  setInstances(roofs, roofList);
  setInstances(wins, windows);
  for (const m of [walls, roofs, wins]) {
    kit.own(m);
    kit.add(m);
  }
  walls.castShadow = true;
  walls.receiveShadow = true;
  roofs.castShadow = true;
  walls.name = 'town-walls';
  roofs.name = 'town-roofs';
  wins.name = 'town-windows';
  if (spires.length) {
    const spireGeo = kit.own(new THREE.ConeGeometry(0.75, 1, 4).translate(0, 0.5, 0));
    const spire = new THREE.InstancedMesh(spireGeo, roofMat, spires.length);
    setInstances(spire, spires.map((m) => ({ m, c: new THREE.Color(0x455a64) })));
    spire.name = 'town-spire';
    kit.own(spire);
    kit.add(spire);
  }
}

// ---------------------------------------------------------------- 起点看台 + 彩旗
export function buildStartArea(p: Placer, kit: Kit, low: boolean): void {
  const { rng, track, terrain } = p;
  const f = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  track.frameAt(0, f);
  // 起点线右侧（背海一侧）的看台
  const cx = f.x + f.rx * (f.hw + 19);
  const cz = f.z + f.rz * (f.hw + 19);
  const base = terrain.sample(cx, cz) - 0.3;
  const len = 78;
  const parts: THREE.BufferGeometry[] = [];
  const tiers = 6;
  for (let k = 0; k < tiers; k++) {
    const h = 0.7 * (k + 1);
    // 沿赛道方向排开，台阶朝路
    const off = (tiers - 1 - k) * 1.6 + 1.2;
    parts.push(box(len, h, 1.6, f.x + f.rx * (f.hw + 7.4 + off), base + h / 2, f.z + f.rz * (f.hw + 7.4 + off), k % 2 === 0 ? 0xcfc6b8 : 0xbdb4a6));
  }
  // 立柱顶在 9.9 m：顶棚后高前低，在后排立柱那一线比中心高 0.44 m，柱顶正好接上顶棚底面
  for (let k = -3; k <= 3; k++) {
    const t = (k / 3) * (len / 2 - 1);
    parts.push(box(0.35, 9.9, 0.35, f.x + f.tx * t + f.rx * (f.hw + 7.4 + tiers * 1.6 + 0.4), base + 4.95, f.z + f.tz * t + f.rz * (f.hw + 7.4 + tiers * 1.6 + 0.4), 0x2b3440));
  }
  const canopy = new THREE.BoxGeometry(len + 3, 0.3, tiers * 1.6 + 3.5);
  // 绕长边（本地 x）先倾斜：本地 +z 那一侧高
  canopy.rotateX(-0.1);
  canopy.translate(0, base + 9.6, 0);
  // 本地 +x（长边）对准赛道方向、本地 +z 对准右侧：顶棚沿赛道铺开，前低后高的那一面朝路
  canopy.rotateY(Math.atan2(-f.tz, f.tx));
  canopy.translate(f.x + f.rx * (f.hw + 7.4 + tiers * 0.8 + 0.8), 0, f.z + f.rz * (f.hw + 7.4 + tiers * 0.8 + 0.8));
  parts.push(tint(canopy, 0x1f8a96));
  const standGeo = kit.own(mergeGeometries(parts));
  const standMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  const stand = new THREE.Mesh(standGeo, standMat);
  stand.castShadow = true;
  stand.receiveShadow = true;
  stand.name = 'grandstand';
  kit.add(stand);

  // 观众
  const crowd: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const shirts = [0xff5a4d, 0xffc93c, 0x2ec4b6, 0xffffff, 0x3a86ff, 0xff8c42, 0x9b5de5, 0xf15bb5];
  for (let k = 0; k < tiers; k++) {
    const off = (tiers - 1 - k) * 1.6 + 1.2;
    const count = low ? 16 : 46;
    for (let i = 0; i < count; i++) {
      const t = rng.range(-len / 2 + 1, len / 2 - 1);
      crowd.push({
        m: trs(
          f.x + f.tx * t + f.rx * (f.hw + 7.4 + off + rng.range(-0.3, 0.3)),
          base + 0.7 * (k + 1),
          f.z + f.tz * t + f.rz * (f.hw + 7.4 + off + rng.range(-0.3, 0.3)),
          Math.atan2(f.tx, f.tz),
          0.5,
          rng.range(0.85, 1.15),
          0.4,
        ),
        c: new THREE.Color(rng.pick(shirts)),
      });
    }
  }
  const crowdGeo = kit.own(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  const crowdMat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.9 }));
  const people = new THREE.InstancedMesh(crowdGeo, crowdMat, crowd.length);
  setInstances(people, crowd);
  people.name = 'crowd';
  kit.own(people);
  kit.add(people);

  // 起点线两侧的彩旗
  const poles: THREE.Matrix4[] = [];
  const flags: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const flagCols = [0xff6a3d, 0x38f2e2, 0xffd23f, 0xff5a8a, 0xffffff];
  for (let s = -48; s <= 48; s += 12) {
    for (const side of [-1, 1]) {
      track.frameAt(s, f);
      const x = f.x + f.rx * side * (f.hw + 1.7);
      const z = f.z + f.rz * side * (f.hw + 1.7);
      const y = p.ground(x, z, 1.0);
      if (y === null) continue;
      const yaw = Math.atan2(f.tx, f.tz) + (side > 0 ? 0 : Math.PI);
      poles.push(trs(x, y - 0.1, z, yaw));
      flags.push({ m: trs(x, y + 5.7, z, yaw), c: new THREE.Color(rng.pick(flagCols)) });
    }
  }
  const poleGeo = kit.own(new THREE.CylinderGeometry(0.05, 0.07, 6.6, 5).translate(0, 3.3, 0));
  const poleMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xdfe5ea, roughness: 0.4, metalness: 0.6 }));
  const pole = new THREE.InstancedMesh(poleGeo, poleMat, poles.length);
  setInstances(pole, poles.map((m) => ({ m })));
  pole.name = 'flag-poles';
  kit.own(pole);
  kit.add(pole);
  // 旗面：本地 +z 方向伸出去的燕尾旗
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.45, 0, 0, -0.45, 0, 0, 0, 2.0, 0, 0.45, 0, 0, 0, 2.0, 0, -0.45, 0], 3));
  fg.computeVertexNormals();
  const flagGeo = kit.own(fg);
  const flagMat = kit.own(new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }));
  const flag = new THREE.InstancedMesh(flagGeo, flagMat, flags.length);
  setInstances(flag, flags);
  flag.name = 'flags';
  kit.own(flag);
  kit.add(flag);
}

// ---------------------------------------------------------------- 码头 + 沙滩伞
export function buildPierAndBeach(p: Placer, kit: Kit, low: boolean): void {
  const { rng } = p;
  const px = -120;
  const z0 = 333;
  const z1 = 404;
  const deckY = 2.1;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(5, 0.36, z1 - z0, px, deckY, (z0 + z1) / 2, 0x9a7650));
  parts.push(box(11, 0.36, 11, px, deckY, z1 + 5, 0x9a7650));
  for (let z = z0 + 3; z <= z1 + 10; z += 6) {
    const half = z > z1 ? 5 : 2.3;
    for (const sx of [-1, 1]) {
      parts.push(tint(new THREE.CylinderGeometry(0.2, 0.24, 6.5, 6).translate(px + sx * half, deckY - 3.3, z), 0x4d3b2c));
    }
  }
  // 栈桥上的灯：灯杆从桥面立到灯头，灯头在杆顶
  const lamps: THREE.Matrix4[] = [];
  for (let z = z0 + 8; z <= z1 + 8; z += 14) {
    const sx = Math.round(z / 14) % 2 === 0 ? 1 : -1;
    lamps.push(trs(px + sx * 2.3, deckY + 2.5, z));
    parts.push(box(0.08, 2.5, 0.08, px + sx * 2.3, deckY + 1.25, z, 0x4d3b2c));
  }
  const pier = new THREE.Mesh(kit.own(mergeGeometries(parts)), kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })));
  pier.castShadow = true;
  pier.receiveShadow = true;
  pier.name = 'pier';
  kit.add(pier);
  const lampGeo = kit.own(new THREE.BoxGeometry(0.34, 0.42, 0.34));
  const lampMat = kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.8, 0.5).multiplyScalar(2.4) }));
  const lamp = new THREE.InstancedMesh(lampGeo, lampMat, lamps.length);
  setInstances(lamp, lamps.map((m) => ({ m })));
  lamp.name = 'pier-lamps';
  kit.own(lamp);
  kit.add(lamp);

  // 沙滩伞和躺椅
  const umb: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const beds: THREE.Matrix4[] = [];
  const cols = [0xff5a4d, 0xffc93c, 0x2ec4b6, 0xffffff, 0xff8c42, 0x3a86ff, 0xf15bb5];
  for (let k = 0; k < (low ? 26 : 60); k++) {
    const x = rng.range(-262, 150);
    const z = rng.range(321, 335);
    if (Math.abs(x - px) < 9) continue;
    const y = p.ground(x, z, 5, 1.3);
    if (y === null || y > 3.3) continue;
    const yaw = rng.range(0, Math.PI * 2);
    umb.push({ m: trs(x, y - 0.1, z, yaw), c: new THREE.Color(rng.pick(cols)) });
    for (const sx of [-1, 1]) beds.push(trs(x + Math.cos(yaw) * sx * 1.15, y + 0.05, z - Math.sin(yaw) * sx * 1.15, yaw + rng.range(-0.25, 0.25)));
  }
  const canopy = new THREE.ConeGeometry(1.55, 0.62, 8, 1, true).translate(0, 2.25, 0);
  const poleG = tint(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 5).translate(0, 1.15, 0), 0x555555);
  const umbGeo = kit.own(mergeGeometries([tint(canopy, 0xffffff), poleG]));
  const umbMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }));
  const umbrellas = new THREE.InstancedMesh(umbGeo, umbMat, umb.length);
  setInstances(umbrellas, umb);
  umbrellas.castShadow = true;
  umbrellas.name = 'umbrellas';
  kit.own(umbrellas);
  kit.add(umbrellas);
  const bedGeo = kit.own(new THREE.BoxGeometry(0.7, 0.26, 1.9).translate(0, 0.13, 0));
  const bedMat = kit.own(new THREE.MeshStandardMaterial({ color: 0xf2ede4, roughness: 0.8 }));
  const loungers = new THREE.InstancedMesh(bedGeo, bedMat, beds.length);
  setInstances(loungers, beds.map((m) => ({ m })));
  loungers.name = 'loungers';
  kit.own(loungers);
  kit.add(loungers);
}
