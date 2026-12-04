import * as THREE from 'three';

const MAX = 48; // 8 辆车 × 2 个排气口 × 内外两层

const VERT = /* glsl */ `
varying float vAlong;
varying float vRim;
varying vec3 vCol;
void main() {
  vAlong = uv.y;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  // 单位圆锥被拉成了瘦长的锥（半径 r、长 len），法线要按逆转置来算，
  // 否则边缘淡出会跟着缩放走形
  vec2 rad = position.xy;
  float rl = max(length(rad), 1e-4);
  float r = length(instanceMatrix[0].xyz);
  float len = max(length(instanceMatrix[2].xyz), 1e-4);
  vec3 nl = vec3(rad.x / rl * len, rad.y / rl * len, -r);
  vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * (nl / vec3(r, r, len)));
  vRim = abs(dot(n, normalize(cameraPosition - wp.xyz)));
  vCol = instanceColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
varying float vAlong;
varying float vRim;
varying vec3 vCol;
void main() {
  // 插值出来的 vAlong 可能略微越界，pow 的底数必须先夹住：
  // 负数开方得到 NaN，进了泛光链会把整幅画面染黑
  float tail = clamp(1.0 - vAlong, 0.0, 1.0);
  float body = pow(clamp(vRim, 0.0, 1.0), 1.5);   // 轮廓边缘淡出，看起来有体积
  float along = pow(tail, 1.25);                  // 越往尾端越淡
  vec3 col = vCol * body * along;
  // 喷口附近一小段烧得发白
  col += vec3(1.0) * pow(tail, 6.0) * body * 0.45;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * 尾焰：两层锥体（外焰 + 内焰），全场所有排气口共用一个实例化网格、一次 draw call。
 * 锥体底面在原点、尖端指向 -Z（车尾方向），每帧由调用方给出位置、朝向、尺寸和颜色。
 */
export class Flames {
  readonly mesh: THREE.InstancedMesh;
  private count = 0;
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly c = new THREE.Color();

  constructor() {
    const geo = new THREE.CylinderGeometry(0, 1, 1, 16, 1, true);
    geo.translate(0, 0.5, 0); // 底面落在 y = 0
    geo.rotateX(-Math.PI / 2); // +Y → -Z：尖端指向车尾
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.c.setRGB(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 15;
    this.mesh.name = 'flames';
  }

  begin(): void {
    this.count = 0;
  }

  /**
   * 加一个锥。pos = 喷口位置，quat = 车身朝向，radius / length = 尺寸，
   * (r, g, b) = 线性 HDR 颜色，wobble = 锥尖的抖动角（弧度）。
   */
  add(pos: THREE.Vector3, quat: THREE.Quaternion, radius: number, length: number, r: number, g: number, b: number, wobble: number): void {
    if (this.count >= MAX) return;
    this.euler.set((Math.random() - 0.5) * wobble, (Math.random() - 0.5) * wobble, 0);
    this.q.copy(quat).multiply(this.tilt.setFromEuler(this.euler));
    this.m.compose(pos, this.q, this.s.set(radius, radius, length));
    this.mesh.setMatrixAt(this.count, this.m);
    this.mesh.setColorAt(this.count, this.c.setRGB(r, g, b));
    this.count++;
  }

  end(): void {
    this.mesh.count = this.count;
    // 没有尾焰时整个网格不画，省一次 draw call
    this.mesh.visible = this.count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    // InstancedMesh 自己还挂着实例矩阵 / 实例颜色的显存，不释放会每场比赛漏一份
    this.mesh.dispose();
    this.mesh.removeFromParent();
  }
}
