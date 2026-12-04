import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { CarSpec } from '../sim/types';
import { assembleCar } from './models';
import type { CarModel, CarViewer } from './types';

const BG_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// 影棚背景：地平线以下和地面远端同色，地面才能无缝融进背景
const BG_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
varying vec3 vDir;
void main() {
  float h = normalize(vDir).y;
  vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(h, 0.7)) : uHorizon;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FLOOR_VERT = /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vUv;
varying vec3 vWorld;
void main() {
  vUv = textureMatrix * vec4(position, 1.0);
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// 反光地面：镜面反射（9 次采样做柔化）+ 展台光圈 + 远端渐隐到背景色
const FLOOR_FRAG = /* glsl */ `
uniform vec3 color;
uniform vec3 uRing;
uniform vec3 uHorizon;
uniform sampler2D tDiffuse;
varying vec4 vUv;
varying vec3 vWorld;
void main() {
  vec2 uv = vUv.xy / vUv.w;
  vec3 refl = vec3(0.0);
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      refl += texture2D(tDiffuse, uv + vec2(float(x), float(y)) * 0.0035).rgb;
    }
  }
  refl /= 9.0;
  float d = length(vWorld.xz);
  float spot = exp(-d * d / 26.0);
  float fade = 1.0 - smoothstep(3.0, 12.0, d);
  float ring = smoothstep(0.03, 0.0, abs(d - 3.45)) + 0.12 * smoothstep(0.45, 0.0, abs(d - 3.45));
  vec3 col = mix(uHorizon, color * (0.35 + 0.65 * spot), fade) + refl * 0.45 * fade + uRing * ring;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** dispose 时强制释放过上下文的画布。再用同一块画布建展台时，上下文已经丢了，要换一块新的 */
const released = new WeakSet<HTMLCanvasElement>();

/**
 * 车库 / 菜单里的 3D 展台：一辆车停在反光地面上，鼠标 / 触摸拖动转台，滚轮 / 双指缩放。
 * 画布尺寸由 CSS 决定。dispose() 会停掉渲染循环并强制释放 WebGL 上下文。
 */
export function createCarViewer(canvas: HTMLCanvasElement): CarViewer {
  if (released.has(canvas)) {
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    canvas = fresh;
  }
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const horizon = new THREE.Color(0x080b14);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);

  // 程序化影棚环境：车漆和玻璃反射用的就是它。
  // 环境贴图是一次性烘焙进渲染目标的，WebGL 上下文丢失再恢复后渲染目标内容会丢（变全黑），所以恢复时要重新烘焙。
  let envTarget: THREE.WebGLRenderTarget | null = null;
  const bakeEnv = (): void => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.03);
    room.dispose();
    pmrem.dispose();
    envTarget?.dispose();
    envTarget = target;
    scene.environment = target.texture;
  };
  bakeEnv();
  scene.environmentIntensity = 0.6;

  const bgGeo = new THREE.SphereGeometry(80, 24, 12);
  const bgMat = new THREE.ShaderMaterial({
    vertexShader: BG_VERT,
    fragmentShader: BG_FRAG,
    uniforms: { uTop: { value: new THREE.Color(0x1a2440) }, uHorizon: { value: horizon } },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const bg = new THREE.Mesh(bgGeo, bgMat);
  bg.renderOrder = -10;
  scene.add(bg);

  const key = new THREE.DirectionalLight(0xfff4e6, 2.2);
  key.position.set(4, 7.5, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -3.8;
  key.shadow.camera.right = 3.8;
  key.shadow.camera.top = 3.8;
  key.shadow.camera.bottom = -3.8;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 24;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0x8fb4ff, 1.3);
  rim.position.set(-5, 4, -6);
  const hemi = new THREE.HemisphereLight(0xcdd8ff, 0x0c0e16, 0.45);
  scene.add(key, key.target, rim, hemi);

  // 地面：Reflector 自己不带阴影接收，再叠一层只显示阴影的透明面
  const floorGeo = new THREE.CircleGeometry(40, 64);
  const floor = new Reflector(floorGeo, {
    textureWidth: 1024,
    textureHeight: 1024,
    clipBias: 0.003,
    // Reflector 会把 color 统一覆盖成 options.color（或默认的中灰），所以底色要从这里传
    color: 0x1b2236,
    shader: {
      name: 'GarageFloor',
      uniforms: {
        color: { value: new THREE.Color(0x1b2236) },
        uRing: { value: new THREE.Color(0x58c8ff) },
        uHorizon: { value: horizon },
        tDiffuse: { value: null },
        textureMatrix: { value: new THREE.Matrix4() },
      },
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
    },
  });
  floor.rotation.x = -Math.PI / 2;
  const shadowGeo = new THREE.CircleGeometry(9, 32);
  const shadowMat = new THREE.ShadowMaterial({ opacity: 0.55, depthWrite: false });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.004;
  shadowPlane.receiveShadow = true;
  scene.add(floor, shadowPlane);

  const turntable = new THREE.Group();
  scene.add(turntable);

  let model: CarModel | null = null;
  let auto = true;
  let yaw = 0.62;
  let pitch = 0.2;
  let dist = 7.4;
  let idle = 10;
  let pop = 1;
  let visible = true;
  let disposed = false;
  let raf = 0;
  let last = performance.now();
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;

  const ringUniform = (floor.material as THREE.ShaderMaterial).uniforms.uRing!;

  const place = (): void => {
    const fit = Math.max(1, 1.45 / camera.aspect);
    const d = dist * fit;
    camera.position.set(0, 0.55 + d * Math.sin(pitch), d * Math.cos(pitch));
    camera.lookAt(0, 0.55, 0);
  };

  const resize = (): void => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    floor.getRenderTarget().setSize(Math.round(w * pr), Math.round(h * pr));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    place();
  };

  const frame = (now: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // 画布不可见（界面切走、标签页在后台）时不渲染
    if (!visible || document.hidden) return;
    idle += dt;
    if (auto && pointers.size === 0 && idle > 1.2) yaw += dt * 0.45;
    if (pop < 1) pop = Math.min(1, pop + dt * 3.2);
    turntable.rotation.y = yaw;
    turntable.scale.setScalar(0.9 + 0.1 * (1 - Math.pow(1 - pop, 3)));
    renderer.render(scene, camera);
  };

  const onDown = (e: PointerEvent): void => {
    // 合成事件（测试脚本模拟拖动）没有真实的指针可捕获，失败不影响拖动
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* 忽略 */
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = 0;
    idle = 0;
  };
  const onMove = (e: PointerEvent): void => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    idle = 0;
    if (pointers.size === 1) {
      yaw += dx * 0.008;
      pitch = clamp(pitch + dy * 0.005, 0.03, 0.8);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      if (pinch > 0) dist = clamp((dist * pinch) / Math.max(1, d), 4.6, 12);
      pinch = d;
    }
    place();
  };
  const onUp = (e: PointerEvent): void => {
    pointers.delete(e.pointerId);
    pinch = 0;
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    dist = clamp(dist * Math.exp(e.deltaY * 0.001), 4.6, 12);
    idle = 0;
    place();
  };
  // 移动端切后台过久、GPU 进程崩溃都会丢上下文：拦下默认行为让浏览器有机会恢复，恢复后重烘环境贴图。
  // three 自己的恢复监听先注册（会重建内部缓存），这里排在它后面执行。
  const onContextLost = (e: Event): void => {
    e.preventDefault();
  };
  const onContextRestored = (): void => {
    if (!disposed) bakeEnv();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  const io = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1]?.isIntersecting ?? true;
  });
  io.observe(canvas);
  const ro = new ResizeObserver(() => resize());
  ro.observe(canvas);

  resize();
  raf = requestAnimationFrame(frame);

  return {
    get canvas(): HTMLCanvasElement {
      return canvas;
    },
    setCar(spec: CarSpec, paint: string): void {
      model?.dispose();
      model = assembleCar(spec, paint);
      // 展台自阴影：阴影贴图只罩住这一辆车，开自阴影不会有锯齿
      model.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.receiveShadow = true;
      });
      turntable.add(model.root);
      const glow = model.root.getObjectByName('underglow') as THREE.Mesh | undefined;
      if (glow) (ringUniform.value as THREE.Color).copy((glow.material as THREE.MeshBasicMaterial).color);
      pop = 0;
    },
    setAutoRotate(on: boolean): void {
      auto = on;
    },
    resize,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      model?.dispose();
      model = null;
      floor.dispose();
      floorGeo.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      bgGeo.dispose();
      bgMat.dispose();
      key.shadow.map?.dispose();
      envTarget?.dispose();
      renderer.dispose();
      released.add(canvas);
      // 只释放上下文还不够：同一块画布再被 createCarViewer 用到时，旧上下文的丢失状态会带过去，
      // 所以强制丢失 + 记到 released 里，由 createCarViewer 换新画布
      renderer.forceContextLoss();
    },
  };
}
