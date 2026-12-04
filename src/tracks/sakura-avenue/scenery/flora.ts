import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from '../../../render/textures';
import type { Track, TrackFrame } from '../../../sim/track';
import { vnoise } from '../../shared/noise';
import { BRIDGE, FLOWER_FIELDS, POND, RESERVED, RIVER, TUNNEL, WATER_Y } from './layout';
import type { Ground } from './terrain';
import { type Kit, type TrackIndex, clamp, instancedChunks, makeNear, rnd, tmpObj } from './util';

const TAU = Math.PI * 2;

function drawTuft(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const r = rnd(5);
  for (let i = 0; i < 10; i++) {
    const x = 12 + r() * (w - 24);
    const top = 12 + r() * h * 0.42;
    ctx.strokeStyle = '#5d9a45';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + (r() - 0.5) * 12, h);
    ctx.lineTo(x, top);
    ctx.stroke();
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + r();
      ctx.fillStyle = k % 2 ? '#ffe45c' : '#ffd21f';
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 6, top + Math.sin(a) * 6, 6.5, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = '#f2a900';
    ctx.beginPath();
    ctx.arc(x, top, 3.5, 0, TAU);
    ctx.fill();
  }
}

/** 灌木丛：杜鹃（粉、白）和绿灌木，贴着护栏外侧种 */
function bushes(scene: THREE.Object3D, track: Track, index: TrackIndex, ground: Ground, kit: Kit, low: boolean): void {
  const R = rnd(31337);
  const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 10, curv: 0 };
  const near = makeNear();
  const L = track.length;
  const items: { x: number; y: number; z: number; rot: number; scale: number; tint: number }[] = [];
  const cols = ['#ff7fa8', '#ff9dbb', '#fff0f5', '#e0528a', '#5fae5a', '#7cc46a'].map((c) => new THREE.Color(c));
  const blocked = (x: number, z: number): boolean => {
    for (const p of RESERVED) if (Math.hypot(x - p.x, z - p.z) < p.r * 0.8) return true;
    return ground.waterDist(x, z) < 6;
  };
  const put = (x: number, z: number, scale: number): void => {
    index.nearest(x, z, near);
    if (near.dist < near.hw + 2.4 || blocked(x, z)) return;
    const k = R();
    items.push({ x, y: ground.height(x, z) - 0.12, z, rot: R() * TAU, scale, tint: k < 0.4 ? 0 : k < 0.55 ? 1 : k < 0.68 ? 2 : k < 0.78 ? 3 : k < 0.9 ? 4 : 5 });
  };
  const keepOut = [-197, -52, -32, 28, 60, 92].map((s) => (s + L) % L);
  for (let s = 0; s < L; s += low ? 15 : 6.5) {
    track.frameAt(s + R() * 3, f);
    if (f.s > BRIDGE.s0 - 4 && f.s < BRIDGE.s1 + 4) continue;
    if (keepOut.some((k) => Math.abs(k - f.s) < 3)) continue;
    const inTunnel = f.s >= L + TUNNEL.s0 && f.s <= L + TUNNEL.s1;
    for (const side of [-1, 1]) {
      if (R() > (inTunnel ? 0.35 : 0.62)) continue;
      const d = side * (f.hw + 2.4 + R() * 1.2);
      put(f.x + f.rx * d, f.z + f.rz * d, 0.75 + R() * 0.55);
    }
  }
  // 地标脚下再围一圈
  for (const p of RESERVED) {
    if (p.r > 20) continue;
    const n = Math.round(p.r * 0.9);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + R() * 0.5;
      const r = p.r * (0.72 + R() * 0.22);
      put(p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 0.9 + R() * 0.7);
    }
  }
  const geo = kit.own(new THREE.DodecahedronGeometry(0.9, 0));
  const p = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = clamp(p.getY(i) * 0.3 + 0.84, 0.6, 1);
    col[i * 3] = v;
    col[i * 3 + 1] = v;
    col[i * 3 + 2] = v;
    const l = Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) || 1;
    nrm.setXYZ(i, p.getX(i) / l, p.getY(i) / l, p.getZ(i) / l);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.scale(1, 0.74, 1);
  const mat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  for (const m of instancedChunks(
    items,
    (t) => [t.x, t.z],
    330,
    geo,
    mat,
    (mesh, list) => {
      list.forEach((t, i) => {
        tmpObj.position.set(t.x, t.y, t.z);
        tmpObj.rotation.set(0, t.rot, 0);
        tmpObj.scale.setScalar(t.scale);
        tmpObj.updateMatrix();
        mesh.setMatrixAt(i, tmpObj.matrix);
        mesh.setColorAt(i, cols[t.tint]!);
      });
    },
  )) {
    m.castShadow = true;
    m.receiveShadow = true;
    kit.own(m);
    kit.add(scene, m);
  }
}

/** 油菜花田里的花丛：两片交叉的贴图面片 */
function flowers(scene: THREE.Object3D, index: TrackIndex, ground: Ground, kit: Kit, low: boolean): void {
  const R = rnd(555);
  const near = makeNear();
  const a = new THREE.PlaneGeometry(1.4, 1.0);
  a.translate(0, 0.5, 0);
  const b = a.clone();
  b.rotateY(Math.PI / 2);
  const geo = kit.own(mergeGeometries([a, b], false)!);
  a.dispose();
  b.dispose();
  // 法线统一朝上，受光和地面一致
  const nrm = geo.getAttribute('normal');
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
  const tex = kit.own(canvasTexture(128, 128, drawTuft, { anisotropy: 4 }));
  const mat = kit.own(new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 }));
  const tints = [new THREE.Color(1, 1, 1), new THREE.Color(1, 0.96, 0.8), new THREE.Color(1, 0.9, 0.62)];
  for (const f of FLOWER_FIELDS) {
    const n = Math.round(Math.PI * f.rx * f.rz * (low ? 0.06 : 0.16));
    const list: { x: number; y: number; z: number; rot: number; scale: number }[] = [];
    for (let i = 0; i < n * 2 && list.length < n; i++) {
      const e = Math.sqrt(R()) * 0.97;
      const a2 = R() * TAU;
      const x = f.x + Math.cos(a2) * e * f.rx;
      const z = f.z + Math.sin(a2) * e * f.rz;
      index.nearest(x, z, near);
      if (near.dist < near.hw + 1.6 || ground.waterDist(x, z) < 3) continue;
      list.push({ x, y: ground.height(x, z) - 0.05, z, rot: R() * TAU, scale: 0.8 + R() * 0.7 });
    }
    const mesh = kit.own(new THREE.InstancedMesh(geo, mat, list.length));
    list.forEach((t, i) => {
      tmpObj.position.set(t.x, t.y, t.z);
      tmpObj.rotation.set(0, t.rot, 0);
      tmpObj.scale.setScalar(t.scale);
      tmpObj.updateMatrix();
      mesh.setMatrixAt(i, tmpObj.matrix);
      mesh.setColorAt(i, tints[Math.floor(R() * tints.length)]!);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    mesh.computeBoundingSphere();
    kit.add(scene, mesh);
  }
}

/** 河岸、池边的石头，池面上的荷叶 */
function rocksAndLotus(scene: THREE.Object3D, index: TrackIndex, ground: Ground, kit: Kit, low: boolean): void {
  const R = rnd(808);
  const near = makeNear();
  const rocks: { x: number; y: number; z: number; s: number; rot: number }[] = [];
  const put = (x: number, z: number): void => {
    index.nearest(x, z, near);
    if (near.dist < near.hw + 2.5) return;
    rocks.push({ x, y: ground.height(x, z) - 0.15, z, s: 0.5 + R() * R() * 1.6, rot: R() * TAU });
  };
  const step = low ? 14 : 7;
  for (let i = 0; i + 1 < RIVER.length; i++) {
    const a = RIVER[i]!;
    const b = RIVER[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / len;
    const nz = (b[0] - a[0]) / len;
    for (let d = 0; d < len; d += step) {
      const u = d / len;
      for (const side of [-1, 1]) {
        if (R() < 0.35) continue;
        const off = side * (8.6 + R() * 4);
        put(a[0] + (b[0] - a[0]) * u + nx * off, a[1] + (b[1] - a[1]) * u + nz * off);
      }
    }
  }
  for (let k = 0; k < (low ? 26 : 52); k++) {
    const a = R() * TAU;
    const e = 0.9 + R() * 0.13;
    put(POND.x + Math.cos(a) * e * POND.rx, POND.z + Math.sin(a) * e * POND.rz);
  }
  const geo = kit.own(new THREE.DodecahedronGeometry(0.7, 0));
  geo.computeVertexNormals();
  const mat = kit.own(new THREE.MeshStandardMaterial({ color: 0xa39d93, roughness: 0.95, flatShading: true }));
  const mesh = kit.own(new THREE.InstancedMesh(geo, mat, rocks.length));
  rocks.forEach((r, i) => {
    tmpObj.position.set(r.x, r.y, r.z);
    tmpObj.rotation.set(R() * 0.6, r.rot, R() * 0.6);
    tmpObj.scale.set(r.s, r.s * 0.62, r.s * (0.8 + R() * 0.5));
    tmpObj.updateMatrix();
    mesh.setMatrixAt(i, tmpObj.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  kit.add(scene, mesh);

  // 荷叶：浮在水面上的绿圆片，围着岛和岸边成片
  const leaves: { x: number; z: number; s: number }[] = [];
  for (let k = 0; k < (low ? 40 : 90); k++) {
    const a = R() * TAU;
    const e = R() < 0.5 ? 0.3 + R() * 0.22 : 0.62 + R() * 0.2;
    const x = POND.x + Math.cos(a) * e * POND.rx;
    const z = POND.z + Math.sin(a) * e * POND.rz;
    if (ground.height(x, z) > WATER_Y - 0.3) continue;
    leaves.push({ x, z, s: 0.45 + R() * 0.55 });
  }
  const lGeo = kit.own(new THREE.CircleGeometry(0.6, 9));
  lGeo.rotateX(-Math.PI / 2);
  const lMat = kit.own(new THREE.MeshStandardMaterial({ color: 0x4f9a5a, roughness: 0.7 }));
  const lMesh = kit.own(new THREE.InstancedMesh(lGeo, lMat, leaves.length));
  const lc = new THREE.Color();
  leaves.forEach((l, i) => {
    tmpObj.position.set(l.x, WATER_Y + 0.04, l.z);
    tmpObj.rotation.set(0, R() * TAU, 0);
    tmpObj.scale.setScalar(l.s);
    tmpObj.updateMatrix();
    lMesh.setMatrixAt(i, tmpObj.matrix);
    lMesh.setColorAt(i, lc.setHSL(0.3 + vnoise(l.x, l.z) * 0.06, 0.42, 0.42 + R() * 0.1));
  });
  lMesh.instanceMatrix.needsUpdate = true;
  lMesh.instanceColor!.needsUpdate = true;
  lMesh.computeBoundingSphere();
  kit.add(scene, lMesh);
}

export function buildFlora(scene: THREE.Object3D, track: Track, index: TrackIndex, ground: Ground, kit: Kit, low: boolean): void {
  bushes(scene, track, index, ground, kit, low);
  flowers(scene, index, ground, kit, low);
  rocksAndLotus(scene, index, ground, kit, low);
}
