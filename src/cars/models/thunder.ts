import * as THREE from 'three';
import { centerSegs, fullRing, halfSegIndex, section, segKind, spline, stations, type P3, type Shape } from './kit';
import type { CarBuilder } from './types';

const BODY: Shape = { side: 3, shoulder: 3, top: 4 };
const R = 0.36;
const AXLE_F = 1.42;
const AXLE_R = -1.38;
const TRACK_F = 0.83;
const TRACK_R = 0.8;
const SIDE_PLANE = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
const FLAT = new THREE.Matrix4().makeRotationX(Math.PI / 2);

/** 两点之间的一根悬挂连杆 */
function arm(kit: Parameters<CarBuilder>[0], a: P3, b: P3, thick = 0.022): void {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  kit.box('dark', [Math.hypot(dx, dz), thick, thick * 1.8], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [0, Math.atan2(-dz, dx), 0]);
}

/** 雷鸣：均衡的标准方程式赛车。窄长单体壳、开放车轮、前后定风翼、侧箱、车手头盔和 Halo。 */
export const thunder: CarBuilder = (kit) => {
  const w = spline([[-2.0, 0.1], [-1.5, 0.2], [-0.9, 0.3], [-0.3, 0.36], [0.5, 0.34], [1.2, 0.22], [1.75, 0.14], [2.05, 0.07]]);
  const top = spline([[-2.0, 0.4], [-1.4, 0.5], [-0.8, 0.72], [-0.3, 0.96], [-0.12, 0.97], [0.1, 0.72], [0.5, 0.6], [1.2, 0.46], [1.75, 0.34], [2.05, 0.26]]);

  const zs = stations(-2.0, 2.05, 0.12, [{ from: -0.4, to: 0.2, step: 0.05 }]);
  const body = zs.map((z): P3[] => {
    const t = top(z);
    return fullRing(section({ w: w(z), belt: t * 0.72, top: t, floor: 0.13, sill: 0.13, tuck: 0.03, crown: 2, sh: 0.08, bulge: 0.02 }, BODY), z);
  });
  const [bc0, bc1] = centerSegs(BODY, 1);
  kit.loft(
    (i, j) => {
      const kind = segKind(j, BODY);
      if (kind === 'bottom') return 'dark';
      const z = (zs[i]! + zs[i + 1]!) / 2;
      if (z > -0.08 && z < 0.08 && kind === 'top') return 'dark'; // 引擎进气口
      if (z > -0.02 && z < 0.5 && kind !== 'side') return 'dark'; // 座舱开口
      if (j >= bc0 && j <= bc1 && z > 0.55) return 'accent'; // 车鼻条纹
      if (halfSegIndex(j, BODY) === 1 && kind === 'side') return 'dark';
      return 'paint';
    },
    body,
    0.65,
    'dark',
    'dark',
  );

  // 底板
  kit.with(new THREE.Matrix4().makeTranslation(0, 0.115, 0), () =>
    kit.with(FLAT, () =>
      kit.extrude(
        'dark',
        [
          [-0.3, 1.25],
          [0.3, 1.25],
          [0.78, 0.7],
          [0.78, -0.95],
          [0.6, -1.75],
          [-0.6, -1.75],
          [-0.78, -0.95],
          [-0.78, 0.7],
        ],
        0.03,
      ),
    ),
  );

  // 侧箱：前端宽、后端收成可乐瓶形，给后轮让位
  const pz = stations(-1.5, 0.55, 0.16);
  const xo = spline([[-1.5, 0.3], [-1.0, 0.56], [-0.6, 0.7], [0, 0.76], [0.55, 0.72]]);
  const yt = spline([[-1.5, 0.3], [-0.6, 0.46], [0, 0.52], [0.55, 0.5]]);
  kit.mirrorX(() => {
    const rings = pz.map((z): P3[] => {
      const xi = w(z) - 0.03;
      const x = xo(z);
      const y = yt(z);
      return [
        [xi, 0.14, z],
        [x - 0.03, 0.14, z],
        [x, 0.2, z],
        [x, y - 0.06, z],
        [x - 0.06, y, z],
        [xi, y, z],
      ];
    });
    kit.loft('paint', rings, 0.5, 'paint', 'dark');
    kit.box('dark', [0.14, 0.2, 0.44], [0.66, 0.3, 0.78], [0, -0.12, 0]); // 导流板
    // 后视镜
    kit.box('dark', [0.16, 0.02, 0.04], [0.44, 0.62, 0.5]);
    kit.box('accent', [0.1, 0.06, 0.05], [0.54, 0.64, 0.5]);
    // 悬挂：上下各一组叉臂
    for (const [az, track, xb] of [
      [AXLE_F, TRACK_F, 0.2],
      [AXLE_R, TRACK_R, 0.22],
    ] as const) {
      const xw = track - 0.17;
      for (const y of [0.24, 0.5]) {
        arm(kit, [xb, y, az + 0.3], [xw, y, az + 0.05]);
        arm(kit, [xb, y, az - 0.32], [xw, y, az - 0.05]);
      }
      arm(kit, [xb, 0.52, az + 0.1], [xw, 0.26, az], 0.018);
    }
    // 前翼端板和襟翼
    kit.box('paint', [0.028, 0.2, 0.5], [0.93, 0.24, 1.8]);
    kit.box('accent', [0.62, 0.022, 0.2], [0.56, 0.25, 1.76], [0.3, 0, 0]);
    kit.box('accent', [0.5, 0.02, 0.16], [0.6, 0.31, 1.66], [0.42, 0, 0]);
    kit.box('dark', [0.03, 0.12, 0.16], [0.12, 0.22, 1.86]);
    // 后翼端板
    kit.box('paint', [0.028, 0.52, 0.56], [0.51, 0.76, -1.9]);
  });

  // 前翼主翼片、后翼、尾梁
  kit.box('paint', [1.84, 0.028, 0.4], [0, 0.17, 1.83], undefined, [1, 0.7, 0, -0.06]);
  kit.box('paint', [1.0, 0.03, 0.34], [0, 0.9, -1.9], [0.12, 0, 0]);
  kit.box('accent', [1.0, 0.022, 0.18], [0, 0.99, -2.03], [0.4, 0, 0]);
  kit.box('dark', [0.96, 0.022, 0.18], [0, 0.52, -1.92], [0.2, 0, 0]);
  kit.box('dark', [0.05, 0.5, 0.22], [0, 0.66, -1.84], [0.15, 0, 0]);
  kit.box('dark', [0.16, 0.14, 0.3], [0, 0.36, -1.95]);
  kit.box('tail', [0.07, 0.1, 0.02], [0, 0.36, -2.11]);
  kit.pipe('metal', 'dark', 0.06, 0.06, 0.22, 12, [0, 0.5, -1.98]);
  kit.with(SIDE_PLANE, () => kit.extrude('paint', [[-0.45, 0.9], [-1.5, 0.56], [-0.5, 0.7]], 0.02));
  kit.box('accent', [0.05, 0.05, 0.14], [0, 1.0, -0.2]);

  // 车手头盔和面罩
  const helmet = new THREE.SphereGeometry(0.15, 14, 10);
  kit.with(new THREE.Matrix4().makeTranslation(0, 0.72, 0.12), () => kit.add('accent', helmet, 0.9));
  helmet.dispose();
  const visor = new THREE.SphereGeometry(0.154, 12, 4, Math.PI / 2 - 1.0, 2.0, 1.05, 0.6);
  kit.with(new THREE.Matrix4().makeTranslation(0, 0.72, 0.12), () => kit.add('glass', visor, 0.9));
  visor.dispose();

  // Halo
  kit.tube(
    'dark',
    [
      [-0.3, 0.62, -0.15],
      [-0.29, 0.76, 0.3],
      [-0.17, 0.8, 0.62],
      [0, 0.81, 0.7],
      [0.17, 0.8, 0.62],
      [0.29, 0.76, 0.3],
      [0.3, 0.62, -0.15],
    ],
    0.028,
    6,
    24,
  );
  kit.box('dark', [0.035, 0.2, 0.05], [0, 0.71, 0.72], [0.35, 0, 0]);
  // 侧箱下沿的氛围灯
  kit.mirrorX(() => kit.box('glow', [0.02, 0.02, 1.5], [0.76, 0.125, -0.2]));

  return {
    wheels: [
      [TRACK_F, R, AXLE_F],
      [-TRACK_F, R, AXLE_F],
      [TRACK_R, R, AXLE_R],
      [-TRACK_R, R, AXLE_R],
    ],
    wheel: { radius: R, width: 0.3, spokes: 16, style: 'fan' },
    rearWheel: { radius: R, width: 0.38, spokes: 10, style: 'thin' },
    exhausts: [[0, 0.5, -2.1]],
    glow: '#4da3ff',
    rimColor: 0x2a2d34,
    paintMetalness: 0.25,
    paintRoughness: 0.3,
    width: 2.0,
    length: 4.2,
  };
};
