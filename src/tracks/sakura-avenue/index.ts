import * as THREE from 'three';
import type { SceneryContext, SceneryHandle, TrackDef, TrackTheme } from '../types';
import { buildFlora } from './scenery/flora';
import { buildPetals } from './scenery/petals';
import { buildProps } from './scenery/props';
import { buildTerrain } from './scenery/terrain';
import { buildTrees } from './scenery/trees';
import { Kit, TrackIndex } from './scenery/util';

/** 晴天樱花季：天空浅蓝偏粉，地平线暖白，沥青暖灰，护栏浅色配粉色灯带 */
const THEME: TrackTheme = {
  sky: {
    zenith: 0x3f8fe6,
    horizon: 0xffe3ec,
    nadir: 0xf3d9e2,
    // 太阳在主直道的左后方：树影斜铺在路面上，开车时不晃眼
    sunDir: [0.5, 0.62, -0.4],
    sunColor: 0xfff1dc,
    sunSize: 0.035,
    stars: 0,
    clouds: 0.16,
    cloudColor: 0xfff7f9,
  },
  fog: { color: 0xf8e6ec, near: 260, far: 5200 },
  light: { sun: 0xfff0e0, sunIntensity: 2.6, hemiSky: 0xd9e8ff, hemiGround: 0x8a9068, hemiIntensity: 1.15 },
  road: { asphalt: '#6f6a70', line: '#fff7f2', edge: '#ffd9e6', center: 'dashed' },
  curb: { a: '#ff8fb1', b: '#fff5f7' },
  wall: { base: '#f4eef0', stripe: '#ff9dbb', neon: 0xff7fae, height: 1.1, style: 'barrier' },
  slab: '#cdbfc6',
  // 只用来决定桥墩落多深：墩脚要没进水面以下
  ground: { color: '#7fb565', y: -3.0 },
  exposure: 1.0,
  bloom: { strength: 0.5, radius: 0.6, threshold: 0.85 },
};

/**
 * 落樱大道：全游戏最轻松的一条，1950 m，半宽 9.5–10 m，三圈。
 *
 * 布局按「直道 + 圆弧」设计，再沿弧长取控制点。样条在两个控制点之间的曲率比名义圆弧大，
 * 所以实际最小半径比名义值小（见「实际最小半径」一列）：
 *
 *   段                      名义          实际最小半径   弧长范围 s
 *   主直道（起点前 200 m）                               -200 – 140
 *   T1 高速左弯 90°         R90           71 m          140 – 281
 *   引桥 + 跨河小桥 + 下桥  100 m                       281 – 381   桥顶 4.7 m
 *   K1 / K2 高速 S 弯       R110 × 35°    68 m          381 – 515
 *   S 弯出口                30 m                        515 – 546
 *   T2 高速左弯 90°         R100          51 m          546 – 701
 *   后直道（加速带 + 飞坡） 260 m                       701 – 961
 *   T3 高速左弯 90°         R100          49 m          961 – 1116
 *   T4 中速右弯 90°         R54           30 m          1116 – 1200
 *   发卡入口                75 m                        1200 – 1275
 *   T5 轻发卡 180°          R38           28 m          1275 – 1393
 *   发卡出口（加速带）      75 m                        1393 – 1469
 *   T6 中速右弯 90°         R54           37 m          1469 – 1552
 *   末直道                  92 m                        1552 – 1645
 *   T7 高速左弯 90°         R70           57 m          1645 – 1755
 *   主直道（樱花拱廊）                                   1755 – 1955
 */
export const track: TrackDef = {
  id: 'sakura-avenue',
  name: '落樱大道',
  nameEn: 'SAKURA AVENUE',
  tagline: '难度 1 · 春日樱花大道',
  difficulty: 1,
  laps: 3,
  theme: THEME,
  points: [
    { x: 0.0, z: 0.0, y: 0.0, hw: 10 },
    { x: 0.0, z: 70.0, y: 0.0, hw: 10 },
    { x: 0.0, z: 140.0, y: 0.58, hw: 10 },
    { x: 6.9, z: 174.4, y: 0.89, hw: 9.5 },
    { x: 26.4, z: 203.6, y: 1.36, hw: 9.5 },
    { x: 55.6, z: 223.1, y: 2.41, hw: 9.5 },
    { x: 90.0, z: 230.0, y: 3.0, hw: 9.5 },
    { x: 140.0, z: 230.0, y: 4.7, hw: 9.5 },
    { x: 190.0, z: 230.0, y: 3.6, hw: 9.5 },
    { x: 223.1, z: 224.9, y: 3.29, hw: 9.5 },
    { x: 253.1, z: 210.1, y: 2.6, hw: 9.5 },
    { x: 283.1, z: 195.3, y: 1.91, hw: 9.5 },
    { x: 316.2, z: 190.2, y: 1.6, hw: 9.5 },
    { x: 346.2, z: 190.2, y: 1.3, hw: 9.5 },
    { x: 416.9, z: 160.9, y: 0.55, hw: 9.5 },
    { x: 446.2, z: 90.2, y: -0.2, hw: 9.5 },
    { x: 446.2, z: 3.5, y: -1.09, hw: 9.5 },
    { x: 446.2, z: -83.3, y: -1.19, hw: 9.5 },
    { x: 446.2, z: -170.0, y: -0.6, hw: 9.5 },
    { x: 416.9, z: -240.7, y: -0.75, hw: 9.5 },
    { x: 346.2, z: -270.0, y: -0.9, hw: 9.5 },
    { x: 308.0, z: -285.8, y: -0.4, hw: 9.5 },
    { x: 292.2, z: -324.0, y: 0.1, hw: 9.5 },
    { x: 292.2, z: -399.0, y: 1.7, hw: 10 },
    { x: 281.1, z: -425.9, y: 2.09, hw: 10 },
    { x: 254.2, z: -437.0, y: 2.39, hw: 10 },
    { x: 227.3, z: -425.9, y: 2.01, hw: 10 },
    { x: 216.2, z: -399.0, y: 1.7, hw: 10 },
    { x: 216.2, z: -324.0, y: 0.0, hw: 9.5 },
    { x: 200.4, z: -285.8, y: -0.25, hw: 9.5 },
    { x: 162.2, z: -270.0, y: -0.5, hw: 9.5 },
    { x: 70.0, z: -270.0, y: 0.2, hw: 9.5 },
    { x: 43.2, z: -264.7, y: 0.13, hw: 9.5 },
    { x: 20.5, z: -249.5, y: 0.02, hw: 9.5 },
    { x: 5.3, z: -226.8, y: 0.0, hw: 9.5 },
    { x: 0.0, z: -200.0, y: 0.0, hw: 10 },
    { x: 0.0, z: -100.0, y: 0.0, hw: 10 },
  ],
  features: [
    { type: 'itemRow', at: 0.57 },
    { type: 'boost', at: 1.49 },
    { type: 'scenery', at: 6.1, len: 84, kind: 'bridge' },
    { type: 'itemRow', at: 12.5 },
    { type: 'boost', at: 15.37 },
    { type: 'ramp', at: 15.86, len: 24, height: 2.3, drop: 5 },
    { type: 'boost', at: 27.2 },
    { type: 'itemRow', at: 30.6 },
    { type: 'scenery', at: 35.04, len: 144, kind: 'sakuraTunnel' },
  ],
  buildScenery(ctx: SceneryContext): SceneryHandle {
    const kit = new Kit();
    const index = new TrackIndex(ctx.track);
    const low = ctx.quality === 'low';
    const sunDir = new THREE.Vector3(...THEME.sky.sunDir).normalize();
    const ground = buildTerrain(ctx.scene, ctx.track, index, kit, low, sunDir);
    const trees = buildTrees(ctx.scene, ctx.track, index, ground, kit, low);
    const props = buildProps(ctx.scene, ctx.track, ground, kit, low);
    buildFlora(ctx.scene, ctx.track, index, ground, kit, low);
    const petals = buildPetals(ctx.scene, ctx.track, index, ground, kit, low, trees.roadside);

    return {
      update(dt: number, camera: THREE.Camera): void {
        ground.waterTex.offset.y -= dt * 0.035;
        ground.waterTex.offset.x += dt * 0.012;
        props.update(dt);
        petals.update(dt, camera);
        trees.sync(ctx.scene);
      },
      dispose(): void {
        trees.release();
        kit.dispose();
      },
    };
  },
};
