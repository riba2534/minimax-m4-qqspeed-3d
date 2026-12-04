import * as THREE from 'three';
import type { Quality } from '../sim/types';
import type { TrackTheme } from '../tracks/types';

/** 主题环境：天空穹顶、雾、太阳与半球光 */
export interface Environment {
  sun: THREE.DirectionalLight;
  /** 每帧调用：天空跟着相机走，阴影相机跟着焦点走 */
  update(camera: THREE.Camera, focus: THREE.Vector3): void;
  dispose(): void;
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uNadir;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCloudColor;
uniform float uSunSize;
uniform float uStars;
uniform float uClouds;
uniform float uTime;
varying vec3 vDir;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(uHorizon, uZenith, pow(h, 0.55)) : mix(uHorizon, uNadir, pow(-h, 0.35));

  float sd = max(dot(d, uSunDir), 0.0);
  float ang = acos(sd);
  float disc = 1.0 - smoothstep(uSunSize * 0.7, uSunSize, ang);
  col += uSunColor * (disc * 2.5 + pow(sd, 220.0) * 0.8 + pow(sd, 14.0) * 0.16);

  if (uStars > 0.01 && h > 0.0) {
    vec3 sp = d * 240.0;
    float r = hash(floor(sp));
    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + r * 120.0);
    float star = step(0.9962, r) * tw * smoothstep(0.4, 0.0, length(fract(sp) - 0.5));
    col += vec3(star) * uStars * 1.6 * smoothstep(0.0, 0.3, h);
  }

  if (uClouds > 0.01 && h > 0.02) {
    vec3 cp = vec3(d.x, 0.0, d.z) / (h + 0.14) * 1.5;
    cp.y = uTime * 0.012;
    float c = fbm(cp) + 0.35;
    float cov = smoothstep(1.0 - uClouds * 0.75, 1.08 - uClouds * 0.35, c);
    float shade = fbm(cp * 2.3 + 3.0);
    vec3 cc = mix(uCloudColor * 0.7, uCloudColor, shade) + uSunColor * pow(sd, 8.0) * 0.3;
    col = mix(col, cc, cov * smoothstep(0.02, 0.24, h) * 0.92);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** 按主题搭好天空、雾和灯光。场景物件（地面、建筑等）由赛道自己加。 */
export function applyTheme(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  theme: TrackTheme,
  quality: Quality,
): Environment {
  renderer.toneMappingExposure = theme.exposure;
  scene.fog = new THREE.Fog(theme.fog.color, theme.fog.near, theme.fog.far);

  const sunDir = new THREE.Vector3(...theme.sky.sunDir).normalize();
  const uniforms = {
    uZenith: { value: new THREE.Color(theme.sky.zenith) },
    uHorizon: { value: new THREE.Color(theme.sky.horizon) },
    uNadir: { value: new THREE.Color(theme.sky.nadir) },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(theme.sky.sunColor) },
    uCloudColor: { value: new THREE.Color(theme.sky.cloudColor) },
    uSunSize: { value: theme.sky.sunSize },
    uStars: { value: theme.sky.stars },
    uClouds: { value: theme.sky.clouds },
    uTime: { value: 0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const skyGeo = new THREE.SphereGeometry(500, 32, 20);
  const dome = new THREE.Mesh(skyGeo, skyMat);
  dome.renderOrder = -1000;
  dome.frustumCulled = false;
  dome.name = 'sky';
  scene.add(dome);

  // 把天空烘成环境贴图：车漆、玻璃、金属表面能反射出天空的颜色。
  // 单独拿一个只装天空的临时场景去烘，烘完就丢。
  let envTarget: THREE.WebGLRenderTarget | null = null;
  if (quality !== 'low') {
    const bakeScene = new THREE.Scene();
    const bakeDome = new THREE.Mesh(skyGeo, skyMat);
    bakeDome.frustumCulled = false;
    bakeScene.add(bakeDome);
    const pmrem = new THREE.PMREMGenerator(renderer);
    envTarget = pmrem.fromScene(bakeScene, 0, 1, 2000);
    pmrem.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.55;
  }

  const hemi = new THREE.HemisphereLight(theme.light.hemiSky, theme.light.hemiGround, theme.light.hemiIntensity);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(theme.light.sun, theme.light.sunIntensity);
  sun.position.copy(sunDir).multiplyScalar(180);
  scene.add(sun, sun.target);
  if (quality !== 'low') {
    sun.castShadow = true;
    const size = quality === 'high' ? 2048 : 1024;
    sun.shadow.mapSize.set(size, size);
    const cam = sun.shadow.camera;
    cam.left = -90;
    cam.right = 90;
    cam.top = 90;
    cam.bottom = -90;
    cam.near = 1;
    cam.far = 420;
    cam.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.06;
  }

  let time = 0;
  return {
    sun,
    update(camera: THREE.Camera, focus: THREE.Vector3): void {
      time += 1 / 60;
      uniforms.uTime.value = time;
      dome.position.copy(camera.position);
      sun.position.copy(focus).addScaledVector(sunDir, 180);
      sun.target.position.copy(focus);
      sun.target.updateMatrixWorld();
    },
    dispose(): void {
      scene.remove(dome, hemi, sun, sun.target);
      skyGeo.dispose();
      skyMat.dispose();
      sun.shadow.map?.dispose();
      if (scene.environment === envTarget?.texture) scene.environment = null;
      envTarget?.dispose();
      scene.fog = null;
    },
  };
}
