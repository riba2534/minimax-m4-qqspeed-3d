import * as THREE from 'three';
import type { CarSpec } from '../sim/types';
import type { CarModel, CarViewer } from './types';

export { CAR_SPECS, getCarSpec } from './specs';
export type { CarModel, CarViewer } from './types';

/** 占位车模：一个盒子车身加四个圆柱轮。正式车型在 src/cars/models 里。 */
export function buildCarModel(spec: CarSpec, paint: string): CarModel {
  const root = new THREE.Group();
  root.name = `car:${spec.id}`;
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const geo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const mat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const bodyMat = mat(new THREE.MeshStandardMaterial({ color: paint, roughness: 0.35, metalness: 0.5 }));
  const darkMat = mat(new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.6, metalness: 0.3 }));
  const glassMat = mat(new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.1, metalness: 0.8 }));

  const body = new THREE.Mesh(geo(new THREE.BoxGeometry(1.9, 0.5, 4)), bodyMat);
  body.position.y = 0.55;
  const cabin = new THREE.Mesh(geo(new THREE.BoxGeometry(1.5, 0.42, 1.9)), glassMat);
  cabin.position.set(0, 0.98, -0.25);
  const wing = new THREE.Mesh(geo(new THREE.BoxGeometry(1.9, 0.08, 0.4)), darkMat);
  wing.position.set(0, 1.12, -1.85);
  body.castShadow = true;
  cabin.castShadow = true;
  root.add(body, cabin, wing);

  const wheelGeo = geo(new THREE.CylinderGeometry(0.36, 0.36, 0.3, 20));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels: THREE.Object3D[] = [];
  for (const [x, z] of [
    [0.95, 1.3],
    [-0.95, 1.3],
    [0.95, -1.3],
    [-0.95, -1.3],
  ] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.36, z);
    const w = new THREE.Mesh(wheelGeo, darkMat);
    w.castShadow = true;
    pivot.add(w);
    root.add(pivot);
    wheels.push(pivot);
  }

  const exhausts: THREE.Object3D[] = [];
  for (const x of [-0.45, 0.45]) {
    const e = new THREE.Object3D();
    e.position.set(x, 0.45, -2.02);
    root.add(e);
    exhausts.push(e);
  }

  let spin = 0;
  return {
    root,
    wheels,
    exhausts,
    setPaint(color: string): void {
      bodyMat.color.set(color);
    },
    animate(speed: number, steer: number, dt: number): void {
      spin += (speed * dt) / 0.36;
      for (let i = 0; i < wheels.length; i++) {
        wheels[i]!.rotation.x = spin;
        if (i < 2) wheels[i]!.rotation.y = -steer * 0.4;
      }
    },
    dispose(): void {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      root.removeFromParent();
    },
  };
}

/** 占位展台：单辆车缓慢自转。 */
export function createCarViewer(canvas: HTMLCanvasElement): CarViewer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(4.5, 2.2, 5.5);
  camera.lookAt(0, 0.5, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x222233, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.5);
  key.position.set(3, 6, 4);
  scene.add(key);
  const pivot = new THREE.Group();
  scene.add(pivot);
  let model: CarModel | null = null;
  let auto = true;
  let raf = 0;

  const frame = (): void => {
    raf = requestAnimationFrame(frame);
    if (auto) pivot.rotation.y += 0.008;
    renderer.render(scene, camera);
  };
  const resize = (): void => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  frame();

  return {
    canvas,
    setCar(spec: CarSpec, paint: string): void {
      model?.dispose();
      model = buildCarModel(spec, paint);
      pivot.add(model.root);
    },
    setAutoRotate(on: boolean): void {
      auto = on;
    },
    resize,
    dispose(): void {
      cancelAnimationFrame(raf);
      model?.dispose();
      renderer.dispose();
    },
  };
}
