import * as THREE from 'three';
import { arch, clamp, fullRing, halfSegIndex, section, segKind, shrink, spline, stations, type P3, type Shape } from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 3, shoulder: 3, top: 7 };
const CABIN: Shape = { side: 3, shoulder: 3, top: 5 };
const R = 0.35;
const AXLE_F = 1.35;
const AXLE_R = -1.35;
const TRACK = 0.82;
const ZR = -2.08;
const ZF = 2.07;
/** 轮廓在 (z, y) 平面内的薄板（鲨鱼鳍、端板） */
const SIDE_PLANE = new THREE.Matrix4().makeRotationY(-Math.PI / 2);

/** 流萤：低矮的原型车。车鼻和车尾各有一对隆起的轮罩，中间是下沉的导流槽，水滴形座舱，鲨鱼鳍贯通到车尾。 */
export const firefly: CarBuilder = (kit) => {
  const w = spline([[-2.1, 0.82], [-1.7, 0.96], [-1.35, 1.0], [-0.7, 0.95], [0.4, 0.93], [1.35, 1.0], [1.8, 0.9], [2.1, 0.66]]);
  const belt = spline([[-2.1, 0.56], [-1.8, 0.7], [-1.35, 0.8], [-0.95, 0.66], [-0.4, 0.52], [0.5, 0.5], [0.95, 0.64], [1.35, 0.78], [1.75, 0.6], [2.1, 0.36]]);
  const top = spline([[-2.1, 0.52], [-1.35, 0.6], [-0.4, 0.54], [0.6, 0.5], [1.35, 0.44], [1.9, 0.36], [2.1, 0.3]]);
  const floor = spline([[-2.1, 0.24], [-1.8, 0.15], [1.8, 0.14], [2.1, 0.2]]);
  const nose = (z: number): number => Math.pow(1 - Math.pow(clamp((z - 1.72) / 0.38, 0, 1), 2), 1 / 2);
  const tail = (z: number): number => Math.pow(1 - Math.pow(clamp((-1.92 - z) / 0.18, 0, 1), 3), 1 / 3);

  const zs = stations(ZR, ZF, 0.14, [
    { from: AXLE_R - 0.46, to: AXLE_R + 0.46, step: 0.045 },
    { from: AXLE_F - 0.46, to: AXLE_F + 0.46, step: 0.045 },
    { from: -2.08, to: -1.9, step: 0.04 },
    { from: 1.72, to: 2.07, step: 0.05 },
  ]);
  const body = zs.map((z): P3[] => {
    const sill = Math.max(0.19, arch(z, AXLE_F, R, 0.41, 0), arch(z, AXLE_R, R, 0.41, 0));
    const b = belt(z);
    const t = top(z);
    const ex = Math.max(1e-4, w(z) - 0.1);
    // 顶面：两侧轮罩隆起、中间下沉
    const topFn = (x: number): number => t + (b + 0.06 - t) * Math.exp(-Math.pow((1 - x / ex) / 0.34, 2));
    let half = section({ w: w(z), belt: b, top: t, floor: floor(z), sill, tuck: 0.07, crown: 2, sh: 0.1, bulge: 0.03, topFn }, BODY);
    const s = Math.min(nose(z), tail(z));
    if (s < 1) half = shrink(half, 0.32, s);
    return fullRing(half, z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      const k = halfSegIndex(j, BODY);
      if (kind === 'side' && k === 1 && z > -0.92 && z < 0.92) return 'dark'; // 侧裙
      if (kind === 'side' && k >= 2 && z > -0.95 && z < -0.5) return 'dark'; // 侧箱进气口
      return 'paint';
    },
    body,
    0.65,
    () => 'dark',
    (x, y) => (y < 0.4 || Math.abs(x) > 0.5 ? 'dark' : 'paint'),
  );

  // 轮罩前端的大灯、尾端的尾灯
  const h0 = zs.findIndex((z) => z >= 1.76);
  const h1 = zs.findIndex((z) => z >= 1.92);
  kit.patchBoth('head', body, h0, h1, BODY, ['shoulder', 0.4], ['top', 0.2], 0.006);
  const t0 = zs.findIndex((z) => z >= -2.08);
  const t1 = zs.findIndex((z) => z >= -1.95);
  kit.patchBoth('tail', body, t0, t1, BODY, ['shoulder', 0.2], ['top', 0.3], 0.006);

  // 水滴形座舱：前半是玻璃罩，后半连同发动机罩是车漆
  const cz = stations(-0.95, 1.05, 0.1);
  const roof = spline([[-0.95, 0.56], [-0.6, 0.8], [-0.2, 0.96], [0.15, 0.98], [0.5, 0.86], [0.8, 0.68], [1.05, 0.5]]);
  const cw = spline([[-0.95, 0.2], [-0.5, 0.44], [0, 0.55], [0.5, 0.5], [1.05, 0.3]]);
  const cabin = cz.map((z): P3[] => {
    const base = top(z) - 0.04;
    const t = Math.max(base + 0.004, roof(z));
    const h = t - base;
    const wr = cw(z) - 0.16 * Math.min(1, h / 0.35);
    return fullRing(section({ w: wr, belt: base + h * 0.62, top: t, floor: base, sill: base, tuck: cw(z) - wr, crown: 2, sh: 0.12, bulge: 0.03 }, CABIN), z);
  });
  kit.loft(
    (i, j) => {
      const kind = segKind(j, CABIN);
      if (kind === 'bottom') return null;
      const z = (cz[i]! + cz[i + 1]!) / 2;
      if (kind === 'side') return 'glass';
      if (kind === 'shoulder') return 'paint';
      return z > 0.28 ? 'glass' : 'paint';
    },
    cabin,
    0.7,
  );

  // 鲨鱼鳍：从座舱尾部一路压到车尾，上沿一条灯带
  kit.with(SIDE_PLANE, () => {
    kit.extrude('paint', [[-0.5, 0.6], [-0.72, 0.985], [-1.92, 0.93], [-2.04, 0.6]], 0.036);
    kit.extrude('glow', [[-0.74, 0.99], [-1.9, 0.936], [-1.9, 0.952], [-0.74, 1.006]], 0.044);
  });

  // 尾翼：架在两个后轮罩之间
  kit.box('paint', [1.96, 0.035, 0.4], [0, 0.95, -1.93], [0.1, 0, 0], [0.98, 0.8, 0, -0.03]);
  kit.mirrorX(() => {
    kit.with(SIDE_PLANE, () => kit.extrude('paint', [[-1.62, 0.86], [-1.66, 1.02], [-2.12, 1.0], [-2.16, 0.7], [-1.9, 0.62]], 0.03));
    kit.box('dark', [0.05, 0.36, 0.2], [0.5, 0.78, -1.86], [0.15, 0, 0]);
    // 后视镜
    kit.box('dark', [0.14, 0.05, 0.04], [0.8, 0.7, 0.52]);
    // 侧裙氛围灯
    kit.box('glow', [0.018, 0.02, 1.5], [0.925, 0.14, 0]);
    // 中置双出排气
    kit.cyl('metal', 0.055, 0.055, 0.16, 12, [0.13, 0.47, -2.06], 'z', true);
    kit.cyl('dark', 0.05, 0.05, 0.02, 12, [0.13, 0.47, -2.0], 'z');
  });

  // 前唇、后扩散器
  kit.box('dark', [1.84, 0.022, 0.44], [0, 0.105, 1.84], undefined, [0.94, 0.6, 0, -0.05]);
  kit.box('dark', [1.5, 0.1, 0.42], [0, 0.19, -1.84], undefined, [1, 0.7, 0, 0.04]);
  for (const x of [-0.5, -0.17, 0.17, 0.5]) kit.box('dark', [0.02, 0.11, 0.34], [x, 0.165, -1.88]);

  return {
    wheels: [
      [TRACK, R, AXLE_F],
      [-TRACK, R, AXLE_F],
      [TRACK, R, AXLE_R],
      [-TRACK, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.3, spokes: 12, style: 'turbine', rim: 0.68 },
    rearWheel: { radius: R, width: 0.33, spokes: 12, style: 'turbine', rim: 0.68 },
    exhausts: [
      [0.13, 0.47, -2.15],
      [-0.13, 0.47, -2.15],
    ],
    glow: '#b8ff3c',
    rimColor: 0x25282e,
    width: 2.0,
    length: 4.2,
  };
};
