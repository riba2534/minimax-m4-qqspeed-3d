import { DEG } from '../../core/math';
import type { TrackPoint } from '../types';

/**
 * 赛道布局：用「直道 + 弯」的路段表生成控制点。
 * 坐标：x 向右、z 向下（俯视图方向），航向角 φ 的方向向量是 (cos φ, sin φ)，右转 φ 增大。
 * 起点线在 (0, 0)，出发方向 +x。
 */
export type Segment =
  | {
      kind: 'straight';
      name: string;
      /** 长度；给了 toX / toZ 时由终点坐标反推，保证环线闭合 */
      len?: number;
      toX?: number;
      toZ?: number;
      /** 这段直道终点处的路面高度 */
      y?: number;
      hw?: number;
    }
  | { kind: 'left' | 'right'; name: string; radius: number; angle: number };

/**
 * 路段表。每段的半径 / 角度 / 长度都是设计值：
 *
 *   起点直道 → 右 90° → 右 90°（进入南环）→ 飞坡直道 → 上坡 → 高架右 90°
 *   → 高架跨过起点直道 → 下坡 → 左 90° → 隧道 → 左 90° → S 弯（左-右-左）
 *   → 右 90° → 左 90° → 左 90° → 左 90° → 右 90° 回到起点直道
 *
 * 南环是右转 270°，西北环是左转 270°，整体是 8 字形，交叉点在高架跨过起点直道处。
 */
export const SEGMENTS: Segment[] = [
  { kind: 'straight', name: 'main', len: 246, hw: 8.5 },
  { kind: 'right', name: 'c1', radius: 30, angle: 90 },
  { kind: 'straight', name: 'south1', len: 110 },
  { kind: 'right', name: 'c2', radius: 30, angle: 90 },
  { kind: 'straight', name: 'west1', len: 200 },
  { kind: 'straight', name: 'climb', len: 150, y: 10 },
  { kind: 'right', name: 'c3', radius: 35, angle: 90 },
  { kind: 'straight', name: 'over', len: 165 },
  { kind: 'straight', name: 'descend', len: 140, y: 0 },
  { kind: 'left', name: 'c4', radius: 30, angle: 90 },
  { kind: 'straight', name: 'tunnelIn', len: 40, hw: 7.5 },
  { kind: 'straight', name: 'tunnel', len: 220, hw: 7.5 },
  { kind: 'left', name: 'c5', radius: 30, angle: 90 },
  { kind: 'straight', name: 'south2', len: 60, hw: 7.5 },
  { kind: 'left', name: 's1', radius: 32, angle: 55 },
  { kind: 'right', name: 's2', radius: 32, angle: 110 },
  { kind: 'left', name: 's3', radius: 32, angle: 55 },
  { kind: 'straight', name: 'south3', len: 60 },
  { kind: 'right', name: 'c6', radius: 28, angle: 90 },
  { kind: 'straight', name: 'west2', len: 70 },
  { kind: 'left', name: 'c7', radius: 28, angle: 90 },
  { kind: 'straight', name: 'south4', len: 60 },
  { kind: 'left', name: 'c8', radius: 30, angle: 90 },
  { kind: 'straight', name: 'east1', len: 235 },
  { kind: 'left', name: 'c9', radius: 30, angle: 90 },
  { kind: 'straight', name: 'north1', toZ: 32 },
  { kind: 'right', name: 'c10', radius: 32, angle: 90 },
  { kind: 'straight', name: 'final', toX: 0, hw: 8.5 },
];

export interface Layout {
  points: TrackPoint[];
  /** 路段名 + 段内比例（0..1）→ 控制点参数 at */
  at(name: string, u: number): number;
  /** 环线闭合误差（米），设计为 0 */
  closureError: number;
}

export function buildLayout(segments: Segment[]): Layout {
  const points: TrackPoint[] = [];
  const ranges = new Map<string, [number, number]>();
  let x = 0;
  let z = 0;
  let phi = 0;
  let y = 0;
  let hw = 8;
  points.push({ x, z, y, hw });

  segments.forEach((seg, si) => {
    const start = points.length - 1;
    const last = si === segments.length - 1;
    if (seg.kind === 'straight') {
      const dx = Math.cos(phi);
      const dz = Math.sin(phi);
      let len = seg.len ?? 0;
      if (seg.toX !== undefined) len = (seg.toX - x) / dx;
      if (seg.toZ !== undefined) len = (seg.toZ - z) / dz;
      if (!(len > 20)) throw new Error(`路段 ${seg.name} 的长度 ${len.toFixed(1)} m 不合理`);
      const y0 = y;
      const y1 = seg.y ?? y0;
      if (y1 !== y0) {
        // 坡道：两头各 20% 二次缓入缓出，中段匀速。控制点取在缓动段的两端，
        // 样条在坡顶 / 坡底的曲率小，高速冲顶不会腾空。
        const a = 0.2;
        const ease = (u: number): number =>
          u < a ? (u * u) / (2 * a * (1 - a)) : u > 1 - a ? 1 - ((1 - u) * (1 - u)) / (2 * a * (1 - a)) : (u - a / 2) / (1 - a);
        for (const u of [0.1, 0.2, 0.5, 0.8, 0.9, 1]) {
          points.push({ x: x + dx * len * u, z: z + dz * len * u, y: y0 + (y1 - y0) * ease(u), hw: seg.hw ?? hw });
        }
        ranges.set(seg.name, [start, start + 6]);
      } else {
        const n = Math.max(1, Math.round(len / 70));
        for (let k = 1; k <= n; k++) {
          if (last && k === n) break; // 终点就是 points[0]
          const u = k / n;
          points.push({ x: x + dx * len * u, z: z + dz * len * u, y: y0, hw: seg.hw ?? hw });
        }
        ranges.set(seg.name, [start, start + n]);
      }
      x += dx * len;
      z += dz * len;
      y = y1;
      hw = seg.hw ?? hw;
    } else {
      const dir = seg.kind === 'right' ? 1 : -1;
      // 每 22.5° 一个控制点：向心样条在等弦长的内点上切向正好是圆弧切向，弯才不会「尖」
      const n = Math.max(3, Math.round(seg.angle / 22.5));
      const a = seg.angle * DEG * dir;
      const cx = x - Math.sin(phi) * seg.radius * dir;
      const cz = z + Math.cos(phi) * seg.radius * dir;
      for (let k = 1; k <= n; k++) {
        const ang = phi + (a * k) / n;
        x = cx + seg.radius * dir * Math.sin(ang);
        z = cz - seg.radius * dir * Math.cos(ang);
        points.push({ x, z, y, hw });
      }
      phi += a;
      ranges.set(seg.name, [start, start + n]);
    }
  });

  return {
    points,
    at(name, u) {
      const r = ranges.get(name);
      if (!r) throw new Error(`没有路段 ${name}`);
      return r[0] + (r[1] - r[0]) * u;
    },
    closureError: Math.hypot(x, z),
  };
}
