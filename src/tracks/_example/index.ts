import * as THREE from 'three';
import type { SceneryContext, SceneryHandle, TrackDef, TrackTheme } from '../types';

/** 开发用的示例主题：晴天、蓝色护栏。真实赛道各自定义自己的主题。 */
export const EXAMPLE_THEME: TrackTheme = {
  sky: {
    zenith: 0x2a6fd6,
    horizon: 0xbfdcf5,
    nadir: 0x8fb0c8,
    sunDir: [0.4, 0.75, 0.3],
    sunColor: 0xfff3d6,
    sunSize: 0.03,
    stars: 0,
    clouds: 0.45,
    cloudColor: 0xffffff,
  },
  fog: { color: 0xbfdcf5, near: 260, far: 1500 },
  light: { sun: 0xfff1dd, sunIntensity: 2.6, hemiSky: 0xbcd9ff, hemiGround: 0x4a5a3a, hemiIntensity: 1.1 },
  road: { asphalt: '#3b3f46', line: '#f2f2f2', edge: '#ffd23f', center: 'dashed' },
  curb: { a: '#e63946', b: '#f8f9fa' },
  wall: { base: '#e9eef5', stripe: '#2f6fed', neon: 0x4fd1ff, height: 1.2, style: 'barrier' },
  slab: '#8d99ae',
  ground: { color: '#5d8f4e', y: -0.6 },
  exposure: 1.0,
  bloom: { strength: 0.55, radius: 0.6, threshold: 0.82 },
};

/** 开发用的示例赛道：一条带发卡弯、S 弯、飞坡和加速带的简单环线。 */
export const exampleTrack: TrackDef = {
  id: 'example',
  name: '示例赛道',
  nameEn: 'EXAMPLE',
  tagline: '开发用',
  difficulty: 2,
  laps: 2,
  theme: EXAMPLE_THEME,
  points: [
    { x: 0, z: 0 },
    { x: 0, z: 150 },
    { x: 0, z: 300 },
    { x: 80, z: 400 },
    { x: 200, z: 420 },
    { x: 320, z: 380 },
    { x: 380, z: 280 },
    { x: 360, z: 180 },
    { x: 280, z: 120 },
    { x: 220, z: 180 },
    { x: 160, z: 220 },
    { x: 110, z: 150 },
    { x: 140, z: 60 },
    { x: 150, z: -80 },
    { x: 60, z: -150 },
    { x: 0, z: -90 },
  ],
  features: [
    { type: 'boost', at: 1.4 },
    { type: 'ramp', at: 2.5 },
    { type: 'itemRow', at: 4.5 },
    { type: 'boost', at: 5.5 },
    { type: 'itemRow', at: 10.5 },
  ],
  buildScenery(ctx: SceneryContext): SceneryHandle {
    const geo = new THREE.PlaneGeometry(3000, 3000);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: ctx.track ? this.theme.ground.color : '#5d8f4e', roughness: 1 });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.set(150, this.theme.ground.y, 150);
    ground.receiveShadow = true;
    ctx.scene.add(ground);
    return {
      dispose() {
        ctx.scene.remove(ground);
        geo.dispose();
        mat.dispose();
      },
    };
  },
};
