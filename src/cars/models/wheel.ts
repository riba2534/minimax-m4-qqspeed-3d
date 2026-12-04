import * as THREE from 'three';
import { Kit, type P3 } from './kit';
import type { WheelStyle } from './types';

const SEG = 28;
/** 轮子先按「轮轴 = z、外侧 = +z」建模，再转 90° 让外侧朝 +x（车的左侧） */
const ROT = new THREE.Matrix4().makeRotationY(Math.PI / 2);

/**
 * 一个车轮的几何体，按材质分桶：tire（轮胎 + 轮辋内筒 + 背板）、rim（轮缘、轮辐、轮毂、刹车盘）、
 * glow（可选的轮辋灯带）。轮心在原点。
 */
export function buildWheel(s: WheelStyle): Map<string, THREE.BufferGeometry> {
  const kit = new Kit();
  const R = s.radius;
  const hw = s.width / 2;
  const Rr = R * (s.rim ?? 0.64);
  const sw = R - Rr;
  const k = R / 0.36;

  const ring = (r: number, h: number): P3[] =>
    Array.from({ length: SEG }, (_, i): P3 => {
      const a = (i / SEG) * Math.PI * 2;
      return [r * Math.cos(a), r * Math.sin(a), h];
    });

  /** 一根轮辐：从半径 r0 到 r1，根部半宽 w0、端部半宽 w1，端部相对根部偏转 skew 弧度 */
  const spoke = (a: number, r0: number, r1: number, w0: number, w1: number, skew: number, zi: number, zo: number): void => {
    const c0 = [Math.cos(a), Math.sin(a)];
    const t0 = [-c0[1]!, c0[0]!];
    const c1 = [Math.cos(a + skew), Math.sin(a + skew)];
    const t1 = [-c1[1]!, c1[0]!];
    const P = (c: number[], t: number[], r: number, w: number, z: number): P3 => [c[0]! * r + t[0]! * w, c[1]! * r + t[1]! * w, z];
    kit.hexa('rim', [
      P(c0, t0, r0, -w0, zi),
      P(c1, t1, r1, -w1, zo),
      P(c1, t1, r1, w1, zo),
      P(c0, t0, r0, w0, zi),
      P(c0, t0, r0, -w0, zi + 0.4 * hw),
      P(c1, t1, r1, -w1, zo + 0.33 * hw),
      P(c1, t1, r1, w1, zo + 0.33 * hw),
      P(c0, t0, r0, w0, zi + 0.4 * hw),
    ]);
  };

  kit.with(ROT, () => {
    // 轮胎截面 [轴向位置, 半径]：从内侧胎圈绕过胎面到外侧胎圈，胎面中间一道排水沟
    const g = R * 0.04;
    const profile: [number, number][] = [
      [-hw * 0.84, Rr],
      [-hw, Rr + sw * 0.5],
      [-hw * 0.95, R - R * 0.075],
      [-hw * 0.72, R - R * 0.012],
      [-hw * 0.13, R],
      [0, R - g],
      [hw * 0.13, R],
      [hw * 0.72, R - R * 0.012],
      [hw * 0.95, R - R * 0.075],
      [hw, Rr + sw * 0.5],
      [hw * 0.84, Rr],
    ];
    kit.loft('tire', profile.map(([h, r]) => ring(r, h)), 0.9);
    // 轮辋内筒（法线朝内）和背板
    kit.loft('tire', [ring(Rr * 0.97, hw * 0.84), ring(Rr * 0.9, hw * 0.5), ring(Rr * 0.9, -hw * 0.6)], 0.9);
    kit.cap('tire', ring(Rr * 0.9, -hw * 0.6), 1, 1);
    // 轮缘
    kit.loft('rim', [ring(Rr * 1.01, hw * 0.84), ring(Rr, hw * 0.9), ring(Rr * 0.93, hw * 0.9), ring(Rr * 0.9, hw * 0.62)], 0.5);
    // 刹车盘
    kit.loft('rim', [ring(Rr * 0.74, hw * 0.12), ring(0.06 * k, hw * 0.12)], 0.9);

    const n = s.spokes;
    const r1 = Rr * 0.925;
    const zi = hw * 0.35;
    const zo = hw * 0.55;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.PI / 2;
      switch (s.style) {
        case 'thick':
          spoke(a, 0.05 * k, r1, 0.05 * k, 0.036 * k, 0, zi, zo);
          break;
        case 'thin':
          spoke(a, 0.05 * k, r1, 0.017 * k, 0.012 * k, 0, zi, zo);
          break;
        case 'turbine':
          spoke(a, 0.05 * k, r1, 0.03 * k, 0.05 * k, 0.42, zi, zo);
          break;
        case 'split':
          spoke(a - 0.17, 0.065 * k, r1, 0.016 * k, 0.012 * k, -0.1, zi, zo);
          spoke(a + 0.17, 0.065 * k, r1, 0.016 * k, 0.012 * k, 0.1, zi, zo);
          break;
        case 'block':
          spoke(a, 0.06 * k, r1, 0.062 * k, 0.058 * k, 0, hw * 0.28, hw * 0.5);
          break;
        case 'fan':
          spoke(a, 0.085 * k, r1, 0.007 * k, 0.007 * k, 0, hw * 0.84, hw * 0.86);
          break;
      }
    }
    if (s.style === 'fan') kit.loft('rim', [ring(r1, hw * 0.84), ring(0.08 * k, hw * 0.88)], 0.9);

    // 轮毂和中心锁
    kit.cyl('rim', 0.07 * k, 0.058 * k, hw * 0.6, 12, [0, 0, hw * 0.57], 'z');
    kit.cyl('rim', 0.03 * k, 0.024 * k, hw * 0.1, 6, [0, 0, hw * 0.9], 'z');
    if (s.glowRing) kit.loft('glow', [ring(Rr * 0.995, hw * 0.905), ring(Rr * 0.94, hw * 0.905)], 0.9);
  });
  return kit.geometries();
}
