import * as THREE from 'three';
import { arch, clamp, fullRing, halfSegIndex, halfSegs, section, segKind, shrink, spline, stations, type P3, type Shape } from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 4, shoulder: 3, top: 6 };
const CABIN: Shape = { side: 3, shoulder: 3, top: 5 };
const R = 0.37;
const AXLE_F = 1.3;
const AXLE_R = -1.25;
const TRACK = 0.84;
const ZR = -1.953;
const ZF = 2.0;
const SIDE_PLANE = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
const shift = (x: number): THREE.Matrix4 => new THREE.Matrix4().makeTranslation(x, 0, 0);

/** 夜枭：为氮气而生。前倾的窄座舱和一对「耳鳍」，车尾两只大喷口和双层大尾翼。 */
export const nightowl: CarBuilder = (kit) => {
  const w = spline([[-2.05, 0.9], [-1.7, 1.0], [-1.25, 1.025], [-0.5, 0.96], [0.4, 0.95], [1.3, 0.985], [1.75, 0.9], [2.05, 0.72]]);
  const belt = spline([[-2.05, 0.8], [-1.25, 0.83], [-0.4, 0.72], [0.6, 0.68], [1.3, 0.83], [1.8, 0.6], [2.05, 0.44]]);
  const rise = spline([[-2.05, 0.06], [-0.9, 0.1], [0.6, 0.08], [1.3, 0.06], [2.05, 0.03]]);
  const floor = spline([[-2.05, 0.26], [-1.8, 0.18], [1.8, 0.17], [2.05, 0.22]]);
  const nose = (z: number): number => Math.pow(1 - Math.pow(clamp((z - 1.6) / 0.45, 0, 1), 2.2), 1 / 2.2);
  const tail = (z: number): number => Math.pow(1 - Math.pow(clamp((-1.8 - z) / 0.17, 0, 1), 3), 1 / 3);

  const zs = stations(ZR, ZF, 0.14, [
    { from: AXLE_R - 0.45, to: AXLE_R + 0.45, step: 0.045 },
    { from: AXLE_F - 0.45, to: AXLE_F + 0.45, step: 0.045 },
    { from: -1.953, to: -1.8, step: 0.04 },
    { from: 1.6, to: 2.0, step: 0.045 },
  ]);
  const body = zs.map((z): P3[] => {
    const sill = Math.max(0.2, arch(z, AXLE_F, R, 0.43, 0), arch(z, AXLE_R, R, 0.43, 0));
    const b = belt(z);
    let half = section({ w: w(z), belt: b, top: b + rise(z), floor: floor(z), sill, tuck: 0.07, crown: 2.6, sh: 0.13, bulge: 0.05 }, BODY);
    const s = Math.min(nose(z), tail(z));
    if (s < 1) half = shrink(half, 0.46, s);
    return fullRing(half, z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      const k = halfSegIndex(j, BODY);
      if (kind === 'side' && k === 1 && z > -0.8 && z < 0.85) return 'dark'; // 侧裙
      if (kind === 'side' && k === 3 && z > 0.56 && z < 0.84) return 'dark'; // 前轮后方散热口
      if (kind === 'side' && k >= 2 && z > -0.78 && z < -0.42) return 'dark'; // 后轮前方进气口
      if (kind === 'side' && k === 1 && z > 1.72) return 'dark'; // 前唇两角
      return 'paint';
    },
    body,
    0.65,
    (x, y) => (y < 0.6 && Math.abs(x) < 0.4 ? 'dark' : 'paint'),
    (x, y) => (y < 0.5 || Math.abs(x) < 0.22 ? 'dark' : 'paint'),
  );

  // 斜挑的「猫头鹰眼」大灯：外眼角高、内眼角低
  const h0 = zs.findIndex((z) => z >= 1.6);
  const h1 = zs.findIndex((z) => z >= 1.88);
  const mj = (j: number): number => 2 * halfSegs(BODY) - 1 - j;
  for (const f of [1, -1]) {
    const j = (v: number): number => (f > 0 ? v : mj(v));
    kit.patchQuad('head', body, [h0, j(4.2)], [h0, j(7.4)], [h1, j(11.4)], [h1, j(9.2)], 0.006, 4, 2);
    // 引擎盖散热槽
    const v0 = zs.findIndex((z) => z >= 1.06);
    const v1 = zs.findIndex((z) => z >= 1.44);
    kit.patchQuad('dark', body, [v0, j(9.6)], [v0, j(11.2)], [v1, j(11.6)], [v1, j(10.2)], 0.005, 3, 2);
  }
  // 贯穿式尾灯
  const t0 = zs.findIndex((z) => z >= ZR);
  const t1 = zs.findIndex((z) => z >= -1.86);
  kit.patchBoth('tail', body, t0, t1, BODY, ['side', 0.76], ['shoulder', 0.6], 0.006);

  // 座舱：靠前、收窄，后半段是车漆
  const cz = stations(-0.95, 1.0, 0.1);
  const roof = spline([[-0.95, 0.8], [-0.55, 1.0], [-0.1, 1.12], [0.3, 1.1], [0.65, 0.94], [1.0, 0.72]]);
  const cw = spline([[-0.95, 0.5], [-0.45, 0.66], [0.2, 0.7], [1.0, 0.56]]);
  const cabin = cz.map((z): P3[] => {
    const base = belt(z) + rise(z) - 0.05;
    const top = Math.max(base + 0.004, roof(z));
    const h = top - base;
    const wr = cw(z) - 0.2 * Math.min(1, h / 0.35);
    return fullRing(section({ w: wr, belt: base + h * 0.66, top, floor: base, sill: base, tuck: cw(z) - wr, crown: 2.2, sh: 0.1, bulge: 0.02 }, CABIN), z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, CABIN);
      if (kind === 'bottom') return null;
      const z = (cz[i]! + cz[i + 1]!) / 2;
      if (kind === 'side') return z < -0.62 ? 'paint' : 'glass';
      if (kind === 'shoulder') return 'paint';
      return z > -0.5 && z < 0.3 ? 'paint' : 'glass';
    },
    cabin,
    0.7,
  );

  // 耳鳍
  kit.mirrorX(() => {
    kit.with(shift(0.34), () =>
      kit.with(SIDE_PLANE, () => {
        kit.extrude('paint', [[-0.12, 1.03], [-0.74, 1.3], [-0.62, 0.98]], 0.035);
        kit.extrude('glow', [[-0.7, 1.292], [-0.74, 1.3], [-0.66, 1.21], [-0.63, 1.215]], 0.042);
      }),
    );
  });

  // 双层尾翼：上翼片车漆、下翼片点缀色，端板一直包到车身
  kit.box('paint', [2.0, 0.04, 0.42], [0, 1.2, -1.85], [0.12, 0, 0], [0.98, 0.85, 0, -0.04]);
  kit.box('accent', [1.96, 0.03, 0.26], [0, 1.03, -1.68], [0.2, 0, 0]);
  kit.mirrorX(() => {
    kit.with(shift(1.0), () =>
      kit.with(SIDE_PLANE, () => kit.extrude('paint', [[-1.48, 0.9], [-1.5, 1.3], [-2.2, 1.27], [-2.22, 0.98], [-1.95, 0.84]], 0.035)),
    );
    kit.box('dark', [0.05, 0.44, 0.26], [0.52, 0.98, -1.72], [0.2, 0, 0]);
    // 大喷口
    kit.pipe('metal', 'dark', 0.155, 0.13, 0.5, 18, [0.42, 0.55, -1.95]);
    kit.cyl('glow', 0.1, 0.1, 0.02, 18, [0.42, 0.55, -1.975], 'z');
    // 前风刀、后视镜、侧裙氛围灯
    kit.box('dark', [0.22, 0.016, 0.24], [0.88, 0.3, 1.84], [0, 0.3, 0.14]);
    kit.box('dark', [0.1, 0.025, 0.05], [0.78, 0.82, 0.72]);
    kit.box('accent', [0.13, 0.08, 0.09], [0.87, 0.85, 0.7], undefined, [0.75, 0.7, -0.02, 0]);
    kit.box('glow', [0.02, 0.022, 1.5], [0.885, 0.165, 0.02]);
  });

  // 前唇、后扩散器
  kit.box('dark', [1.8, 0.028, 0.3], [0, 0.165, 1.84], undefined, [0.92, 0.55, 0, -0.05]);
  kit.box('dark', [1.5, 0.11, 0.4], [0, 0.2, -1.72], undefined, [1, 0.7, 0, 0.05]);
  for (const x of [-0.6, -0.2, 0.2, 0.6]) kit.box('dark', [0.022, 0.1, 0.32], [x, 0.17, -1.78]);

  return {
    wheels: [
      [TRACK, R, AXLE_F],
      [-TRACK, R, AXLE_F],
      [TRACK, R, AXLE_R],
      [-TRACK, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.3, spokes: 5, style: 'split', rim: 0.66, glowRing: true },
    rearWheel: { radius: R, width: 0.34, spokes: 5, style: 'split', rim: 0.66, glowRing: true },
    exhausts: [
      [0.42, 0.55, -2.2],
      [-0.42, 0.55, -2.2],
    ],
    glow: '#35e8ff',
    rimColor: 0x1a1c22,
    width: 2.05,
    length: 4.2,
  };
};

