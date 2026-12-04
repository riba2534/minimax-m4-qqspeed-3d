import * as THREE from 'three';
import type { Track, TrackFrame } from '../../../sim/track';
import type { Ground } from './terrain';
import { type Kit, type TrackIndex, instancedChunks, makeNear, mod, rnd, tmpObj } from './util';

export interface Petals {
  update(dt: number, camera: THREE.Camera): void;
}

interface Flat {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  rot: number;
  scale: number;
  tint: number;
}

const TINTS = ['#ffd9e6', '#ffc2d6', '#ffffff', '#ffb0c9', '#ffe9f0'].map((c) => new THREE.Color(c));
const UP = new THREE.Vector3(0, 1, 0);

/** 菱形小花瓣：两片三角形，尖端浅、根部深 */
function petalGeo(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const top = [0, 0.5, 0];
  const right = [0.34, 0.06, 0];
  const bottom = [0, -0.5, 0];
  const left = [-0.34, 0.06, 0];
  const pos = [...top, ...right, ...bottom, ...bottom, ...left, ...top];
  const col: number[] = [];
  for (const v of [0.82, 1, 1, 1, 1, 0.82]) col.push(v, v, v);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/**
 * 花瓣：空中飘落的（跟着相机走的一盒，600 片以内）和落在路面、树下的（静态）。
 * 飘落的那批每帧只改实例矩阵，不新建对象。
 */
export function buildPetals(
  scene: THREE.Object3D,
  track: Track,
  index: TrackIndex,
  ground: Ground,
  kit: Kit,
  low: boolean,
  roadside: readonly { x: number; z: number }[],
): Petals {
  const R = rnd(9001);
  const geo = kit.own(petalGeo());
  const L = track.length;
  const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 10, curv: 0 };
  const near = makeNear();

  // ------------------------------------------------------------ 落在地上的
  const flats: Flat[] = [];
  const flat = (x: number, y: number, z: number, nx: number, ny: number, nz: number): void => {
    flats.push({ x, y, z, nx, ny, nz, rot: R() * Math.PI * 2, scale: 0.2 + R() * 0.16, tint: Math.floor(R() * TINTS.length) });
  };
  // 路面：多数落在两侧路缘，少数散在路中间
  const roadCount = low ? 1300 : 2600;
  for (let i = 0; i < roadCount; i++) {
    const s = R() * L;
    if (s < 4 || s > L - 4) continue;
    track.frameAt(s, f);
    const edge = R() < 0.72;
    const d = edge ? (R() < 0.5 ? -1 : 1) * (f.hw - 0.3 - R() * R() * 3.4) : (R() * 2 - 1) * (f.hw - 0.4);
    const nl = Math.hypot(f.slope, 1);
    flat(f.x + f.rx * d, track.heightAt(s) + 0.04, f.z + f.rz * d, (-f.slope * f.tx) / nl, 1 / nl, (-f.slope * f.tz) / nl);
  }
  // 树下
  for (const t of roadside) {
    const n = low ? 3 : 6;
    for (let k = 0; k < n; k++) {
      const a = R() * Math.PI * 2;
      const r = 0.8 + R() * 4.6;
      const x = t.x + Math.cos(a) * r;
      const z = t.z + Math.sin(a) * r;
      index.nearest(x, z, near);
      if (near.dist < near.hw + 0.7) {
        if (near.dist > near.hw - 0.2) continue;
        flat(x, track.heightAt(near.s) + 0.04, z, 0, 1, 0);
      } else if (ground.waterDist(x, z) > 1) {
        flat(x, ground.height(x, z) + 0.06, z, 0, 1, 0);
      }
    }
  }
  const flatMat = kit.own(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const nv = new THREE.Vector3();
  for (const m of instancedChunks(
    flats,
    (p) => [p.x, p.z],
    330,
    geo,
    flatMat,
    (mesh, list) => {
      list.forEach((p, i) => {
        tmpObj.position.set(p.x, p.y, p.z);
        tmpObj.quaternion.copy(qa.setFromUnitVectors(UP, nv.set(p.nx, p.ny, p.nz))).multiply(qb.setFromAxisAngle(UP, p.rot));
        tmpObj.scale.setScalar(p.scale);
        tmpObj.updateMatrix();
        mesh.setMatrixAt(i, tmpObj.matrix);
        mesh.setColorAt(i, TINTS[p.tint]!);
      });
    },
  )) {
    m.receiveShadow = true;
    kit.own(m);
    kit.add(scene, m);
  }

  // ------------------------------------------------------------ 空中飘落的
  const N = low ? 300 : 600;
  const BOX = 64;
  const BOX_Y = 15;
  const WIND_X = 1.3;
  const WIND_Z = -0.8;
  const bx = new Float32Array(N);
  const by = new Float32Array(N);
  const bz = new Float32Array(N);
  const vy = new Float32Array(N);
  const amp = new Float32Array(N);
  const fr = new Float32Array(N);
  const ph = new Float32Array(N);
  const sx = new Float32Array(N);
  const sy = new Float32Array(N);
  const sz = new Float32Array(N);
  const sc = new Float32Array(N);
  const airMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }));
  const air = kit.own(new THREE.InstancedMesh(geo, airMat, N));
  for (let i = 0; i < N; i++) {
    bx[i] = R() * BOX;
    by[i] = R() * BOX_Y;
    bz[i] = R() * BOX;
    vy[i] = 0.7 + R() * 1.1;
    amp[i] = 0.4 + R() * 0.9;
    fr[i] = 0.8 + R() * 1.6;
    ph[i] = R() * Math.PI * 2;
    sx[i] = (R() - 0.5) * 7;
    sy[i] = (R() - 0.5) * 5;
    sz[i] = (R() - 0.5) * 7;
    sc[i] = 0.17 + R() * 0.14;
    air.setColorAt(i, TINTS[Math.floor(R() * TINTS.length)]!);
  }
  air.instanceColor!.needsUpdate = true;
  air.frustumCulled = false;
  air.receiveShadow = true;
  kit.add(scene, air);

  let t = 0;
  const setAir = (cam: THREE.Vector3): void => {
    const cx = cam.x;
    const cz = cam.z;
    const baseY = ground.height(cx, cz) + 0.55;
    for (let i = 0; i < N; i++) {
      const px = bx[i]! + WIND_X * t + Math.sin(t * fr[i]! + ph[i]!) * amp[i]!;
      const py = by[i]! - vy[i]! * t;
      const pz = bz[i]! + WIND_Z * t + Math.cos(t * fr[i]! * 0.8 + ph[i]!) * amp[i]!;
      const x = cx + mod(px - cx + BOX / 2, BOX) - BOX / 2;
      const y = baseY + mod(py - baseY, BOX_Y);
      const z = cz + mod(pz - cz + BOX / 2, BOX) - BOX / 2;
      tmpObj.position.set(x, y, z);
      tmpObj.rotation.set(t * sx[i]! + ph[i]!, t * sy[i]!, t * sz[i]!);
      // 贴到镜头跟前的花瓣按距离缩小，免得一整片糊在画面上
      const d2 = (x - cx) ** 2 + (y - cam.y) ** 2 + (z - cz) ** 2;
      tmpObj.scale.setScalar(sc[i]! * Math.min(1, d2 / 20));
      tmpObj.updateMatrix();
      air.setMatrixAt(i, tmpObj.matrix);
    }
    air.instanceMatrix.needsUpdate = true;
  };
  setAir(new THREE.Vector3(0, 3, 0));

  return {
    update(dt: number, camera: THREE.Camera): void {
      t += dt;
      setAir(camera.position);
    },
  };
}
