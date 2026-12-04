import * as THREE from 'three';
import type { CarSpec } from '../../sim/types';
import type { CarModel } from '../types';
import { bluebird } from './bluebird';
import { firefly } from './firefly';
import { nightowl } from './nightowl';
import { thunder } from './thunder';
import { tianshu } from './tianshu';
import { xuantie } from './xuantie';
import { Kit } from './kit';
import type { CarBuilder } from './types';
import { buildWheel } from './wheel';

/** 车型 id → 造型。specs.ts 里 model 字段对应的就是这里的键 */
export const CAR_BUILDERS: Record<string, CarBuilder> = { bluebird, thunder, xuantie, firefly, nightowl, tianshu };

/** 投射阴影的材质：车漆、玻璃、深色件、轮胎。其余（灯、镀铬、轮辋）不投影，阴影通道的 draw call 才不会翻倍 */
const CAST_SHADOW = new Set(['paint', 'glass', 'dark', 'tire']);

/** 点缀色跟着车漆走：浅车漆配深色点缀，深车漆配浅色点缀，任何涂装下都分得开 */
function accentOf(color: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  return hsl.l > 0.55 ? new THREE.Color().setHSL(hsl.h, hsl.s * 0.5, 0.09) : new THREE.Color().setHSL(hsl.h, hsl.s * 0.45, 0.93);
}

/** 车身底部投向地面的光斑贴图：一个椭圆渐变 */
function makeGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.translate(32, 64);
  g.scale(0.5, 1);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.3)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(-64, -64, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function assembleCar(spec: CarSpec, paint: string): CarModel {
  const build = CAR_BUILDERS[spec.model] ?? bluebird;
  const kit = new Kit();
  const design = build(kit);

  const paintColor = new THREE.Color(paint);
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: paintColor,
    metalness: design.paintMetalness ?? 0.35,
    roughness: design.paintRoughness ?? 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: accentOf(paintColor),
    metalness: 0.3,
    roughness: 0.4,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
  });
  const mats: Record<string, THREE.Material> = {
    paint: paintMat,
    accent: accentMat,
    glass: new THREE.MeshStandardMaterial({ color: 0x0a1220, metalness: 0.85, roughness: 0.07 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x15181e, metalness: 0.35, roughness: 0.55 }),
    metal: new THREE.MeshStandardMaterial({ color: 0xcfd6e0, metalness: 1, roughness: 0.2 }),
    head: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe6f0ff, emissiveIntensity: 1.8, roughness: 0.4 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x4a0008, emissive: 0xff0a1e, emissiveIntensity: 0.95, roughness: 0.4 }),
    glow: new THREE.MeshBasicMaterial({ color: design.glow }),
    tire: new THREE.MeshStandardMaterial({ color: 0x0e0e11, metalness: 0, roughness: 0.9 }),
    rim: new THREE.MeshStandardMaterial({
      color: design.rimColor,
      metalness: design.rimMetalness ?? 0.9,
      roughness: design.rimRoughness ?? 0.3,
    }),
  };

  const root = new THREE.Group();
  root.name = `car:${spec.id}`;
  const geos: THREE.BufferGeometry[] = [];
  const extraMats: THREE.Material[] = [];
  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, shadow: boolean): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow;
    parent.add(mesh);
    geos.push(geo);
    return mesh;
  };

  // 车身：每种材质一个网格
  for (const [key, geo] of kit.geometries()) {
    const mat = mats[key];
    if (!mat) continue;
    addMesh(geo, mat, root, CAST_SHADOW.has(key)).name = key;
  }

  // 车轮：节点绕自身 X 轴滚动、绕 Y 轴转向，所以欧拉顺序必须是 YXZ（先转再滚）
  const front = buildWheel(design.wheel);
  const rear = design.rearWheel ? buildWheel(design.rearWheel) : front;
  const wheels: THREE.Object3D[] = [];
  const radii: number[] = [];
  design.wheels.forEach(([x, y, z], i) => {
    const pivot = new THREE.Group();
    pivot.name = ['wheel:lf', 'wheel:rf', 'wheel:lr', 'wheel:rr'][i]!;
    pivot.position.set(x, y, z);
    pivot.rotation.order = 'YXZ';
    const side = new THREE.Group();
    if (x < 0) side.rotation.y = Math.PI; // 右侧车轮外侧朝 -x
    pivot.add(side);
    for (const [key, geo] of i < 2 ? front : rear) addMesh(geo, mats[key]!, side, key === 'tire');
    root.add(pivot);
    wheels.push(pivot);
    radii.push((i < 2 ? design.wheel : (design.rearWheel ?? design.wheel)).radius);
  });

  // 排气口节点
  const exhausts = design.exhausts.map(([x, y, z]) => {
    const e = new THREE.Object3D();
    e.name = 'exhaust';
    e.position.set(x, y, z);
    root.add(e);
    return e;
  });

  // 氛围灯：车身底部投向地面的一圈光斑（加色混合，不写深度）
  let glowTex: THREE.Texture | null = null;
  if (typeof document !== 'undefined') {
    glowTex = makeGlowTexture();
    const geo = new THREE.PlaneGeometry(design.width * 1.55, design.length * 1.25);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: design.glow,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    extraMats.push(mat);
    const plate = addMesh(geo, mat, root, false);
    plate.name = 'underglow';
    plate.position.y = 0.03;
    plate.renderOrder = 1;
  }

  const spin = [0, 0, 0, 0];
  let steer = 0;
  return {
    root,
    wheels,
    exhausts,
    setPaint(color: string): void {
      paintColor.set(color);
      paintMat.color.copy(paintColor);
      accentMat.color.copy(accentOf(paintColor));
    },
    animate(speed: number, steerInput: number, dt: number): void {
      steer += (steerInput - steer) * Math.min(1, dt * 14);
      for (let i = 0; i < wheels.length; i++) {
        const w = wheels[i]!;
        spin[i] = (spin[i]! + (speed * dt) / radii[i]!) % (Math.PI * 2);
        w.rotation.x = spin[i]!;
        // steer 右为正；车头朝 +Z、右是 -X，所以绕 Y 转负角才是朝右
        if (i < 2) w.rotation.y = -steer * 0.42;
      }
    },
    dispose(): void {
      root.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of Object.values(mats)) m.dispose();
      for (const m of extraMats) m.dispose();
      glowTex?.dispose();
    },
  };
}
