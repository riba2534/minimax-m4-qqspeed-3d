import * as THREE from 'three';
import type { Bag } from './terrain';

/** 一组待实例化的物件：位置 / 朝向 / 缩放 / 颜色。攒够了一起交给 InstancedMesh。 */
export class InstSet {
  readonly mats: THREE.Matrix4[] = [];
  readonly cols: (THREE.Color | undefined)[] = [];
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Euler();
  private readonly up = new THREE.Vector3(0, 1, 0);

  /** 用欧拉角摆放 */
  add(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0, color?: THREE.Color): void {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    this.push(x, y, z, sx, sy, sz, color);
  }

  /** 让物件的 +Y 轴指向 dir（冰柱、水晶从岩壁里长出来时用） */
  addDir(x: number, y: number, z: number, dir: THREE.Vector3, sx: number, sy: number, sz: number, spin = 0, color?: THREE.Color): void {
    this.q.setFromUnitVectors(this.up, dir);
    if (spin !== 0) this.q.multiply(new THREE.Quaternion().setFromAxisAngle(this.up, spin));
    this.push(x, y, z, sx, sy, sz, color);
  }

  private push(x: number, y: number, z: number, sx: number, sy: number, sz: number, color?: THREE.Color): void {
    this.mats.push(new THREE.Matrix4().compose(this.p.set(x, y, z), this.q, this.s.set(sx, sy, sz)));
    this.cols.push(color);
  }

  get count(): number {
    return this.mats.length;
  }

  build(geo: THREE.BufferGeometry, mat: THREE.Material, bag: Bag, castShadow = false): THREE.InstancedMesh | null {
    if (this.mats.length === 0) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, this.mats.length);
    const white = new THREE.Color(1, 1, 1);
    this.mats.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, this.cols[i] ?? white);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.computeBoundingSphere();
    bag.own(mesh);
    return mesh;
  }
}

/**
 * 冰晶 / 水晶 / 冰柱共用的几何体：六棱柱，腰部收一点，顶端是尖。
 * 底面半径 1、高 1，平直着色（每个面一个法线），棱面才有棱角分明的反光。
 */
export function shardGeometry(): THREE.BufferGeometry {
  const sides = 6;
  const ring = (r: number, y: number): THREE.Vector3[] =>
    Array.from({ length: sides }, (_, k) => {
      const a = (k / sides) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    });
  const low = ring(1, 0);
  const mid = ring(0.8, 0.72);
  const top = new THREE.Vector3(0, 1, 0);
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    // 统一成朝外的绕序：面法线和「面心 − 轴心」同向
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const out = new THREE.Vector3().addVectors(a, b).add(c).multiplyScalar(1 / 3).sub(new THREE.Vector3(0, 0.45, 0));
    if (n.dot(out) < 0) pos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    else pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    tri(low[k]!, mid[k]!, low[k1]!);
    tri(low[k1]!, mid[k]!, mid[k1]!);
    tri(mid[k]!, top, mid[k1]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
