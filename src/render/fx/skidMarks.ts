import * as THREE from 'three';

const STRIDE = 6; // x y z alpha birth u

/** 一条胎痕（一个车轮）的接续状态 */
export interface SkidStrip {
  on: boolean;
  /** 上一截的中心 */
  cx: number;
  cz: number;
  /** 上一截的左右端点 */
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
  /** 上一截的不透明度 */
  a: number;
  /** 上一截的横向（垂直于行进方向） */
  nx: number;
  nz: number;
}

export function makeStrip(): SkidStrip {
  return { on: false, cx: 0, cz: 0, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, a: 0, nx: 1, nz: 0 };
}

const VERT = /* glsl */ `
attribute vec3 aInfo;
uniform float uTime;
uniform float uLife;
varying float vAlpha;
varying float vEdge;
#include <fog_pars_vertex>
void main() {
  float age = uTime - aInfo.y;
  vAlpha = aInfo.x * (1.0 - smoothstep(uLife * 0.4, uLife, age));
  vEdge = aInfo.z;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying float vEdge;
#include <fog_pars_fragment>
void main() {
  // 胎痕两侧柔边，中间实
  float a = vAlpha * (1.0 - smoothstep(0.5, 1.0, abs(vEdge * 2.0 - 1.0)));
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/**
 * 地面胎痕：固定长度的环形缓冲，每个四边形一截，按出生时间在着色器里渐隐。
 * 写满后覆盖最老的，所以显存是固定的；每帧只上传新写的几截。
 */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly capacity: number;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InterleavedBuffer;
  private readonly rangeA = { start: 0, count: 0 };
  private readonly rangeB = { start: 0, count: 0 };
  private readonly material: THREE.ShaderMaterial;
  private head = 0;
  private dirtyStart = -1;
  private dirtyCount = 0;
  /** 累计写过多少截四边形，用来限定绘制范围 */
  private written = 0;

  constructor(capacity = 4096, life = 9) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * 4 * STRIDE);
    this.buffer = new THREE.InterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.InterleavedBufferAttribute(this.buffer, 3, 0));
    geo.setAttribute('aInfo', new THREE.InterleavedBufferAttribute(this.buffer, 3, 3));
    const idx = new Uint16Array(capacity * 6);
    for (let q = 0; q < capacity; q++) {
      const v = q * 4;
      idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], q * 6);
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // 没写过胎痕时一个三角形都不提交
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uTime: { value: 0 }, uLife: { value: life }, uColor: { value: new THREE.Color(0x060607) } },
      ]),
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'skidMarks';
  }

  private writeQuad(s: SkidStrip, lx: number, ly: number, lz: number, rx: number, ry: number, rz: number, a: number, time: number): void {
    const q = this.head;
    const d = this.data;
    let o = q * 4 * STRIDE;
    // 上一截的左右端点 → 这一截的左右端点
    d[o] = s.lx; d[o + 1] = s.ly; d[o + 2] = s.lz; d[o + 3] = s.a; d[o + 4] = time; d[o + 5] = 0;
    o += STRIDE;
    d[o] = s.rx; d[o + 1] = s.ry; d[o + 2] = s.rz; d[o + 3] = s.a; d[o + 4] = time; d[o + 5] = 1;
    o += STRIDE;
    d[o] = lx; d[o + 1] = ly; d[o + 2] = lz; d[o + 3] = a; d[o + 4] = time; d[o + 5] = 0;
    o += STRIDE;
    d[o] = rx; d[o + 1] = ry; d[o + 2] = rz; d[o + 3] = a; d[o + 4] = time; d[o + 5] = 1;

    if (this.dirtyStart < 0) this.dirtyStart = q;
    this.dirtyCount++;
    this.written++;
    this.head = (q + 1) % this.capacity;
    s.lx = lx; s.ly = ly; s.lz = lz;
    s.rx = rx; s.ry = ry; s.rz = rz;
    s.a = a;
  }

  /**
   * 往一条胎痕上接一个点。(nx, nz) 是垂直于行进方向的单位向量，halfWidth 是半个胎宽。
   * 离上一个点太近就先不写，等下一次；离得太远（瞬移、复位）就断开另起一段。
   */
  addPoint(s: SkidStrip, x: number, y: number, z: number, nx: number, nz: number, halfWidth: number, alpha: number, time: number, minStep: number): void {
    const lx = x - nx * halfWidth;
    const lz = z - nz * halfWidth;
    const rx = x + nx * halfWidth;
    const rz = z + nz * halfWidth;
    if (!s.on) {
      s.on = true;
      s.cx = x;
      s.cz = z;
      s.nx = nx;
      s.nz = nz;
      // 开头从透明渐入
      s.lx = lx; s.ly = y; s.lz = lz;
      s.rx = rx; s.ry = y; s.rz = rz;
      s.a = 0;
      return;
    }
    const d2 = (x - s.cx) * (x - s.cx) + (z - s.cz) * (z - s.cz);
    if (d2 < minStep * minStep) return;
    s.cx = x;
    s.cz = z;
    // 记下最新的横向：收尾的切向由它算。长漂移绕了半圈，起点记下的法线早就反了
    s.nx = nx;
    s.nz = nz;
    if (d2 > 36) {
      s.lx = lx; s.ly = y; s.lz = lz;
      s.rx = rx; s.ry = y; s.rz = rz;
      s.a = 0;
      return;
    }
    this.writeQuad(s, lx, y, lz, rx, y, rz, alpha, time);
  }

  /** 收尾：沿行进方向再拖出一小截渐隐到透明的，之后再接点就是新的一段 */
  lift(s: SkidStrip, time: number, step: number): void {
    if (!s.on) return;
    // 沿行进方向往前拖：法线是 (vdz, -vdx)，行进方向就是 (-nz, nx)
    const tx = -s.nz * step;
    const tz = s.nx * step;
    this.writeQuad(s, s.lx + tx, s.ly, s.lz + tz, s.rx + tx, s.ry, s.rz + tz, 0, time);
    s.on = false;
  }

  /** 每帧调用：推进时钟，上传新写的四边形 */
  update(time: number): void {
    (this.material.uniforms['uTime'] as THREE.IUniform<number>).value = time;
    if (this.dirtyCount === 0) return;
    this.mesh.geometry.setDrawRange(0, Math.min(this.written, this.capacity) * 6);
    const per = 4 * STRIDE;
    const cap = this.capacity;
    this.buffer.clearUpdateRanges();
    if (this.dirtyCount >= cap) {
      this.rangeA.start = 0;
      this.rangeA.count = cap * per;
      this.buffer.updateRanges.push(this.rangeA);
    } else if (this.dirtyStart + this.dirtyCount <= cap) {
      this.rangeA.start = this.dirtyStart * per;
      this.rangeA.count = this.dirtyCount * per;
      this.buffer.updateRanges.push(this.rangeA);
    } else {
      const first = cap - this.dirtyStart;
      this.rangeA.start = this.dirtyStart * per;
      this.rangeA.count = first * per;
      this.rangeB.start = 0;
      this.rangeB.count = (this.dirtyCount - first) * per;
      this.buffer.updateRanges.push(this.rangeA, this.rangeB);
    }
    this.buffer.needsUpdate = true;
    this.dirtyStart = -1;
    this.dirtyCount = 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mesh.removeFromParent();
  }
}
