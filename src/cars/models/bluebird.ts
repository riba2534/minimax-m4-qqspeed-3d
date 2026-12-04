import {
  arch,
  at,
  centerSegs,
  clamp,
  fullRing,
  halfSegIndex,
  section,
  shrink,
  segKind,
  spline,
  stations,
  type P3,
  type Shape,
} from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 4, shoulder: 3, top: 6 };
const CABIN: Shape = { side: 3, shoulder: 3, top: 5 };
const R = 0.33;
const AXLE_F = 1.15;
const AXLE_R = -1.2;
const TRACK = 0.8;
const ZR = -1.79;
const ZF = 1.77;

/** 青鸟：短轴距的两厢小车。圆润的泡泡座舱、圆形大灯、贯穿式腰线、鸭尾小尾翼。 */
export const bluebird: CarBuilder = (kit) => {
  const w = spline([[-1.8, 0.74], [-1.62, 0.88], [-1.2, 0.95], [-0.5, 0.925], [0.5, 0.925], [1.15, 0.95], [1.52, 0.89], [1.8, 0.78]]);
  const belt = spline([[-1.8, 0.82], [-1.2, 0.8], [-0.3, 0.75], [0.6, 0.73], [1.15, 0.76], [1.5, 0.64], [1.8, 0.53]]);
  const rise = spline([[-1.8, 0.05], [-1.2, 0.1], [0.6, 0.09], [1.15, 0.075], [1.6, 0.055], [1.8, 0.04]]);
  const floor = spline([[-1.8, 0.26], [-1.6, 0.18], [1.55, 0.17], [1.8, 0.23]]);
  // 车头车尾收口：越靠近端点截面越小，最后用一个平面封口
  const nose = (z: number): number => Math.pow(1 - Math.pow(clamp((z - 1.5) / 0.3, 0, 1), 2.4), 1 / 2.4);
  const tail = (z: number): number => Math.pow(1 - Math.pow(clamp((-1.66 - z) / 0.14, 0, 1), 3), 1 / 3);

  const zs = stations(ZR, ZF, 0.13, [
    { from: AXLE_R - 0.42, to: AXLE_R + 0.42, step: 0.045 },
    { from: AXLE_F - 0.42, to: AXLE_F + 0.42, step: 0.045 },
    { from: -1.79, to: -1.62, step: 0.04 },
    { from: 1.5, to: 1.77, step: 0.04 },
  ]);
  const body = zs.map((z): P3[] => {
    const sill = Math.max(0.2, arch(z, AXLE_F, R, 0.4, 0), arch(z, AXLE_R, R, 0.4, 0));
    const b = belt(z);
    let half = section({ w: w(z), belt: b, top: b + rise(z), floor: floor(z), sill, tuck: 0.06, crown: 2.4, sh: 0.12, bulge: 0.035 }, BODY);
    const s = Math.min(nose(z), tail(z));
    if (s < 1) half = shrink(half, 0.44, s);
    return fullRing(half, z);
  });
  const [bc0, bc1] = centerSegs(BODY, 1);
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      const k = halfSegIndex(j, BODY);
      if (kind === 'side' && k === 1 && z > -0.78 && z < 0.72) return 'dark'; // 侧裙
      if (kind === 'side' && k === 1 && z > 1.5) return 'dark'; // 前唇两角
      if (j >= bc0 && j <= bc1 && z > 0.95) return 'accent'; // 引擎盖条纹
      return 'paint';
    },
    body,
    0.65,
    (x, y) => (Math.abs(x) < 0.3 && y > 0.34 && y < 0.56 ? 'dark' : 'paint'),
    (x, y) => (Math.abs(x) < 0.26 && y < 0.45 ? 'dark' : 'paint'),
  );

  // 座舱：泡泡形玻璃罩，车顶和立柱是车漆
  const cz = stations(-1.62, 1.0, 0.1);
  const roof = spline([[-1.62, 0.84], [-1.42, 1.06], [-0.95, 1.19], [-0.3, 1.22], [0.2, 1.18], [0.6, 1.03], [1.0, 0.78]]);
  const cw = spline([[-1.62, 0.62], [-1.25, 0.76], [-0.4, 0.81], [0.4, 0.8], [1.0, 0.64]]);
  const cabin = cz.map((z): P3[] => {
    const base = belt(z) + rise(z) - 0.05;
    const top = Math.max(base + 0.004, roof(z));
    const h = top - base;
    const wr = cw(z) - 0.2 * Math.min(1, h / 0.35);
    return fullRing(section({ w: wr, belt: base + h * 0.7, top, floor: base, sill: base, tuck: cw(z) - wr, crown: 2.2, sh: 0.1, bulge: 0.02 }, CABIN), z);
  });
  const [cc0, cc1] = centerSegs(CABIN, 1);
  kit.loft(
    (i, j) => {
      const kind = segKind(j, CABIN);
      if (kind === 'bottom') return null;
      const z = (cz[i]! + cz[i + 1]!) / 2;
      if (kind === 'side') return z < -1.3 || (z > -0.54 && z < -0.4) ? 'paint' : 'glass'; // C 柱、B 柱
      if (kind === 'shoulder') return 'paint';
      if (z > -1.2 && z < 0.3) return j >= cc0 && j <= cc1 ? 'accent' : 'paint';
      return 'glass';
    },
    cabin,
    0.7,
  );

  // 圆形大灯：金属灯圈 + 发光灯芯，略微外撇
  kit.mirrorX(() => {
    kit.with(at(0.6, 0.555, 1.7, 0, 0.42, 0), () => {
      kit.cyl('metal', 0.108, 0.108, 0.06, 18, [0, 0, 0], 'z');
      kit.cyl('head', 0.086, 0.086, 0.066, 18, [0, 0, 0.004], 'z');
    });
    // 后视镜
    kit.box('dark', [0.1, 0.025, 0.05], [0.84, 0.84, 0.66]);
    kit.box('accent', [0.13, 0.085, 0.09], [0.92, 0.875, 0.64], undefined, [0.75, 0.7, -0.02, 0]);
    // 侧裙氛围灯
    kit.box('glow', [0.02, 0.022, 1.3], [0.855, 0.165, -0.03]);
  });

  // 贯穿式尾灯
  const t0 = zs.findIndex((z) => z >= -1.79);
  const t1 = zs.findIndex((z) => z >= -1.72);
  kit.patchBoth('tail', body, t0, t1, BODY, ['side', 0.76], ['shoulder', 0.6], 0.006);

  // 鸭尾尾翼
  kit.box('paint', [1.34, 0.04, 0.26], [0, 0.925, -1.7], [0.3, 0, 0], [0.92, 0.5, 0, -0.06]);
  kit.mirrorX(() => kit.box('accent', [0.025, 0.07, 0.17], [0.67, 0.935, -1.71], [0.3, 0, 0]));

  // 前唇、后扩散器、排气管
  kit.box('dark', [1.5, 0.028, 0.22], [0, 0.168, 1.64], undefined, [0.9, 0.5, 0, -0.04]);
  kit.box('dark', [1.3, 0.11, 0.36], [0, 0.2, -1.62], undefined, [1, 0.7, 0, 0.05]);
  for (const x of [-0.45, -0.15, 0.15, 0.45]) kit.box('dark', [0.022, 0.1, 0.3], [x, 0.17, -1.66]);
  kit.cyl('metal', 0.058, 0.058, 0.16, 14, [0, 0.29, -1.79], 'z', true);
  kit.cyl('dark', 0.054, 0.054, 0.02, 14, [0, 0.29, -1.74], 'z');

  return {
    wheels: [
      [TRACK, R, AXLE_F],
      [-TRACK, R, AXLE_F],
      [TRACK, R, AXLE_R],
      [-TRACK, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.24, spokes: 5, style: 'thick' },
    exhausts: [[0, 0.29, -1.87]],
    glow: '#58c8ff',
    rimColor: 0xe8ecf2,
    width: 1.9,
    length: 3.6,
  };
};
