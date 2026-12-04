import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, makeAtlas } from './atlas';

/** 渲染方式 */
export const MODE_BILLBOARD = 0;
export const MODE_STREAK = 1;
export const MODE_GROUND = 2;

/** 粒子池 + 即时贴片共用的实例上限（契约：同时存活粒子 ≤ 2500） */
export const MAX_INSTANCES = 2500;
/** 池里能放多少个有寿命的粒子，剩下的留给只画一帧的贴片 */
const POOL_SIZE = 2380;
const MAX_IMMEDIATE = 120;
/** 每个实例占的 float 数 */
const STRIDE = 17;

/** 发射粒子用的参数表。调用方改 `Particles.spec` 的字段再 emit，全程不分配对象。 */
export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 存活秒数 */
  life: number;
  /** 出生 / 消失时的边长（米） */
  size0: number;
  size1: number;
  /** 线性颜色，可以大于 1（喂给泛光） */
  r: number;
  g: number;
  b: number;
  alpha: number;
  /** 图集里的图形编号 */
  frame: number;
  /** 0 = 普通混合，1 = 纯加色 */
  add: number;
  mode: number;
  /** 速度衰减（1/s） */
  drag: number;
  /** 向下加速度（m/s²），负数表示往上飘 */
  grav: number;
  rot: number;
  spin: number;
  /**
   * STREAK：拉伸向量。stretch > 0 时 = 速度 × stretch（秒），跟着速度变；
   * stretch = 0 时直接用 (sx, sy, sz)。GROUND：(sx, sy, sz) 是地面法线。
   */
  sx: number;
  sy: number;
  sz: number;
  stretch: number;
  /** 淡入占寿命的比例 */
  fadeIn: number;
  /** 淡出曲线：alpha × (1 - t^fadeOut) */
  fadeOut: number;
  /** 地面高度（绝对 y）。粒子掉到这个高度就停住并弹一下 */
  floor: number;
  bounce: number;
  /** 贴片伸到地面以下的部分是否淡出（1 = 淡出）。不设地面高度时无效果 */
  soft: number;
}

export function makeSpec(): ParticleSpec {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    life: 1, size0: 1, size1: 1,
    r: 1, g: 1, b: 1, alpha: 1,
    frame: 0, add: 1, mode: MODE_BILLBOARD,
    drag: 0, grav: 0, rot: 0, spin: 0,
    sx: 0, sy: 1, sz: 0, stretch: 0,
    fadeIn: 0, fadeOut: 1, floor: -1e9, bounce: 0, soft: 0,
  };
}

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iA;      // 边长, 旋转, 图形编号, 加色比例
attribute vec4 iColor;
attribute vec4 iDir;    // 拉伸向量 / 地面法线, 渲染方式
attribute vec2 iExtra;  // 地面高度, 是否贴地淡出
uniform vec2 uGrid;
varying vec2 vUv;
varying vec2 vLocal;
varying vec4 vColor;
varying float vAdd;
varying float vDepth;
varying float vWorldY;
varying float vFloor;
varying float vSoft;

void main() {
  vLocal = uv;
  float size = iA.x;
  vec2 corner = position.xy;
  float mode = iDir.w;
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp;
  if (mode > 1.5) {
    // 贴地：四边形躺在地面（法线 iDir.xyz）上
    vec3 n = normalize(iDir.xyz);
    vec3 t = normalize(abs(n.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : cross(n, vec3(0.0, 1.0, 0.0)));
    vec3 b = cross(n, t);
    float c = cos(iA.y);
    float s = sin(iA.y);
    vec2 o = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    wp = iPos + t * o.x + b * o.y + n * 0.06;
  } else {
    vec2 o;
    vec3 dv = (viewMatrix * vec4(iDir.xyz, 0.0)).xyz;
    float sl = length(dv.xy);
    if (mode > 0.5 && sl > 1e-4) {
      // 沿速度方向拉长：长度 = 边长 + 投影后的拉伸量
      vec2 dir = dv.xy / sl;
      o = dir * corner.x * (size + sl) + vec2(-dir.y, dir.x) * corner.y * size;
    } else {
      float c = cos(iA.y);
      float s = sin(iA.y);
      o = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    }
    wp = iPos + camRight * o.x + camUp * o.y;
  }
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vWorldY = wp.y;
  vFloor = iExtra.x;
  vSoft = iExtra.y;
  gl_Position = projectionMatrix * mv;
  vDepth = -mv.z;
  float f = iA.z;
  // 画布第 0 行在贴图上半部（flipY），所以行号要倒过来
  vUv = (vec2(mod(f, uGrid.x), uGrid.y - 1.0 - floor(f / uGrid.x)) + uv) / uGrid;
  vColor = iColor;
  vAdd = iA.w;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
varying vec2 vUv;
varying vec2 vLocal;
varying vec4 vColor;
varying float vAdd;
varying float vDepth;
varying float vWorldY;
varying float vFloor;
varying float vSoft;

void main() {
  float a = texture2D(uMap, vUv).a * vColor.a;
  // 贴地贴片是斜着看的，mipmap 会取到很糊的层级、串到相邻格子，四边露出一圈矩形；
  // 四周强制淡出，贴片边界就不会被看见
  float e = min(min(vLocal.x, 1.0 - vLocal.x), min(vLocal.y, 1.0 - vLocal.y));
  a *= smoothstep(0.0, 0.05, e);
  // 贴片下半截伸到地面以下时会被深度测试切出一条硬线；知道地面高度的话，
  // 靠近地面的那一截提前淡出
  if (vSoft > 0.5) a *= smoothstep(vFloor, vFloor + 0.45, vWorldY);
  if (a < 0.004) discard;
  vec3 col = vColor.rgb;
  // 雾：普通混合的粒子融进雾色，加色的粒子直接淡出
  float fog = smoothstep(uFogNear, uFogFar, vDepth);
  col = mix(col, uFogColor, fog * (1.0 - vAdd)) * (1.0 - fog * vAdd);
  // 预乘 alpha：一张图里既能画烟也能画加色的火花
  gl_FragColor = vec4(col * a, a * (1.0 - vAdd));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * 全部粒子共用一个实例化网格、一次 draw call。
 * 池里的粒子按「结构数组」存，有寿命；另有少量只画一帧的即时贴片（`sprite` / `streak` / `ground`），
 * 每帧和粒子写进同一块实例缓冲。
 */
export class Particles {
  readonly mesh: THREE.Mesh;
  readonly spec = makeSpec();
  /** 当前存活的粒子数（池内 + 本帧刚发射还没模拟的） */
  alive = 0;

  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly data: Float32Array;
  private readonly range = { start: 0, count: 0 };
  private readonly material: THREE.ShaderMaterial;
  private readonly atlas: THREE.CanvasTexture;

  // 池：结构数组
  private readonly px = new Float32Array(POOL_SIZE);
  private readonly py = new Float32Array(POOL_SIZE);
  private readonly pz = new Float32Array(POOL_SIZE);
  private readonly vx = new Float32Array(POOL_SIZE);
  private readonly vy = new Float32Array(POOL_SIZE);
  private readonly vz = new Float32Array(POOL_SIZE);
  private readonly age = new Float32Array(POOL_SIZE);
  private readonly life = new Float32Array(POOL_SIZE);
  private readonly size0 = new Float32Array(POOL_SIZE);
  private readonly size1 = new Float32Array(POOL_SIZE);
  private readonly r = new Float32Array(POOL_SIZE);
  private readonly g = new Float32Array(POOL_SIZE);
  private readonly b = new Float32Array(POOL_SIZE);
  private readonly alpha = new Float32Array(POOL_SIZE);
  private readonly frame = new Float32Array(POOL_SIZE);
  private readonly add = new Float32Array(POOL_SIZE);
  private readonly mode = new Float32Array(POOL_SIZE);
  private readonly drag = new Float32Array(POOL_SIZE);
  private readonly grav = new Float32Array(POOL_SIZE);
  private readonly rot = new Float32Array(POOL_SIZE);
  private readonly spin = new Float32Array(POOL_SIZE);
  private readonly sx = new Float32Array(POOL_SIZE);
  private readonly sy = new Float32Array(POOL_SIZE);
  private readonly sz = new Float32Array(POOL_SIZE);
  private readonly stretch = new Float32Array(POOL_SIZE);
  private readonly fadeIn = new Float32Array(POOL_SIZE);
  private readonly fadeOut = new Float32Array(POOL_SIZE);
  private readonly floor = new Float32Array(POOL_SIZE);
  private readonly bounce = new Float32Array(POOL_SIZE);
  private readonly soft = new Float32Array(POOL_SIZE);

  /** 空闲槽位栈：栈顶在数组末尾 */
  private readonly free = new Int32Array(POOL_SIZE);
  private freeCount = POOL_SIZE;
  /** 用到过的最大槽位号 + 1，模拟时只遍历到这里 */
  private hi = 0;
  /** 池满时轮流覆盖的槽位 */
  private victim = 0;
  private pending = 0;
  /** 实例缓冲的写指针：已写入的持久粒子数 */
  private cursor = 0;
  private imm = 0;

  constructor(fog: THREE.Fog | THREE.FogExp2 | null) {
    this.data = new Float32Array(MAX_INSTANCES * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    geo.setIndex([0, 1, 2, 2, 1, 3]);
    geo.setAttribute('iPos', new THREE.InterleavedBufferAttribute(this.buffer, 3, 0));
    geo.setAttribute('iA', new THREE.InterleavedBufferAttribute(this.buffer, 4, 3));
    geo.setAttribute('iColor', new THREE.InterleavedBufferAttribute(this.buffer, 4, 7));
    geo.setAttribute('iDir', new THREE.InterleavedBufferAttribute(this.buffer, 4, 11));
    geo.setAttribute('iExtra', new THREE.InterleavedBufferAttribute(this.buffer, 2, 15));
    geo.instanceCount = 0;
    this.geometry = geo;

    this.atlas = makeAtlas();
    const linear = fog instanceof THREE.Fog ? fog : null;
    const fogColor = linear ? linear.color.clone() : new THREE.Color(0xffffff);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uMap: { value: this.atlas },
        uGrid: { value: new THREE.Vector2(ATLAS_COLS, ATLAS_ROWS) },
        uFogColor: { value: fogColor },
        uFogNear: { value: linear ? linear.near : 1e6 },
        uFogFar: { value: linear ? linear.far : 2e6 },
      },
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.name = 'particles';

    for (let i = 0; i < POOL_SIZE; i++) this.free[i] = POOL_SIZE - 1 - i;
  }

  /** 发射一个粒子。池满时覆盖最老的，不扩容。 */
  emit(s: ParticleSpec): void {
    let i: number;
    if (this.freeCount > 0) {
      i = this.free[--this.freeCount]!;
    } else {
      i = this.victim;
      this.victim = (this.victim + 1) % POOL_SIZE;
    }
    // hi 是「用到的最大槽位号 + 1」。空闲栈后进先出，新粒子可能落在任意下标，
    // 不能用「池大小 - 空闲数」推算，否则会把还活着的粒子排除在模拟之外
    this.hi = Math.max(this.hi, i + 1);
    this.px[i] = s.x;
    this.py[i] = s.y;
    this.pz[i] = s.z;
    this.vx[i] = s.vx;
    this.vy[i] = s.vy;
    this.vz[i] = s.vz;
    this.age[i] = 0;
    this.life[i] = s.life;
    this.size0[i] = s.size0;
    this.size1[i] = s.size1;
    this.r[i] = s.r;
    this.g[i] = s.g;
    this.b[i] = s.b;
    this.alpha[i] = s.alpha;
    this.frame[i] = s.frame;
    this.add[i] = s.add;
    this.mode[i] = s.mode;
    this.drag[i] = s.drag;
    this.grav[i] = s.grav;
    this.rot[i] = s.rot;
    this.spin[i] = s.spin;
    this.sx[i] = s.sx;
    this.sy[i] = s.sy;
    this.sz[i] = s.sz;
    this.stretch[i] = s.stretch;
    this.fadeIn[i] = s.fadeIn;
    this.fadeOut[i] = s.fadeOut;
    this.floor[i] = s.floor;
    this.bounce[i] = s.bounce;
    this.soft[i] = s.soft;
    this.pending++;
    this.alive++;
  }

  /** 一帧开始：推进模拟，把存活的粒子写进实例缓冲。之后的即时贴片接在后面写。 */
  begin(dt: number): void {
    const data = this.data;
    const free = this.free;
    let freeN = this.freeCount;
    let n = 0;
    for (let i = 0; i < this.hi; i++) {
      const life = this.life[i]!;
      if (life <= 0) continue;
      const age = this.age[i]! + dt;
      if (age >= life) {
        this.life[i] = 0;
        free[freeN++] = i;
        continue;
      }
      this.age[i] = age;
      const t = age / life;

      let vx = this.vx[i]!;
      let vy = this.vy[i]!;
      let vz = this.vz[i]!;
      const drag = this.drag[i]!;
      if (drag > 0) {
        const k = Math.exp(-drag * dt);
        vx *= k;
        vy *= k;
        vz *= k;
      }
      vy -= this.grav[i]! * dt;
      let y = this.py[i]! + vy * dt;
      const floor = this.floor[i]!;
      if (y < floor) {
        y = floor;
        vy = -vy * this.bounce[i]!;
        vx *= 0.6;
        vz *= 0.6;
      }
      this.vx[i] = vx;
      this.vy[i] = vy;
      this.vz[i] = vz;
      this.py[i] = y;
      const x = (this.px[i]! += vx * dt);
      const z = (this.pz[i]! += vz * dt);
      const rot = (this.rot[i]! += this.spin[i]! * dt);

      const grow = 1 - (1 - t) * (1 - t);
      const fadeIn = this.fadeIn[i]!;
      let a = this.alpha[i]! * (1 - Math.pow(t, this.fadeOut[i]!));
      if (fadeIn > 0 && t < fadeIn) a *= t / fadeIn;

      const o = n * STRIDE;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = z;
      data[o + 3] = this.size0[i]! + (this.size1[i]! - this.size0[i]!) * grow;
      data[o + 4] = rot;
      data[o + 5] = this.frame[i]!;
      data[o + 6] = this.add[i]!;
      data[o + 7] = this.r[i]!;
      data[o + 8] = this.g[i]!;
      data[o + 9] = this.b[i]!;
      data[o + 10] = a;
      const st = this.stretch[i]!;
      if (st > 0) {
        data[o + 11] = vx * st;
        data[o + 12] = vy * st;
        data[o + 13] = vz * st;
      } else {
        data[o + 11] = this.sx[i]!;
        data[o + 12] = this.sy[i]!;
        data[o + 13] = this.sz[i]!;
      }
      data[o + 14] = this.mode[i]!;
      data[o + 15] = this.floor[i]!;
      data[o + 16] = this.soft[i]!;
      n++;
    }
    // 顶部已经死掉的槽位回收掉：hi 以上的槽位一定不在存活范围里
    while (this.hi > 0 && this.life[this.hi - 1]! <= 0) this.hi--;
    this.freeCount = freeN;
    this.cursor = n;
    this.imm = 0;
    this.alive = n + this.pending;
    this.pending = 0;
  }

  /** 把图集先传到显存：进比赛时调用，第一次出粒子就不用当场上传 */
  warmup(renderer: THREE.WebGLRenderer): void {
    renderer.initTexture(this.atlas);
  }

  private slot(): number {
    if (this.imm >= MAX_IMMEDIATE) return -1;
    return (this.cursor + this.imm++) * STRIDE;
  }

  /** 只画一帧的贴片：朝向相机 */
  sprite(x: number, y: number, z: number, size: number, rot: number, frame: number, add: number, r: number, g: number, b: number, a: number, floor = -1e9): void {
    const o = this.slot();
    if (o < 0) return;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = size;
    d[o + 4] = rot;
    d[o + 5] = frame;
    d[o + 6] = add;
    d[o + 7] = r;
    d[o + 8] = g;
    d[o + 9] = b;
    d[o + 10] = a;
    d[o + 11] = 0;
    d[o + 12] = 0;
    d[o + 13] = 0;
    d[o + 14] = MODE_BILLBOARD;
    d[o + 15] = floor;
    d[o + 16] = floor > -1e8 ? 1 : 0;
  }

  /** 只画一帧的光条：从 (x,y,z) 沿 (dx,dy,dz) 拉伸 */
  streak(x: number, y: number, z: number, dx: number, dy: number, dz: number, width: number, frame: number, add: number, r: number, g: number, b: number, a: number, floor = -1e9): void {
    const o = this.slot();
    if (o < 0) return;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = width;
    d[o + 4] = 0;
    d[o + 5] = frame;
    d[o + 6] = add;
    d[o + 7] = r;
    d[o + 8] = g;
    d[o + 9] = b;
    d[o + 10] = a;
    d[o + 11] = dx;
    d[o + 12] = dy;
    d[o + 13] = dz;
    d[o + 14] = MODE_STREAK;
    d[o + 15] = floor;
    d[o + 16] = floor > -1e8 ? 1 : 0;
  }

  /** 只画一帧的贴地贴片 */
  ground(x: number, y: number, z: number, size: number, rot: number, frame: number, add: number, r: number, g: number, b: number, a: number, nx = 0, ny = 1, nz = 0): void {
    const o = this.slot();
    if (o < 0) return;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = size;
    d[o + 4] = rot;
    d[o + 5] = frame;
    d[o + 6] = add;
    d[o + 7] = r;
    d[o + 8] = g;
    d[o + 9] = b;
    d[o + 10] = a;
    d[o + 11] = nx;
    d[o + 12] = ny;
    d[o + 13] = nz;
    d[o + 14] = MODE_GROUND;
    d[o + 15] = -1e9;
    d[o + 16] = 0;
  }

  /** 把这一帧写好的实例交给 GPU。update 结束和 syncItems 结束时各调一次。 */
  commit(): void {
    const count = this.cursor + this.imm;
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    this.range.count = count * STRIDE;
    this.buffer.clearUpdateRanges();
    this.buffer.updateRanges.push(this.range);
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.atlas.dispose();
    this.mesh.removeFromParent();
  }
}
