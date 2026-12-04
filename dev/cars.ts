/**
 * 车辆预览页（只在开发时用，不进生产构建）。
 *
 *   /dev/cars.html                    六辆车排成两行，左上角打印每辆车的 draw call 和三角形数
 *       &paint=<0-5>                    所有车统一换成各自涂装表里的第 N 个颜色
 *   /dev/cars.html?car=<id>&view=34   单辆细看。view = front | side | rear | top | 34（前 3/4）| r34（后 3/4）
 *       34r / r34r 是从车的右侧（-x）看过去的同一机位
 *       &paint=<0-5 或 #rrggbb>  &steer=-1..1
 *   /dev/cars.html?viewer=1&car=<id>&yaw=<度>&auto=0   车库展台（createCarViewer）；加 &lose=1 模拟 WebGL 上下文丢失并恢复
 *   /dev/cars.html?viewer=1&stress=30                   先反复创建 / 销毁展台 30 次，再正常展示
 *
 * 页面渲染出第一帧后把 window.__ready 设为 true，配合 scripts/shot.mjs 截图。
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildCarModel, CAR_SPECS, createCarViewer, getCarSpec } from '../src/cars';
import type { CarModel } from '../src/cars';
import type { CarSpec } from '../src/sim/types';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info') as HTMLDivElement;
const labels = document.getElementById('labels') as HTMLDivElement;

function paintOf(spec: CarSpec, raw: string | null): string {
  if (!raw) return spec.defaultPaint;
  if (raw.startsWith('#')) return raw;
  const i = Number(raw);
  return spec.paints[Number.isInteger(i) ? ((i % spec.paints.length) + spec.paints.length) % spec.paints.length : 0] ?? spec.defaultPaint;
}

function triangles(model: CarModel): number {
  let n = 0;
  model.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    n += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
  });
  return n;
}

function makeStage(): { renderer: THREE.WebGLRenderer; scene: THREE.Scene; ground: THREE.Mesh } {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a2030);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.03).texture;
  room.dispose();
  pmrem.dispose();
  scene.environmentIntensity = 0.6; // 和比赛场景（sky.ts）的环境光强度一致
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 14, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const cam = sun.shadow.camera;
  cam.left = -14;
  cam.right = 14;
  cam.top = 14;
  cam.bottom = -14;
  cam.near = 1;
  cam.far = 60;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, new THREE.HemisphereLight(0xdfe8ff, 0x20242c, 0.5));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ color: 0x2a3142, roughness: 0.85 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  return { renderer, scene, ground };
}

function fit(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function tag(text: string, sub: string, camera: THREE.Camera, pos: THREE.Vector3): void {
  const p = pos.clone().project(camera);
  const el = document.createElement('div');
  el.className = 'tag';
  el.innerHTML = `${text}<small>${sub}</small>`;
  el.style.left = `${((p.x + 1) / 2) * canvas.clientWidth}px`;
  el.style.top = `${((1 - p.y) / 2) * canvas.clientHeight}px`;
  labels.appendChild(el);
}

/** 六辆车一起看，并逐辆统计 draw call 和三角形数 */
function gallery(): void {
  const { renderer, scene } = makeStage();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
  camera.position.set(10.5, 9, 17);
  camera.lookAt(0, 0.2, 0.2);
  fit(renderer, camera);

  const models = CAR_SPECS.map((spec, i) => {
    const model = buildCarModel(spec, paintOf(spec, q.get('paint')));
    model.root.position.set(((i % 3) - 1) * 4.3, 0, i < 3 ? 3.3 : -3.3);
    model.root.rotation.y = -0.15;
    scene.add(model.root);
    return model;
  });

  // 逐辆单独渲染：总 draw call 减去地面那 1 次；关掉阴影更新再渲染一次得到主通道的 draw call
  const lines: string[] = [];
  renderer.info.autoReset = false;
  models.forEach((model, i) => {
    models.forEach((o, j) => (o.root.visible = i === j));
    renderer.info.reset();
    renderer.render(scene, camera);
    const total = renderer.info.render.calls - 1;
    renderer.shadowMap.autoUpdate = false;
    renderer.info.reset();
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = true;
    const main = renderer.info.render.calls - 1;
    const spec = CAR_SPECS[i]!;
    lines.push(`${spec.name} ${spec.id}: draw ${total}（主 ${main} + 阴影 ${total - main}），三角形 ${triangles(model)}`);
  });
  models.forEach((o) => (o.root.visible = true));
  renderer.info.autoReset = true;
  info.textContent = lines.join('\n');
  models.forEach((model, i) => {
    const spec = CAR_SPECS[i]!;
    tag(spec.name, spec.nameEn, camera, model.root.position.clone().setY(1.55));
  });
  renderer.render(scene, camera);
}

/** 单辆细看 */
function single(spec: CarSpec, paint: string): void {
  const { renderer, scene } = makeStage();
  const view = q.get('view') ?? '34';
  const at: Record<string, [number, number, number]> = {
    front: [0, 0.85, 9],
    side: [9, 0.85, 0],
    rear: [0, 0.85, -9],
    top: [0, 10.5, 0.01],
    '34': [5.4, 2.5, 6.6],
    r34: [5.4, 2.5, -6.6],
    '34r': [-5.4, 2.5, 6.6],
    r34r: [-5.4, 2.5, -6.6],
    low: [4.6, 0.45, 6.6],
  };
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 300);
  camera.position.set(...(at[view] ?? at['34']!));
  camera.lookAt(0, 0.5, 0);
  fit(renderer, camera);

  const model = buildCarModel(spec, paint);
  model.animate?.(0, Number(q.get('steer') ?? '0'), 1);
  scene.add(model.root);
  const t0 = performance.now();
  renderer.render(scene, camera);
  const ms = performance.now() - t0;
  info.textContent = `${spec.name} ${spec.id} · ${view} · ${paint}\n三角形 ${triangles(model)} · 首次渲染 ${ms.toFixed(1)} ms`;
}

/** 车库展台 */
async function viewer(): Promise<void> {
  const spec = getCarSpec(q.get('car') ?? 'tianshu');
  const stress = Number(q.get('stress') ?? '0');
  let lost = 0;
  let created = 0;
  for (let i = 0; i < stress; i++) {
    const c = document.createElement('canvas');
    c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:180px';
    document.body.appendChild(c);
    c.addEventListener('webglcontextlost', () => lost++);
    const v = createCarViewer(c);
    v.setCar(CAR_SPECS[i % CAR_SPECS.length]!, CAR_SPECS[i % CAR_SPECS.length]!.defaultPaint);
    created++;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    v.dispose();
    c.remove();
  }
  const v = createCarViewer(canvas);
  v.setCar(spec, paintOf(spec, q.get('paint')));
  v.setAutoRotate(q.get('auto') !== '0');
  const yaw = q.get('yaw');
  if (yaw !== null) {
    // 展台没有「设置角度」的接口，模拟一次拖动把转台拖到指定角度
    const r = canvas.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dx = (Number(yaw) * (Math.PI / 180) - 0.62) / 0.008;
    const fire = (type: string, x: number): void => {
      canvas.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: cy, bubbles: true, pointerType: 'mouse' }));
    };
    fire('pointerdown', cx);
    fire('pointermove', cx + dx);
    fire('pointerup', cx + dx);
  }
  // ?lose=1：用 WEBGL_lose_context 模拟移动端切后台——先丢失上下文，半秒后恢复
  let restored = 0;
  if (q.get('lose') === '1') {
    const ext = (canvas.getContext('webgl2') as WebGL2RenderingContext | null)?.getExtension('WEBGL_lose_context');
    if (ext) {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 500));
      ext.restoreContext();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      restored = 1;
    }
  }
  info.textContent = `展台 · ${spec.name} ${spec.id}${stress ? `\n反复创建 / 销毁 ${created} 次，收到上下文丢失事件 ${lost} 次` : ''}${restored ? '\n已模拟上下文丢失并恢复 1 次' : ''}`;
  window.addEventListener('resize', () => v.resize());
}

const ready = (): void => {
  requestAnimationFrame(() => {
    window.__ready = true;
  });
};

if (q.get('viewer') === '1') {
  void viewer().then(ready);
} else if (q.get('car')) {
  const spec = getCarSpec(q.get('car')!);
  single(spec, paintOf(spec, q.get('paint')));
  ready();
} else {
  gallery();
  ready();
}
