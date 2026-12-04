import * as THREE from 'three';
import { arch, centerSegs, clamp, fullRing, halfSegIndex, halfSegs, section, segKind, shrink, spline, stations, type P3, type Shape } from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 4, shoulder: 3, top: 6 };
const CABIN: Shape = { side: 3, shoulder: 3, top: 5 };
const R = 0.37;
const AXLE_F = 1.32;
const AXLE_R = -1.3;
const TRACK = 0.84;
const ZR = -2.07;
const ZF = 2.06;
const SIDE_PLANE = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
const FLAT = new THREE.Matrix4().makeRotationX(Math.PI / 2);
const shift = (x: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, 0, 0);

/** 天枢：顶级超跑。楔形车鼻、座舱前移、侧面大进气口、背鳍、双层尾翼，车鼻上一颗四角星灯。 */
export const tianshu: CarBuilder = (kit) => {
  const w = spline([[-2.1, 0.95], [-1.7, 1.02], [-1.3, 1.025], [-0.6, 0.97], [0.3, 0.94], [1.32, 0.985], [1.8, 0.88], [2.1, 0.62]]);
  const belt = spline([[-2.1, 0.84], [-1.3, 0.84], [-0.5, 0.72], [0.5, 0.64], [1.32, 0.82], [1.85, 0.5], [2.1, 0.34]]);
  const rise = spline([[-2.1, 0.04], [-1.3, 0.08], [-0.4, 0.08], [1.32, 0.05], [2.1, 0.02]]);
  const floor = spline([[-2.1, 0.26], [-1.8, 0.16], [1.8, 0.15], [2.1, 0.2]]);
  const nose = (z: number): number => Math.pow(1 - Math.pow(clamp((z - 1.62) / 0.48, 0, 1), 1.8), 1 / 1.8);
  const tail = (z: number): number => Math.pow(1 - Math.pow(clamp((-1.95 - z) / 0.15, 0, 1), 3), 1 / 3);

  const zs = stations(ZR, ZF, 0.14, [
    { from: AXLE_R - 0.45, to: AXLE_R + 0.45, step: 0.045 },
    { from: AXLE_F - 0.45, to: AXLE_F + 0.45, step: 0.045 },
    { from: -2.07, to: -1.92, step: 0.04 },
    { from: 1.62, to: 2.06, step: 0.045 },
  ]);
  const body = zs.map((z): P3[] => {
    const sill = Math.max(0.19, arch(z, AXLE_F, R, 0.43, 0), arch(z, AXLE_R, R, 0.43, 0));
    const b = belt(z);
    let half = section({ w: w(z), belt: b, top: b + rise(z), floor: floor(z), sill, tuck: 0.08, crown: 3, sh: 0.1, bulge: 0.04 }, BODY);
    const s = Math.min(nose(z), tail(z));
    if (s < 1) half = shrink(half, 0.42, s);
    return fullRing(half, z);
  });
  const [bc0, bc1] = centerSegs(BODY, 1);
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      const k = halfSegIndex(j, BODY);
      if (kind === 'side' && k === 1 && z > -0.86 && z < 0.9) return 'dark'; // 侧裙
      if (kind === 'side' && k >= 2 && z > -0.98 && z < -0.42) return 'dark'; // 侧面进气口
      if (kind === 'side' && k === 4 && z > -0.4 && z < 1.0) return 'accent'; // 腰线饰条
      if (j >= bc0 && j <= bc1 && z > 1.05 && z < 1.4) return 'accent'; // 引擎盖中线
      return 'paint';
    },
    body,
    0.65,
    (x, y) => (y > 0.45 && y < 0.7 && Math.abs(x) < 0.62 ? 'dark' : y < 0.4 ? 'dark' : 'paint'),
    (x, y) => (y < 0.4 || (y < 0.4 && Math.abs(x) < 0.2) ? 'dark' : 'paint'),
  );

  // 斜挑的大灯、引擎盖散热槽
  const h0 = zs.findIndex((z) => z >= 1.6);
  const h1 = zs.findIndex((z) => z >= 1.86);
  const v0 = zs.findIndex((z) => z >= 1.1);
  const v1 = zs.findIndex((z) => z >= 1.46);
  const mj = (j: number): number => 2 * halfSegs(BODY) - 1 - j;
  for (const f of [1, -1]) {
    const j = (v: number): number => (f > 0 ? v : mj(v));
    kit.patchQuad('head', body, [h0, j(4.4)], [h0, j(7.2)], [h1, j(11)], [h1, j(9.2)], 0.006, 4, 2);
    kit.patchQuad('dark', body, [v0, j(9.4)], [v0, j(11.4)], [v1, j(12)], [v1, j(10.2)], 0.005, 3, 2);
  }

  // 车鼻上的四角星灯
  const si = zs.findIndex((z) => z >= 1.42);
  const star: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = i % 2 === 0 ? 0.115 : 0.032;
    star.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  // 星星贴着引擎盖放：倾角取车鼻处顶面两个站位之间的实际坡度
  const topY = (i: number): number => body[i]![halfSegs(BODY)]![1];
  const tilt = -Math.atan2(topY(si + 1) - topY(si), zs[si + 1]! - zs[si]!);
  kit.with(new THREE.Matrix4().makeTranslation(0, (topY(si) + topY(si + 1)) / 2 + 0.012, (zs[si]! + zs[si + 1]!) / 2), () =>
    kit.with(new THREE.Matrix4().makeRotationX(tilt), () => kit.with(FLAT, () => kit.extrude('head', star, 0.02, 0, 0.3))),
  );

  // 座舱：前移的水滴形
  const cz = stations(-1.05, 1.08, 0.1);
  const roof = spline([[-1.05, 0.8], [-0.55, 1.0], [-0.05, 1.11], [0.35, 1.08], [0.7, 0.92], [1.08, 0.62]]);
  const cw = spline([[-1.05, 0.4], [-0.5, 0.6], [0.1, 0.67], [1.08, 0.48]]);
  const cabin = cz.map((z): P3[] => {
    const base = belt(z) + rise(z) - 0.05;
    const top = Math.max(base + 0.004, roof(z));
    const h = top - base;
    const wr = cw(z) - 0.2 * Math.min(1, h / 0.35);
    return fullRing(section({ w: wr, belt: base + h * 0.64, top, floor: base, sill: base, tuck: cw(z) - wr, crown: 2.2, sh: 0.1, bulge: 0.02 }, CABIN), z);
  });
  const [cc0, cc1] = centerSegs(CABIN, 1);
  kit.loft(
    (i, j) => {
      const kind = segKind(j, CABIN);
      if (kind === 'bottom') return null;
      const z = (cz[i]! + cz[i + 1]!) / 2;
      if (kind === 'side') return z < -0.72 ? 'paint' : 'glass';
      if (kind === 'shoulder') return 'paint';
      if (z <= -0.45 || z >= 0.36) return 'glass';
      return j >= cc0 && j <= cc1 ? 'accent' : 'paint';
    },
    cabin,
    0.7,
  );

  // 车顶进气口、背鳍
  kit.box('dark', [0.22, 0.07, 0.32], [0, 1.115, -0.26], [-0.12, 0, 0], [0.7, 0.8, 0, 0]);
  kit.box('accent', [0.24, 0.02, 0.03], [0, 1.15, -0.1]);
  kit.with(SIDE_PLANE, () => {
    kit.extrude('paint', [[-0.42, 0.78], [-0.5, 1.04], [-1.9, 0.95], [-2.04, 0.87], [-1.9, 0.8]], 0.03);
    kit.extrude('glow', [[-0.52, 1.046], [-1.9, 0.956], [-1.9, 0.972], [-0.52, 1.062]], 0.038);
  });

  // 双层尾翼
  kit.box('paint', [1.9, 0.03, 0.34], [0, 1.0, -1.9], [0.14, 0, 0], [0.98, 0.8, 0, -0.04]);
  kit.box('accent', [1.5, 0.022, 0.2], [0, 1.09, -2.0], [0.3, 0, 0]);
  kit.mirrorX(() => {
    kit.with(shift(0.95), () =>
      kit.with(SIDE_PLANE, () => kit.extrude('paint', [[-1.58, 0.9], [-1.7, 1.15], [-2.15, 1.11], [-2.15, 0.95]], 0.028)),
    );
    kit.box('dark', [0.04, 0.22, 0.2], [0.4, 0.9, -1.86], [0.2, 0, 0]);
    // 双层前风刀、侧进气口导流片、后视镜、氛围灯
    kit.box('dark', [0.2, 0.014, 0.2], [0.86, 0.3, 1.88], [0, 0.35, 0.12]);
    kit.box('dark', [0.18, 0.014, 0.18], [0.9, 0.4, 1.74], [0, 0.3, 0.12]);
    kit.box('accent', [0.02, 0.3, 0.06], [0.985, 0.5, -0.4], [0.3, 0, 0]);
    kit.box('dark', [0.12, 0.02, 0.04], [0.8, 0.78, 0.62]);
    kit.box('accent', [0.14, 0.07, 0.09], [0.9, 0.8, 0.6], undefined, [0.75, 0.7, -0.02, 0]);
    kit.box('glow', [0.02, 0.022, 1.6], [0.875, 0.155, 0.02]);
    // 前轮罩后方和后轮罩上方的散热百叶
    for (let i = 0; i < 3; i++) kit.box('dark', [0.2, 0.012, 0.045], [0.78, 0.905, -1.02 - i * 0.11], [-0.1, 0, -0.12]);
    for (let i = 0; i < 2; i++) kit.box('dark', [0.16, 0.012, 0.04], [0.8, 0.8, 0.9 - i * 0.1], [0.35, 0, -0.1]);
    // 侧裙小翼、车尾导流片
    kit.box('dark', [0.03, 0.12, 0.2], [0.985, 0.2, 0.78], [0, 0, 0.2]);
    kit.box('accent', [0.26, 0.014, 0.12], [0.5, 0.93, -1.72], [0.25, 0, 0]);
    // 中置四出排气
    for (const x of [0.12, 0.36]) kit.pipe('metal', 'dark', 0.05, 0.05, 0.14, 10, [x, 0.56, -2.1]);
  });

  // 贯穿式尾灯、前唇、后扩散器
  kit.box('tail', [1.44, 0.035, 0.02], [0, 0.73, -2.075]);
  kit.box('dark', [1.9, 0.022, 0.36], [0, 0.115, 1.86], undefined, [0.9, 0.55, 0, -0.05]);
  kit.box('accent', [0.04, 0.12, 0.2], [0, 0.18, 1.98]);
  kit.box('dark', [1.6, 0.12, 0.45], [0, 0.19, -1.82], undefined, [1, 0.7, 0, 0.05]);
  for (const x of [-0.66, -0.4, -0.14, 0.14, 0.4, 0.66]) kit.box('dark', [0.022, 0.11, 0.36], [x, 0.165, -1.88]);

  return {
    wheels: [
      [TRACK, R, AXLE_F],
      [-TRACK, R, AXLE_F],
      [TRACK, R, AXLE_R],
      [-TRACK, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.3, spokes: 10, style: 'thin', rim: 0.66 },
    rearWheel: { radius: R, width: 0.34, spokes: 10, style: 'thin', rim: 0.66 },
    exhausts: [
      [0.24, 0.56, -2.18],
      [-0.24, 0.56, -2.18],
    ],
    glow: '#7df9ff',
    rimColor: 0xd8dde6,
    paintMetalness: 0.4,
    paintRoughness: 0.28,
    width: 2.05,
    length: 4.2,
  };
};
