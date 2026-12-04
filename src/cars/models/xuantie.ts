import { arch, clamp, fullRing, halfSegIndex, prof, section, segKind, shrink, spline, stations, type P3, type Shape } from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 3, shoulder: 1, top: 2 };
const CABIN: Shape = { side: 2, shoulder: 1, top: 2 };
const R = 0.4;
const AXLE_F = 1.3;
const AXLE_R = -1.3;
const TRACK = 0.84;
const ZR = -2.09;
const ZF = 2.08;

/** 玄铁：重装装甲车。直棱直角的截面、方正的轮拱、防撞杠、引擎盖隆起、车顶灯排。 */
export const xuantie: CarBuilder = (kit) => {
  const w = spline([[-2.1, 0.9], [-1.9, 0.97], [-1.3, 1.0], [0, 0.985], [1.3, 1.0], [1.9, 0.96], [2.1, 0.9]]);
  const belt = spline([[-2.1, 0.88], [-1.3, 0.88], [0.9, 0.86], [1.6, 0.84], [2.1, 0.78]]);
  const rise = spline([[-2.1, 0.05], [0, 0.06], [1.6, 0.06], [2.1, 0.04]]);
  const floor = spline([[-2.1, 0.3], [-1.9, 0.24], [1.9, 0.24], [2.1, 0.3]]);
  // 收口用高次幂：端面几乎是平的，只在棱边上倒一点角
  const nose = (z: number): number => Math.pow(1 - Math.pow(clamp((z - 1.93) / 0.17, 0, 1), 4), 1 / 4);
  const tail = (z: number): number => Math.pow(1 - Math.pow(clamp((-1.98 - z) / 0.12, 0, 1), 4), 1 / 4);

  const zs = stations(ZR, ZF, 0.16, [
    { from: AXLE_R - 0.5, to: AXLE_R + 0.5, step: 0.05 },
    { from: AXLE_F - 0.5, to: AXLE_F + 0.5, step: 0.05 },
  ]);
  const body = zs.map((z): P3[] => {
    const sill = Math.max(0.27, arch(z, AXLE_F, R, 0.47, 0, 3.5), arch(z, AXLE_R, R, 0.47, 0, 3.5));
    const b = belt(z);
    let half = section({ w: w(z), belt: b, top: b + rise(z), floor: floor(z), sill, tuck: 0.04, crown: 8, sh: 0.08, bulge: 0 }, BODY);
    const s = Math.min(nose(z), tail(z));
    if (s < 1) half = shrink(half, 0.58, s);
    return fullRing(half, z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      if (kind === 'side' && halfSegIndex(j, BODY) === 1 && z > -0.8 && z < 0.8) return 'dark';
      return 'paint';
    },
    body,
    0.35,
    (x, y) => {
      const ax = Math.abs(x);
      if (y < 0.42) return 'dark';
      if (ax > 0.5 && y > 0.5 && y < 0.86) return 'tail'; // 竖条尾灯
      if (ax < 0.25 && y > 0.5 && y < 0.86) return 'dark';
      return 'paint';
    },
    (x, y) => {
      const ax = Math.abs(x);
      if (y < 0.42) return 'dark';
      if (ax < 0.5 && y > 0.5 && y < 0.8) return 'dark'; // 进气格栅
      if (ax > 0.55 && y > 0.6 && y < 0.8) return 'head'; // 方形大灯
      return 'paint';
    },
  );

  // 座舱：平顶、直立的风挡和后窗，侧窗只开上半截
  const cz = stations(-1.55, 0.8, 0.14, [
    { from: -1.55, to: -0.95, step: 0.06 },
    { from: 0.3, to: 0.8, step: 0.06 },
  ]);
  const roof = prof([[-1.55, 0.9], [-1.0, 1.22], [0.35, 1.22], [0.8, 0.9]]);
  const cw = prof([[-1.55, 0.74], [-1.0, 0.84], [0.35, 0.84], [0.8, 0.76]]);
  const cabin = cz.map((z): P3[] => {
    const base = belt(z) + rise(z) - 0.04;
    const top = Math.max(base + 0.004, roof(z));
    const h = top - base;
    const lean = 0.08 * Math.min(1, h / 0.3);
    return fullRing(section({ w: cw(z) - lean, belt: base + h * 0.45, top, floor: base, sill: base, tuck: lean, crown: 8, sh: 0.06, bulge: 0 }, CABIN), z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, CABIN);
      if (kind === 'bottom') return null;
      const z = (cz[i]! + cz[i + 1]!) / 2;
      if (kind === 'side') return halfSegIndex(j, CABIN) === 2 && z > -1.4 && z < 0.6 && !(z > -0.3 && z < -0.2) ? 'glass' : 'paint';
      if (kind === 'shoulder') return 'paint';
      return z > -1.0 && z < 0.35 ? 'paint' : 'glass';
    },
    cabin,
    0.35,
  );

  // 车顶灯排和行李架纵梁
  kit.box('dark', [1.2, 0.06, 0.12], [0, 1.25, 0.28]);
  for (const x of [-0.45, -0.15, 0.15, 0.45]) kit.box('head', [0.22, 0.036, 0.02], [x, 1.25, 0.345]);
  kit.mirrorX(() => kit.box('dark', [0.04, 0.035, 1.1], [0.68, 1.235, -0.38]));

  // 引擎盖隆起和散热槽
  kit.box('paint', [0.8, 0.07, 1.2], [0, 0.945, 1.32], undefined, [0.8, 0.92, 0, 0]);
  kit.mirrorX(() => kit.box('dark', [0.2, 0.02, 0.42], [0.2, 0.985, 1.3], [0, 0.12, 0]));

  // 前保险杠、防撞杠、护板
  kit.box('dark', [1.9, 0.2, 0.2], [0, 0.38, 2.03], undefined, [0.96, 0.7, 0, -0.03]);
  kit.tube('metal', [[-0.6, 0.36, 2.13], [-0.6, 0.72, 2.15], [0.6, 0.72, 2.15], [0.6, 0.36, 2.13]], 0.032, 8, 20);
  kit.box('metal', [1.2, 0.04, 0.04], [0, 0.55, 2.15]);
  kit.box('metal', [0.9, 0.025, 0.3], [0, 0.275, 2.0], [0.2, 0, 0]);

  // 后保险杠、尾翼、拖车钩
  kit.box('dark', [1.86, 0.18, 0.18], [0, 0.4, -2.07], undefined, [0.96, 0.7, 0, 0.03]);
  kit.box('dark', [1.7, 0.04, 0.22], [0, 0.955, -2.0], [0.22, 0, 0]);
  kit.mirrorX(() => {
    kit.box('paint', [0.03, 0.12, 0.28], [0.86, 0.975, -2.0], [0.22, 0, 0]);
    // 轮眉：每个轮拱三条直边
    for (const az of [AXLE_F, AXLE_R]) {
      kit.box('dark', [0.07, 0.07, 0.86], [1.01, 0.895, az]);
      kit.box('dark', [0.07, 0.3, 0.07], [1.01, 0.74, az + 0.45]);
      kit.box('dark', [0.07, 0.3, 0.07], [1.01, 0.74, az - 0.45]);
    }
    // 踏板、腰线饰条、氛围灯
    kit.box('dark', [0.12, 0.05, 1.5], [0.975, 0.25, 0]);
    kit.box('accent', [0.014, 0.05, 1.5], [0.992, 0.8, 0]);
    kit.box('glow', [0.02, 0.022, 1.4], [1.0, 0.215, 0]);
    // 双出排气
    kit.pipe('metal', 'dark', 0.062, 0.062, 0.2, 12, [0.55, 0.33, -2.09]);
    // 后视镜
    kit.box('dark', [0.12, 0.03, 0.05], [0.9, 0.94, 0.5]);
    kit.box('dark', [0.1, 0.14, 0.06], [1.0, 0.97, 0.5]);
  });

  return {
    wheels: [
      [TRACK, R, AXLE_F],
      [-TRACK, R, AXLE_F],
      [TRACK, R, AXLE_R],
      [-TRACK, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.34, spokes: 6, style: 'block', rim: 0.6 },
    exhausts: [
      [0.55, 0.33, -2.19],
      [-0.55, 0.33, -2.19],
    ],
    glow: '#ff7a1a',
    rimColor: 0x3c414b,
    rimRoughness: 0.45,
    paintMetalness: 0.3,
    paintRoughness: 0.5,
    width: 2.08,
    length: 4.3,
  };
};
