import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rng } from '../../../core/rng';
import { canvasTexture } from '../../../render/textures';
import type { Terrain } from './terrain';
import type { Kit } from './util';

/** 统一成「非索引 + 顶点色、没有 uv」的形态，不同部件才能合并 */
function prep<T extends THREE.BufferGeometry>(g: T, hex: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = out.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

// ---------------------------------------------------------------- 灯塔
function drawStripes(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d8432f';
  ctx.fillRect(0, h * 0.22, w, h * 0.16);
  ctx.fillRect(0, h * 0.56, w, h * 0.16);
}

/** 岬角顶上的灯塔：塔身、灯室和两道旋转的光柱 */
export function buildLighthouse(terrain: Terrain, kit: Kit): { update(dt: number): void } {
  const x = -360;
  const z = 372;
  const g = new THREE.Group();
  g.position.set(x, terrain.sample(x, z) - 0.5, z);
  g.name = 'lighthouse';
  const tex = kit.own(canvasTexture(16, 128, drawStripes, { repeat: true }));
  const tower = new THREE.Mesh(
    kit.own(new THREE.CylinderGeometry(2.0, 3.2, 20, 18, 1, true)),
    kit.own(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 })),
  );
  tower.position.y = 10;
  tower.castShadow = true;
  const dark = kit.own(new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.5, metalness: 0.5 }));
  const gallery = new THREE.Mesh(kit.own(new THREE.CylinderGeometry(3.0, 2.5, 0.7, 18)), dark);
  gallery.position.y = 20.35;
  const lantern = new THREE.Mesh(
    kit.own(new THREE.CylinderGeometry(1.7, 1.7, 2.6, 12)),
    kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.9, 0.62).multiplyScalar(2.8) })),
  );
  lantern.position.y = 22;
  const roof = new THREE.Mesh(kit.own(new THREE.ConeGeometry(2.3, 2.2, 12)), kit.own(new THREE.MeshStandardMaterial({ color: 0xc8402f, roughness: 0.6 })));
  roof.position.y = 24.4;
  g.add(tower, gallery, lantern, roof);

  // 光柱：顶点在灯室、向外张开的圆锥，叠加混合
  const beamGeo = kit.own(new THREE.ConeGeometry(6, 90, 14, 1, true).translate(0, -45, 0).rotateZ(Math.PI / 2));
  // 顶点色从灯室（白）渐变到远端（黑）：叠加混合下远端自然淡出，看不出圆锥的底
  {
    const n = beamGeo.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.fill(Math.max(0, 1 - beamGeo.getAttribute('position').getX(i) / 90), i * 3, i * 3 + 3);
    beamGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const beamMat = kit.own(
    new THREE.MeshBasicMaterial({
      color: 0xffe6a8,
      vertexColors: true,
      transparent: true,
      opacity: 0.17,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  const beams = new THREE.Group();
  const b1 = new THREE.Mesh(beamGeo, beamMat);
  const b2 = new THREE.Mesh(beamGeo, beamMat);
  b2.rotation.y = Math.PI;
  beams.add(b1, b2);
  beams.position.y = 22;
  g.add(beams);
  kit.add(g);
  return {
    update(dt: number): void {
      beams.rotation.y += dt * 0.55;
    },
  };
}

// ---------------------------------------------------------------- 帆船
const BOATS: [x: number, z: number, yaw: number, scale: number][] = [
  [-60, 410, 0.6, 1],
  [40, 452, 2.2, 1.15],
  [128, 398, 4.0, 0.9],
  [-195, 436, 1.2, 1.1],
  [-262, 492, 3.3, 1.3],
  [-500, 384, 5.0, 0.95],
  [-548, 440, 0.4, 1.1],
  [-330, 520, 2.6, 1.25],
  [300, 610, 1.0, 1.4],
  [-640, 720, 4.4, 1.5],
  [20, 930, 3.0, 1.6],
  [720, 520, 5.6, 1.4],
  [-930, 420, 0.9, 1.5],
];

export function buildBoats(kit: Kit, low: boolean): { update(dt: number): void } {
  const hullGeo = kit.own(
    mergeGeometries([
      prep(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.15, 0.95, 3.6), 0xffffff),
      prep(new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2).scale(1.12, 1, 3.55), 0xc9a26b),
      prep(new THREE.BoxGeometry(1.0, 0.55, 1.5).translate(0, 0.28, -0.9), 0xf2ede4),
    ]),
  );
  const sail = (pts: number[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.computeVertexNormals();
    return prep(g, 0xffffff);
  };
  const rigGeo = kit.own(
    mergeGeometries([
      prep(new THREE.CylinderGeometry(0.07, 0.09, 9.6, 5).translate(0, 4.8, 0.3), 0x3a302a),
      prep(new THREE.BoxGeometry(0.08, 0.08, 3.5).translate(0, 1.3, -1.5), 0x3a302a),
      sail([0, 1.4, 0.2, 0, 9.3, 0.2, 0, 1.4, -3.2]),
      sail([0, 1.1, 0.55, 0, 8.5, 0.35, 0, 1.1, 3.3]),
    ]),
  );
  const hullMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
  const rigMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
  const list = low ? BOATS.filter((_, i) => i % 2 === 0) : BOATS;
  const hull = new THREE.InstancedMesh(hullGeo, hullMat, list.length);
  const rig = new THREE.InstancedMesh(rigGeo, rigMat, list.length);
  const hullCols = [0xffffff, 0x1f3a5f, 0xc8402f, 0x1f8a96, 0xf2e6d0];
  const sailCols = [0xffffff, 0xfff1d6, 0xffb36b, 0xffffff, 0xf4f4f4];
  list.forEach((_, i) => {
    hull.setColorAt(i, new THREE.Color(hullCols[i % hullCols.length]!));
    rig.setColorAt(i, new THREE.Color(sailCols[i % sailCols.length]!));
  });
  hull.instanceColor!.needsUpdate = true;
  rig.instanceColor!.needsUpdate = true;
  for (const m of [hull, rig]) {
    m.frustumCulled = false;
    kit.own(m);
    kit.add(m);
  }
  hull.name = 'boat-hulls';
  rig.name = 'boat-rigs';

  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const eul = new THREE.Euler();
  const m4 = new THREE.Matrix4();
  let t = 0;
  const write = (): void => {
    list.forEach(([bx, bz, yaw, scale], i) => {
      const ph = i * 1.7;
      // 随涌浪起伏、轻轻横摇，绕着一个很小的圈慢慢漂
      pos.set(bx + Math.sin(t * 0.05 + ph) * 4, 0.3 + Math.sin(t * 0.9 + ph) * 0.16, bz + Math.cos(t * 0.05 + ph) * 4);
      eul.set(Math.sin(t * 1.1 + ph) * 0.035, yaw + Math.sin(t * 0.07 + ph) * 0.25, Math.sin(t * 0.75 + ph) * 0.07, 'YXZ');
      quat.setFromEuler(eul);
      scl.setScalar(scale);
      m4.compose(pos, quat, scl);
      hull.setMatrixAt(i, m4);
      rig.setMatrixAt(i, m4);
    });
    hull.instanceMatrix.needsUpdate = true;
    rig.instanceMatrix.needsUpdate = true;
  };
  write();
  return {
    update(dt: number): void {
      t += dt;
      write();
    },
  };
}

// ---------------------------------------------------------------- 海鸥
export function buildBirds(kit: Kit, rng: Rng, low: boolean): { update(dt: number): void } {
  const count = low ? 8 : 18;
  const flocks = [
    { cx: -110, cz: 392, r0: 26, r1: 70, h0: 12, h1: 26 },
    { cx: -350, cz: 430, r0: 30, r1: 80, h0: 30, h1: 46 },
    { cx: 90, cz: 210, r0: 30, r1: 90, h0: 34, h1: 50 },
  ];
  const birds = Array.from({ length: count }, (_, i) => {
    const fl = flocks[i % flocks.length]!;
    return {
      cx: fl.cx + rng.range(-12, 12),
      cz: fl.cz + rng.range(-12, 12),
      r: rng.range(fl.r0, fl.r1),
      w: rng.range(0.16, 0.3) * rng.sign(),
      a: rng.range(0, Math.PI * 2),
      h: rng.range(fl.h0, fl.h1),
      ph: rng.range(0, 6.28),
      span: rng.range(1.0, 1.5),
    };
  });
  const arr = new Float32Array(count * 18);
  const geo = kit.own(new THREE.BufferGeometry());
  const attr = new THREE.BufferAttribute(arr, 3);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', attr);
  const mat = kit.own(new THREE.MeshBasicMaterial({ color: 0x3a2f3a, side: THREE.DoubleSide }));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'seagulls';
  kit.add(mesh);
  let t = 0;
  return {
    update(dt: number): void {
      t += dt;
      birds.forEach((b, i) => {
        const a = b.a + b.w * t;
        const dir = Math.sign(b.w);
        const fx = -Math.sin(a) * dir;
        const fz = Math.cos(a) * dir;
        const x = b.cx + Math.cos(a) * b.r;
        const z = b.cz + Math.sin(a) * b.r;
        const y = b.h + Math.sin(t * 0.4 + b.ph) * 2.5;
        const flap = Math.sin(t * 5.5 + b.ph) * 0.55 * b.span;
        const rx = -fz;
        const rz = fx;
        const o = i * 18;
        // 机身中点、尾尖、左右翼尖
        arr[o] = x;
        arr[o + 1] = y;
        arr[o + 2] = z;
        arr[o + 3] = x - fx * 0.55;
        arr[o + 4] = y;
        arr[o + 5] = z - fz * 0.55;
        arr[o + 6] = x + rx * b.span;
        arr[o + 7] = y + flap;
        arr[o + 8] = z + rz * b.span;
        arr[o + 9] = x;
        arr[o + 10] = y;
        arr[o + 11] = z;
        arr[o + 12] = x - rx * b.span;
        arr[o + 13] = y + flap;
        arr[o + 14] = z - rz * b.span;
        arr[o + 15] = x - fx * 0.55;
        arr[o + 16] = y;
        arr[o + 17] = z - fz * 0.55;
      });
      attr.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------- 远岛
export function buildIslands(kit: Kit): void {
  const spots: [x: number, z: number, r: number, h: number][] = [
    [-2900, 1300, 520, 210],
    [-2300, 2500, 700, 280],
    [-500, 3400, 600, 180],
    [1700, 3000, 800, 320],
    [3100, 900, 500, 200],
    [-3300, -600, 650, 260],
    [2700, -2300, 900, 300],
  ];
  const geos = spots.map(([x, z, r, h], n) => {
    const g = new THREE.ConeGeometry(r, h, 11, 4).translate(0, h / 2 - 6, 0);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      // 山脊线打乱一点，别是规则的圆锥
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const k = 1 + 0.28 * Math.sin(px * 0.013 + n * 2.1) * Math.cos(pz * 0.017 + n) + 0.12 * Math.sin(py * 0.09 + n);
      pos.setXYZ(i, px * k, py, pz * k);
    }
    g.translate(x, 0, z);
    return g;
  });
  const geo = kit.own(mergeGeometries(geos));
  const mat = kit.own(new THREE.MeshLambertMaterial({ color: 0x4a3d58, flatShading: true }));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'far-islands';
  kit.add(mesh);
}

