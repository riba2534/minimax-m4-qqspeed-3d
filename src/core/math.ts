/** 通用数学工具。约定：角度用弧度，长度用米，时间用秒。 */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function invLerp(a: number, b: number, v: number): number {
  return a === b ? 0 : (v - a) / (b - a);
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp(invLerp(e0, e1, x), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 与帧率无关的指数平滑：lambda 越大跟得越紧。 */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** 以固定速率逼近目标值。 */
export function moveToward(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

/** 正余数，结果落在 [0, n)。 */
export function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** 把角度折到 (-PI, PI]。 */
export function wrapAngle(a: number): number {
  a = mod(a + Math.PI, TAU) - Math.PI;
  return a === -Math.PI ? Math.PI : a;
}

/** 从 b 到 a 的最短有符号角差。 */
export function angleDiff(a: number, b: number): number {
  return wrapAngle(a - b);
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDiff(b, a) * t;
}

export function remap(v: number, a: number, b: number, c: number, d: number): number {
  return lerp(c, d, clamp(invLerp(a, b, v), 0, 1));
}

/**
 * 朝向约定（全项目统一）：
 *   forward = (sin h, cos h)  （x, z 分量）
 *   right   = (-cos h, sin h)
 *   h 增大 = 向左转，h 减小 = 向右转。
 */
export function fwdX(h: number): number {
  return Math.sin(h);
}
export function fwdZ(h: number): number {
  return Math.cos(h);
}
export function rightX(h: number): number {
  return -Math.cos(h);
}
export function rightZ(h: number): number {
  return Math.sin(h);
}
