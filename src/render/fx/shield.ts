import * as THREE from 'three';
import { damp } from '../../core/math';
import type { VehicleState } from '../../sim/types';

const VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  vP = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // 椭球：法线按逆转置算
  vec3 s = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  vN = normalize(mat3(modelMatrix) * (normal / (s * s)));
  vV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform float uFlash;
uniform float uAlpha;
varying vec3 vN;
varying vec3 vV;
varying vec3 vP;
void main() {
  float rim = clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
  float glow = rim * rim;
  // 往上流动的扫描纹 + 斜向细纹，让罩子有「能量场」的感觉
  float sweep = smoothstep(0.86, 1.0, sin(vP.y * 3.2 - uTime * 2.6) * 0.5 + 0.5);
  float fine = 0.5 + 0.5 * sin((vP.x + vP.z) * 16.0 + vP.y * 9.0 + uTime * 3.0);
  vec3 base = mix(vec3(0.08, 0.62, 1.0), vec3(0.45, 0.95, 1.0), fine * 0.6);
  // 中间几乎全透明（不能把车挡住），亮度都放在轮廓和扫描纹上
  vec3 col = base * (glow * 2.0 + 0.02 + fine * 0.025 + sweep * 0.22);
  col += vec3(0.9, 1.0, 1.0) * uFlash * (0.1 + glow * 1.5);
  gl_FragColor = vec4(col * uAlpha, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** 一辆车的护盾罩：半透明能量球，出现时弹开、消失时收拢；挡下攻击时闪一下。 */
export class ShieldFx {
  readonly mesh: THREE.Mesh;
  /** 出现程度 0..1 */
  k = 0;
  /** 挡下攻击时的闪光 0..1 */
  flash = 0;
  private readonly mat: THREE.ShaderMaterial;

  /** geo 由 Effects 统一建、统一释放，多辆车共用 */
  constructor(scene: THREE.Scene, geo: THREE.BufferGeometry) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uFlash: { value: 0 }, uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.visible = false;
    this.mesh.renderOrder = 12;
    this.mesh.name = 'shield';
    scene.add(this.mesh);
  }

  /** active = 护盾还在；返回 false 表示已经完全消失，可以回收 */
  update(st: VehicleState, active: boolean, dt: number, time: number): boolean {
    this.k = damp(this.k, active ? 1 : 0, active ? 9 : 7, dt);
    if (active) this.k = Math.min(1, this.k + dt * 2);
    this.flash = Math.max(0, this.flash - dt * 3.2);
    if (!active && this.k < 0.02) {
      this.k = 0;
      this.mesh.visible = false;
      return false;
    }
    const pop = 0.55 + 0.45 * this.k;
    this.mesh.visible = true;
    this.mesh.position.set(st.x, st.y + 0.78, st.z);
    this.mesh.rotation.y = st.heading;
    this.mesh.scale.set(1.85 * pop, 1.5 * pop, 2.85 * pop);
    this.mat.uniforms['uTime']!.value = time;
    this.mat.uniforms['uFlash']!.value = this.flash;
    this.mat.uniforms['uAlpha']!.value = this.k;
    return true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mat.dispose();
  }
}
