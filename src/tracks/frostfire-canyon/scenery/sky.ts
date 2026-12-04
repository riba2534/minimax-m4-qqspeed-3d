import * as THREE from 'three';
import type { Track, TrackFrame } from '../../../sim/track';
import type { Quality } from '../../../sim/types';
import type { Bag } from './terrain';
import { ARCH_EXTRA, ARCH_H } from './tunnel';

/**
 * 天空里的东西：极光帘、飘雪、熔岩一侧的火星。
 * 极光和粒子都跟着相机走（极光固定在「无穷远」，粒子在相机周围循环），
 * 所以不管车开到哪，画面里都有它们。
 */

const AURORA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const AURORA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform float uGain;
uniform vec3 uLow;
uniform vec3 uHigh;
varying vec2 vUv;

float hash(float n) { return fract(sin(n) * 43758.5453); }
float noise1(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(i), hash(i + 1.0), f);
}

void main() {
  float t = vUv.x;
  float v = vUv.y;
  // 竖向光柱：沿帘子方向叠三层不同频率的噪声，随时间缓慢漂移
  float rays = 0.55 * noise1(t * 15.0 + uSeed + uTime * 0.05)
             + 0.3 * noise1(t * 41.0 + uSeed * 2.3 + uTime * 0.11)
             + 0.15 * noise1(t * 97.0 + uSeed * 5.1 - uTime * 0.27);
  rays = smoothstep(0.4, 0.84, rays);
  // 帘子下缘最亮，向上拖出长长的渐隐
  float prof = smoothstep(0.0, 0.16, v) * pow(1.0 - v, 1.4);
  // 整条帘子的明暗起伏，像飘带一样缓慢摆动
  float band = 0.5 + 0.5 * sin(t * 9.0 + uSeed + uTime * 0.08);
  float edge = smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t);
  vec3 col = mix(uLow, uHigh, smoothstep(0.08, 0.85, v));
  float a = rays * prof * (0.3 + 0.7 * band) * edge;
  gl_FragColor = vec4(col * uGain, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Curtain {
  /** 方位角范围（度，0 = +x，90 = +z） */
  a0: number;
  a1: number;
  radius: number;
  y0: number;
  y1: number;
  low: number;
  high: number;
  gain: number;
  seed: number;
}

const CURTAINS: Curtain[] = [
  // 主帘：横在冰原上空，起点直道抬头就能看到
  { a0: 188, a1: 322, radius: 1150, y0: 250, y1: 760, low: 0x1fff8a, high: 0x7a3dff, gain: 1.0, seed: 1.7 },
  // 第二道：东北到正东，颜色偏青，末尾泛粉
  { a0: 286, a1: 412, radius: 1450, y0: 300, y1: 860, low: 0x1fe0d8, high: 0xe04ac8, gain: 0.8, seed: 6.3 },
  // 第三道：南边高空，淡蓝紫
  { a0: 25, a1: 168, radius: 1750, y0: 430, y1: 980, low: 0x3d7cff, high: 0x9a4cff, gain: 0.6, seed: 11.9 },
];

/** 冰洞中心线的采样点数：粒子着色器按这条折线判断雪花是不是落在洞里 */
const TUNNEL_PTS = 8;

const PARTICLE_VERT = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uRise;
uniform float uSize;
uniform float uScale;
uniform float uSplit;
uniform vec3 uBox;
uniform vec3 uCam;
uniform vec3 uTunnel[${TUNNEL_PTS}];
uniform vec2 uTunnelSize;
varying float vAlpha;
varying float vLife;

// 洞里不下雪：粒子自己落在冰洞里（中心线折线附近、拱顶以下）就隐藏。
// 按粒子自己的位置判断，而不是按相机位置整体淡出——
// 这样从洞外看进洞口时洞里也没有雪，进出洞时也不会整体闪一下。
float outsideCave(vec3 world) {
  float hide = 0.0;
  for (int i = 0; i < ${TUNNEL_PTS - 1}; i++) {
    vec3 a = uTunnel[i];
    vec3 b = uTunnel[i + 1];
    vec2 ab = b.xz - a.xz;
    vec2 ap = world.xz - a.xz;
    float t = dot(ap, ab) / max(dot(ab, ab), 1e-4);
    // 只管落在两段之间的粒子：洞口外侧（t 出了 0..1）照常下雪
    if (t > 0.0 && t < 1.0 && world.y < mix(a.y, b.y, t) + uTunnelSize.y + 1.0) {
      hide = max(hide, 1.0 - smoothstep(uTunnelSize.x + 0.5, uTunnelSize.x + 3.0, length(ap - ab * t)));
    }
  }
  return 1.0 - hide;
}

void main() {
  vec3 p = position;
  float sp = 0.6 + 0.8 * aSeed;
  p.y += uRise * uTime * sp;
  p.x += sin(uTime * 0.7 + aSeed * 40.0) * 1.6 + uTime * 1.2;
  p.z += cos(uTime * 0.5 + aSeed * 31.0) * 1.6;
  // 以相机为中心循环：粒子永远填满相机周围的盒子
  vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 world = uCam + rel;
  // 雪只落在冰原一侧（x 小），火星只在熔岩一侧
  float side = smoothstep(-40.0, 40.0, world.x - uSplit);
  float mask = uRise < 0.0 ? 1.0 - side : side;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (0.6 + 0.8 * aSeed) * uScale / max(1.0, -mv.z);
  float near = smoothstep(1.5, 6.0, -mv.z);
  float far = 1.0 - smoothstep(uBox.x * 0.32, uBox.x * 0.5, length(rel.xz));
  float flick = uRise > 0.0 ? 0.55 + 0.45 * sin(uTime * (5.0 + 6.0 * aSeed) + aSeed * 90.0) : 1.0;
  vAlpha = mask * near * far * flick * outsideCave(world);
  vLife = aSeed;
}`;

const PARTICLE_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying float vLife;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.15, d) * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const STEAM_VERT = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uScale;
varying float vAlpha;
varying float vLife;
void main() {
  float life = fract(uTime * (0.045 + 0.04 * aSeed) + aSeed * 7.3);
  vec3 p = position + vec3(
    sin(uTime * 0.3 + aSeed * 20.0) * 3.0 * life,
    life * (12.0 + 12.0 * aSeed),
    cos(uTime * 0.23 + aSeed * 13.0) * 3.0 * life);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (5.0 + 15.0 * life) * uScale / max(1.0, -mv.z);
  vAlpha = sin(life * 3.14159) * 0.2;
  vLife = life;
}`;

const STEAM_FRAG = /* glsl */ `
varying float vAlpha;
varying float vLife;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a = a * a * vAlpha;
  if (a < 0.004) discard;
  // 刚冒出来时被熔岩映成橙色，飘高以后变成白汽
  vec3 col = mix(vec3(1.0, 0.5, 0.2), vec3(0.62, 0.7, 0.85), smoothstep(0.0, 0.6, vLife));
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** 点精灵的像素大小换算系数：世界尺寸 → 屏幕像素 */
export function particleScale(camera: THREE.Camera): number {
  const persp = camera as THREE.PerspectiveCamera;
  const fov = typeof persp.fov === 'number' ? persp.fov : 64;
  return (window.innerHeight * Math.min(window.devicePixelRatio || 1, 2) * 0.5) / Math.tan((fov * Math.PI) / 360);
}

export interface Sky {
  group: THREE.Group;
  update(dt: number, camera: THREE.Camera): void;
}

/** 一条极光帘：沿一段圆弧拉出的竖直带子，u 沿弧长，v 从下缘到上缘 */
function buildCurtain(c: Curtain, bag: Bag): THREE.Mesh {
  const n = 96;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = ((c.a0 + (c.a1 - c.a0) * t) * Math.PI) / 180;
    const r = c.radius * (1 + 0.16 * Math.sin(t * 7.3 + c.seed) + 0.07 * Math.sin(t * 17.1 + c.seed * 3));
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const yb = c.y0 + 34 * Math.sin(t * 5.1 + c.seed * 2);
    const yt = c.y1 + 70 * Math.sin(t * 3.3 + c.seed);
    pos.push(x, yb, z, x, yt, z);
    uv.push(t, 0, t, 1);
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geo = bag.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const uniforms = {
    uTime: { value: 0 },
    uSeed: { value: c.seed },
    uGain: { value: c.gain },
    uLow: { value: new THREE.Color(c.low) },
    uHigh: { value: new THREE.Color(c.high) },
  };
  const mat = bag.own(
    new THREE.ShaderMaterial({
      vertexShader: AURORA_VERT,
      fragmentShader: AURORA_FRAG,
      uniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    }),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -900;
  mesh.name = 'aurora';
  return mesh;
}

function buildParticles(count: number, box: THREE.Vector3, rise: number, size: number, color: THREE.Color, additive: boolean, split: number, tunnel: THREE.Vector3[], tunnelSize: THREE.Vector2, bag: Bag): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 1234567;
  const rnd = (): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    pos[i * 3] = rnd() * box.x;
    pos[i * 3 + 1] = rnd() * box.y;
    pos[i * 3 + 2] = rnd() * box.z;
    seed[i] = rnd();
  }
  const geo = bag.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    uTime: { value: 0 },
    uRise: { value: rise },
    uSize: { value: size },
    uScale: { value: 600 },
    uSplit: { value: split },
    uBox: { value: box },
    uCam: { value: new THREE.Vector3() },
    uTunnel: { value: tunnel },
    uTunnelSize: { value: tunnelSize },
    uColor: { value: color },
  };
  const mat = bag.own(
    new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
    }),
  );
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 20;
  return pts;
}

/** 蒸汽：每个粒子从自己的位置升起、变大、淡出，循环往复 */
export function buildSteam(spots: THREE.Vector3[], bag: Bag): THREE.Points {
  const per = 3;
  const pos = new Float32Array(spots.length * per * 3);
  const seed = new Float32Array(spots.length * per);
  let s = 777;
  const rnd = (): number => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 4294967296;
  };
  spots.forEach((p, i) => {
    for (let k = 0; k < per; k++) {
      const j = i * per + k;
      pos[j * 3] = p.x + (rnd() - 0.5) * 6;
      pos[j * 3 + 1] = p.y;
      pos[j * 3 + 2] = p.z + (rnd() - 0.5) * 6;
      seed[j] = rnd();
    }
  });
  const geo = bag.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = { uTime: { value: 0 }, uScale: { value: 600 } };
  const mat = bag.own(
    new THREE.ShaderMaterial({
      vertexShader: STEAM_VERT,
      fragmentShader: STEAM_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
  );
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 15;
  pts.name = 'steam';
  return pts;
}

/** 冰洞中心线上等距取点（路面高度），没有隧道时全部放到远处，着色器里自然不会命中 */
function tunnelLine(track: Track): { pts: THREE.Vector3[]; size: THREE.Vector2 } {
  const pts = Array.from({ length: TUNNEL_PTS }, () => new THREE.Vector3(0, -1e4, 0));
  const size = new THREE.Vector2(0, 0);
  const feat = track.features.find((f) => f.type === 'tunnel');
  if (feat && feat.type === 'tunnel') {
    const f: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
    for (let i = 0; i < TUNNEL_PTS; i++) {
      track.frameAt(feat.s0 + ((feat.s1 - feat.s0) * i) / (TUNNEL_PTS - 1), f);
      pts[i]!.set(f.x, f.y, f.z);
    }
    size.set(track.halfWidthAt((feat.s0 + feat.s1) / 2) + ARCH_EXTRA, ARCH_H);
  }
  return { pts, size };
}

export function buildSky(quality: Quality, bag: Bag, split: number, track: Track): Sky {
  const group = new THREE.Group();
  group.name = 'frostfire-sky';
  const aurora = new THREE.Group();
  for (const c of CURTAINS) aurora.add(buildCurtain(c, bag));
  group.add(aurora);

  const tunnel = tunnelLine(track);
  const dense = quality !== 'low';
  const snow = buildParticles(dense ? 1100 : 500, new THREE.Vector3(130, 56, 130), -5.5, 0.22, new THREE.Color(0.85, 0.93, 1), false, split, tunnel.pts, tunnel.size, bag);
  snow.name = 'snow';
  const embers = buildParticles(dense ? 520 : 240, new THREE.Vector3(110, 40, 110), 3.2, 0.16, new THREE.Color(2.6, 1.15, 0.3), true, split, tunnel.pts, tunnel.size, bag);
  embers.name = 'embers';
  group.add(snow, embers);

  let time = 0;
  const mats = [...aurora.children, snow, embers].map((o) => (o as THREE.Mesh).material as THREE.ShaderMaterial);
  return {
    group,
    update(dt: number, camera: THREE.Camera): void {
      time += dt;
      // 远处的帘子跟着相机平移，看起来永远在天的另一边
      aurora.position.set(camera.position.x, 0, camera.position.z);
      const scale = particleScale(camera);
      for (const m of mats) {
        m.uniforms.uTime!.value = time;
        if (m.uniforms.uScale) m.uniforms.uScale.value = scale;
        if (m.uniforms.uCam) (m.uniforms.uCam.value as THREE.Vector3).copy(camera.position);
      }
    },
  };
}
