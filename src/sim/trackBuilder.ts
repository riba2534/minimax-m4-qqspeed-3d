import { angleDiff, clamp, lerp, mod, smoothstep } from '../core/math';
import type { TrackDef } from '../tracks/types';
import { Track, type ResolvedFeature } from './track';

export const DEFAULT_HALF_WIDTH = 8;
const TARGET_DS = 2;
const DENSE = 24;

/** AI 行车线与速度剖面的调参 */
export const LINE_TUNING = {
  /** 曲率 → 横向偏移的增益 */
  gain: 110,
  /** 离护栏至少留这么宽 */
  margin: 2.8,
  /** 弯前提前量（采样点） */
  look: 6,
  /** 过弯允许的横向加速度 m/s² */
  latAccel: 95,
  /** 进弯刹车减速度 m/s² */
  brake: 22,
};

interface P4 {
  x: number;
  y: number;
  z: number;
  hw: number;
}

function dist3(a: P4, b: P4): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** 向心 Catmull-Rom（alpha = 0.5），控制点间距不均也不会打结或过冲。 */
function catmullRom(p0: P4, p1: P4, p2: P4, p3: P4, u: number): { x: number; y: number; z: number } {
  const t0 = 0;
  const t1 = t0 + Math.max(Math.sqrt(dist3(p0, p1)), 1e-4);
  const t2 = t1 + Math.max(Math.sqrt(dist3(p1, p2)), 1e-4);
  const t3 = t2 + Math.max(Math.sqrt(dist3(p2, p3)), 1e-4);
  const t = lerp(t1, t2, u);
  const axis = (a: number, b: number, c: number, d: number): number => {
    const a1 = ((t1 - t) / (t1 - t0)) * a + ((t - t0) / (t1 - t0)) * b;
    const a2 = ((t2 - t) / (t2 - t1)) * b + ((t - t1) / (t2 - t1)) * c;
    const a3 = ((t3 - t) / (t3 - t2)) * c + ((t - t2) / (t3 - t2)) * d;
    const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
    const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
    return ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
  };
  return { x: axis(p0.x, p1.x, p2.x, p3.x), y: axis(p0.y, p1.y, p2.y, p3.y), z: axis(p0.z, p1.z, p2.z, p3.z) };
}

/** 环形数组的盒式平滑，跑两遍。 */
function smoothLoop(src: Float64Array, radius: number, passes = 2): Float64Array {
  const n = src.length;
  let a: Float64Array = Float64Array.from(src);
  let b: Float64Array = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += a[mod(i + k, n)]!;
      b[i] = sum / (radius * 2 + 1);
    }
    const t = a;
    a = b;
    b = t;
  }
  return a;
}

/** TrackDef → Track。纯函数，不依赖渲染。 */
export function buildTrack(def: TrackDef): Track {
  const N = def.points.length;
  if (N < 4) throw new Error(`赛道 ${def.id} 至少需要 4 个控制点`);
  const P: P4[] = def.points.map((p) => ({
    x: p.x,
    y: p.y ?? 0,
    z: p.z,
    hw: clamp(p.hw ?? DEFAULT_HALF_WIDTH, 4.5, 30),
  }));

  // 1. 稠密采样
  interface Dense extends P4 {
    cum: number;
  }
  const dense: Dense[] = [];
  let cum = 0;
  for (let i = 0; i < N; i++) {
    const p0 = P[mod(i - 1, N)]!;
    const p1 = P[i]!;
    const p2 = P[mod(i + 1, N)]!;
    const p3 = P[mod(i + 2, N)]!;
    for (let k = 0; k < DENSE; k++) {
      const u = k / DENSE;
      const c = catmullRom(p0, p1, p2, p3, u);
      const hw = lerp(p1.hw, p2.hw, smoothstep(0, 1, u));
      const prev = dense[dense.length - 1];
      if (prev) cum += Math.hypot(c.x - prev.x, c.y - prev.y, c.z - prev.z);
      dense.push({ x: c.x, y: c.y, z: c.z, hw, cum });
    }
  }
  const last = dense[dense.length - 1]!;
  const total = cum + Math.hypot(dense[0]!.x - last.x, dense[0]!.y - last.y, dense[0]!.z - last.z);
  const cpS: number[] = [];
  for (let i = 0; i < N; i++) cpS.push(dense[i * DENSE]!.cum);

  // 2. 等弧长重采样
  const n = Math.max(16, Math.round(total / TARGET_DS));
  const ds = total / n;
  dense.push({ ...dense[0]!, cum: total });
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pz = new Float64Array(n);
  const hw = new Float64Array(n);
  let k = 0;
  for (let j = 0; j < n; j++) {
    const target = j * ds;
    while (k < dense.length - 2 && dense[k + 1]!.cum <= target) k++;
    const a = dense[k]!;
    const b = dense[k + 1]!;
    const f = clamp((target - a.cum) / (b.cum - a.cum || 1), 0, 1);
    px[j] = lerp(a.x, b.x, f);
    py[j] = lerp(a.y, b.y, f);
    pz[j] = lerp(a.z, b.z, f);
    hw[j] = lerp(a.hw, b.hw, f);
  }

  // 3. 切向、右向、坡度
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  const rx = new Float64Array(n);
  const rz = new Float64Array(n);
  const slope = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const a = mod(j - 1, n);
    const b = mod(j + 1, n);
    const dx = px[b]! - px[a]!;
    const dz = pz[b]! - pz[a]!;
    const hl = Math.hypot(dx, dz) || 1;
    tx[j] = dx / hl;
    tz[j] = dz / hl;
    rx[j] = -tz[j]!;
    rz[j] = tx[j]!;
    slope[j] = (py[b]! - py[a]!) / hl;
  }

  // 4. 曲率（右弯为正）
  const rawCurv = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const a = mod(j - 1, n);
    const b = mod(j + 1, n);
    const ha = Math.atan2(tx[a]!, tz[a]!);
    const hb = Math.atan2(tx[b]!, tz[b]!);
    rawCurv[j] = -angleDiff(hb, ha) / (2 * ds);
  }
  const curv = smoothLoop(rawCurv, 2, 1);

  // 5. 特征
  const cpToS = (at: number): number => {
    const a = mod(at, N);
    const i = Math.floor(a);
    const f = a - i;
    const s0 = cpS[i]!;
    const s1 = i + 1 < N ? cpS[i + 1]! : total;
    return mod(s0 + (s1 - s0) * f, total);
  };
  const halfWidthAt = (s: number): number => {
    const u = s / ds;
    const i = Math.floor(u) % n;
    return lerp(hw[i]!, hw[(i + 1) % n]!, u - Math.floor(u));
  };
  const features: ResolvedFeature[] = def.features.map((f) => {
    const s = cpToS(f.at);
    switch (f.type) {
      case 'boost':
        return { type: 'boost', s, len: f.len ?? 14, d: f.d ?? 0, width: f.width ?? 5 };
      case 'ramp':
        return { type: 'ramp', s, len: f.len ?? 24, drop: f.drop ?? 5, height: f.height ?? 3.2 };
      case 'itemRow': {
        const count = Math.max(1, f.count ?? 4);
        const span = Math.max(0, 2 * halfWidthAt(s) - 4);
        const gap = count > 1 ? Math.min(4.2, span / (count - 1)) : 0;
        const boxes = Array.from({ length: count }, (_, i) => ({ s, d: (i - (count - 1) / 2) * gap }));
        return { type: 'itemRow', s, boxes };
      }
      case 'tunnel':
        return { type: 'tunnel', s0: s, s1: s + f.len };
      case 'scenery':
        return { type: 'scenery', s0: s, s1: s + f.len, kind: f.kind };
    }
  });
  features.sort((a, b) => sOf(a) - sOf(b));

  // 6. AI 行车线：弯道贴内侧，直道回中
  const wideCurv = smoothLoop(curv, 14, 2);
  let lineD: Float64Array = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const lim = Math.max(0, hw[j]! - LINE_TUNING.margin);
    lineD[j] = clamp(wideCurv[mod(j + LINE_TUNING.look, n)]! * LINE_TUNING.gain, -lim, lim);
  }
  lineD = smoothLoop(lineD, 8, 2);

  // 7. AI 速度剖面：弯道限速 + 刹车距离回推
  const lineV = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    lineV[j] = Math.min(220, Math.sqrt(LINE_TUNING.latAccel / Math.max(Math.abs(curv[j]!), 1e-5)));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 2 * n - 1; i >= 0; i--) {
      const j = i % n;
      const nx = (j + 1) % n;
      const lim = Math.sqrt(lineV[nx]! ** 2 + 2 * LINE_TUNING.brake * ds);
      if (lineV[j]! > lim) lineV[j] = lim;
    }
  }

  return new Track({ length: total, n, px, py, pz, tx, tz, rx, rz, hw, slope, curv, lineD, lineV, cpS, features });
}

function sOf(f: ResolvedFeature): number {
  return f.type === 'tunnel' || f.type === 'scenery' ? f.s0 : f.s;
}

// ---------------------------------------------------------------- 体检

export interface TrackIssue {
  level: 'error' | 'warn';
  message: string;
}

export interface TrackReport {
  id: string;
  length: number;
  minRadius: number;
  minRadiusAt: number;
  maxSlope: number;
  maxAbsCurv: number;
  halfWidth: { min: number; max: number };
  startStraight: number;
  estLap: number;
  elevation: { min: number; max: number };
  issues: TrackIssue[];
}

/** 赛道体检：长度、弯道半径、坡度、自相交、起点直道、预计圈速。 */
export function analyzeTrack(track: Track, id = ''): TrackReport {
  const { n, ds } = track;
  const issues: TrackIssue[] = [];

  let minRadius = Infinity;
  let minRadiusAt = 0;
  let maxSlope = 0;
  let maxAbsCurv = 0;
  let hwMin = Infinity;
  let hwMax = 0;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = Math.abs(track.curv[i]!);
    if (c > maxAbsCurv) maxAbsCurv = c;
    if (c > 1e-6 && 1 / c < minRadius) {
      minRadius = 1 / c;
      minRadiusAt = track.sToCp(i * ds);
    }
    maxSlope = Math.max(maxSlope, Math.abs(track.slope[i]!));
    hwMin = Math.min(hwMin, track.hw[i]!);
    hwMax = Math.max(hwMax, track.hw[i]!);
    yMin = Math.min(yMin, track.py[i]!);
    yMax = Math.max(yMax, track.py[i]!);
  }

  // 起点直道：从 s = L - 200 到 s = 150 曲率都很小
  let startStraight = 0;
  for (let back = 0; back < 400; back++) {
    if (Math.abs(track.curv[mod(-back, n)]!) > 1 / 250) break;
    startStraight += ds;
  }
  for (let fwd = 0; fwd < 400; fwd++) {
    if (Math.abs(track.curv[mod(fwd, n)]!) > 1 / 250) break;
    startStraight += ds;
  }

  // 自相交：沿赛道相距 150 m 以上、水平距离很近、高差却不够的两段
  const step = 2;
  const gap = Math.ceil(150 / ds);
  const conflicts: string[] = [];
  for (let i = 0; i < n; i += step) {
    for (let j = i + gap; j < n; j += step) {
      if (n - j + i < gap) continue;
      const dx = track.px[i]! - track.px[j]!;
      const dz = track.pz[i]! - track.pz[j]!;
      const reach = track.hw[i]! + track.hw[j]! + 3;
      if (dx * dx + dz * dz > reach * reach) continue;
      const dy = Math.abs(track.py[i]! - track.py[j]!);
      if (dy < 7.5) {
        conflicts.push(`cp ${track.sToCp(i * ds).toFixed(1)} ↔ cp ${track.sToCp(j * ds).toFixed(1)}（水平距离 ${Math.hypot(dx, dz).toFixed(1)} m，高差 ${dy.toFixed(1)} m）`);
      }
    }
  }

  // 预计圈速：按 AI 速度剖面积分
  let t = 0;
  for (let i = 0; i < n; i++) t += ds / Math.min(track.lineV[i]!, 60);

  if (track.length < 1400) issues.push({ level: 'warn', message: `赛道偏短：${track.length.toFixed(0)} m，建议 1600–3600 m` });
  if (track.length > 4200) issues.push({ level: 'warn', message: `赛道偏长：${track.length.toFixed(0)} m，建议 1600–3600 m` });
  if (minRadius < 14) issues.push({ level: 'error', message: `最小弯道半径 ${minRadius.toFixed(1)} m（cp ${minRadiusAt.toFixed(1)}），小于 14 m，漂移也过不去` });
  else if (minRadius < 20) issues.push({ level: 'warn', message: `最小弯道半径 ${minRadius.toFixed(1)} m（cp ${minRadiusAt.toFixed(1)}），低于 20 m，很急` });
  if (maxSlope > 0.14) issues.push({ level: 'warn', message: `最大坡度 ${(maxSlope * 100).toFixed(1)}%，超过 14%` });
  if (startStraight < 180) issues.push({ level: 'warn', message: `起点前后直道只有 ${startStraight.toFixed(0)} m，建议 ≥ 200 m 放发车格` });
  if (conflicts.length) {
    const uniq = [...new Set(conflicts)].slice(0, 6);
    issues.push({ level: 'error', message: `赛道自相交或贴得太近（高差需 ≥ 7.5 m）：\n    ${uniq.join('\n    ')}` });
  }
  for (const f of track.features) {
    if (f.type === 'boost') {
      const hw = track.halfWidthAt(f.s + f.len / 2);
      if (Math.abs(f.d) + f.width / 2 > hw) issues.push({ level: 'error', message: `加速带 s=${f.s.toFixed(0)} 超出路面` });
    }
    if (f.type === 'ramp') {
      const k = Math.abs(track.curv[Math.floor((f.s + f.len / 2) / ds) % n]!);
      if (k > 1 / 120) issues.push({ level: 'warn', message: `飞坡 s=${f.s.toFixed(0)} 在弯道里，起跳方向会偏` });
    }
  }

  return {
    id,
    length: track.length,
    minRadius: minRadius === Infinity ? 0 : minRadius,
    minRadiusAt,
    maxSlope,
    maxAbsCurv,
    halfWidth: { min: hwMin, max: hwMax },
    startStraight,
    estLap: t,
    elevation: { min: yMin, max: yMax },
    issues,
  };
}
