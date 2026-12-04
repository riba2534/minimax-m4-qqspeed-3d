import * as THREE from 'three';
import { THEME } from '../theme';
import type { Terrain } from './terrain';
import { axis2, type Kit } from './util';

const VERT = /* glsl */ `
uniform float uTime;
uniform vec2 uCenter;
varying vec3 vWorld;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // 涌浪：波长 60–120 m，靠近小岛才有（远处起伏看不出来，省得闪）
  float fade = 1.0 - smoothstep(500.0, 1600.0, length(wp.xz - uCenter));
  float w = sin(dot(wp.xz, vec2(0.071, 0.045)) + uTime * 0.75) * 0.16
          + sin(dot(wp.xz, vec2(-0.052, 0.098)) + uTime * 1.05) * 0.12;
  wp.y += w * fade;
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSand;
uniform vec3 uFoam;
uniform sampler2D uLand;
uniform vec4 uLandRect;
varying vec3 vWorld;

// 一组方向各异的正弦波，返回坡度（解析导数）
vec2 waveGrad(vec2 p, float t, float detail) {
  vec2 g = vec2(0.071, 0.045) * cos(dot(p, vec2(0.071, 0.045)) + t * 0.75) * 0.9;
  g += vec2(-0.052, 0.098) * cos(dot(p, vec2(-0.052, 0.098)) + t * 1.05) * 0.7;
  g += vec2(0.83, 0.37) * cos(dot(p, vec2(0.83, 0.37)) + t * 2.6) * 0.10 * detail;
  g += vec2(-0.46, 0.91) * cos(dot(p, vec2(-0.46, 0.91)) + t * 2.9) * 0.09 * detail;
  g += vec2(1.37, -0.62) * cos(dot(p, vec2(1.37, -0.62)) + t * 3.4) * 0.07 * detail;
  g += vec2(0.21, 1.93) * cos(dot(p, vec2(0.21, 1.93)) + t * 3.9) * 0.05 * detail;
  g += vec2(-2.31, -1.07) * cos(dot(p, vec2(-2.31, -1.07)) + t * 4.4) * 0.035 * detail;
  return g;
}

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // 陆地高度图 → 水深
  vec2 luv = (vWorld.xz - uLandRect.xy) * uLandRect.zw;
  float inside = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
  float ground = mix(-8.0, texture2D(uLand, luv).r * 16.0 - 8.0, inside);
  float depth = vWorld.y - ground;

  float detail = 1.0 - smoothstep(40.0, 650.0, dist);
  vec2 g = waveGrad(vWorld.xz, uTime, detail);
  // 从高处往下看时，涌浪会把天空反射切成一道道条纹：俯角越大，反射用的法线越接近平面
  float steep = 1.0 - smoothstep(0.25, 0.75, V.y);
  vec3 N = normalize(vec3(-g.x * steep, 1.0, -g.y * steep));

  // 水体：浅滩透出沙色，往深处变成墨蓝
  vec3 body = mix(uSand, uShallow, smoothstep(0.0, 1.6, depth));
  body = mix(body, uDeep, smoothstep(1.2, 7.5, depth));

  // 天空反射 + 菲涅尔
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(R.y, 0.0, 1.0), 0.55));
  float rs = max(dot(R, uSunDir), 0.0);
  sky += uSunColor * (pow(rs, 10.0) * 0.5 + pow(rs, 60.0) * 0.6);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 col = mix(body, sky, fres);

  // 落日在海面上的碎金：近处是细碎的闪点，远处连成一条光带
  vec3 Hh = normalize(uSunDir + V);
  float nh = max(dot(N, Hh), 0.0);
  float spec = pow(nh, 260.0) * 5.0 * detail + pow(nh, 48.0) * 0.55;
  col += uSunColor * spec;

  // 岸边浪花：贴岸一圈白沫，再加几道往岸上推的浪线
  float wob = sin(dot(vWorld.xz, vec2(0.31, 0.17)) + uTime * 0.9) * sin(dot(vWorld.xz, vec2(-0.13, 0.29)) - uTime * 0.6);
  float foam = smoothstep(0.55, 0.08, depth + wob * 0.12);
  float band = sin(depth * 4.2 - uTime * 1.25 + wob * 1.6);
  foam = max(foam, smoothstep(0.8, 1.0, band) * smoothstep(1.6, 0.3, depth) * 0.5);
  col = mix(col, uFoam, foam * 0.85);

  // 远处融进天际线（海平线和天空地平线同色）
  col = mix(col, uHorizon, smoothstep(1400.0, 5200.0, dist) * 0.88);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Sea {
  update(dt: number): void;
}

/**
 * 海面。不透明（否则会和漂移烟雾等半透明特效抢绘制顺序），
 * 浅滩的沙色和岸边浪花靠陆地高度图在着色器里算出来。
 */
export function buildSea(terrain: Terrain, kit: Kit): Sea {
  const xs = axis2(-900, 700, 12, -1100, 900, 24, 6200, 1.3);
  const zs = axis2(-700, 560, 12, -1100, 700, 24, 6200, 1.3);
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      pos[k] = xs[i]!;
      pos[k + 1] = 0;
      pos[k + 2] = zs[j]!;
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let q = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const d = a + nx;
      const e = d + 1;
      idx[q++] = a;
      idx[q++] = d;
      idx[q++] = b;
      idx[q++] = b;
      idx[q++] = d;
      idx[q++] = e;
    }
  }
  const geo = kit.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();

  const uniforms = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector2(-150, 0) },
    uSunDir: { value: new THREE.Vector3(...THEME.sky.sunDir).normalize() },
    uSunColor: { value: new THREE.Color(THEME.sky.sunColor) },
    uHorizon: { value: new THREE.Color(THEME.sky.horizon) },
    uZenith: { value: new THREE.Color(THEME.sky.zenith) },
    uDeep: { value: new THREE.Color(0x0b2f52) },
    uShallow: { value: new THREE.Color(0x1e7c84) },
    uSand: { value: new THREE.Color(0x86a596) },
    uFoam: { value: new THREE.Color(0xfff0e0) },
    uLand: { value: terrain.landTex },
    uLandRect: {
      value: new THREE.Vector4(terrain.landRect.x0, terrain.landRect.z0, 1 / terrain.landRect.w, 1 / terrain.landRect.d),
    },
  };
  const mat = kit.own(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms }));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sea';
  mesh.frustumCulled = false;
  kit.add(mesh);

  return {
    update(dt: number): void {
      // 着色器里时间是 float，绕回避免长时间游玩后精度变差（每小时跳一次，看不出来）
      uniforms.uTime.value = (uniforms.uTime.value + dt) % 3600;
    },
  };
}
