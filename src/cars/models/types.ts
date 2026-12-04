import type { Kit } from './kit';
import type { P3 } from './kit';

export type SpokeStyle = 'thick' | 'thin' | 'turbine' | 'split' | 'block' | 'fan';

export interface WheelStyle {
  /** 轮胎半径 */
  radius: number;
  /** 轮胎宽度 */
  width: number;
  /** 轮辐数（split 是几组双辐） */
  spokes: number;
  style: SpokeStyle;
  /** 轮辋半径 / 轮胎半径 */
  rim?: number;
  /** 轮辋外圈加一圈发光灯带 */
  glowRing?: boolean;
}

/** 一辆车的造型参数：几何体由 build 写进 Kit，这里只给装配要用的信息 */
export interface CarDesign {
  /** 四个轮心（左前、右前、左后、右后），y = 轮胎半径 */
  wheels: readonly [P3, P3, P3, P3];
  wheel: WheelStyle;
  /** 后轮单独指定时用 */
  rearWheel?: WheelStyle;
  /** 排气口位置（1–2 个），尾焰挂在这里 */
  exhausts: readonly P3[];
  /** 氛围灯颜色 */
  glow: string;
  /** 轮辋颜色 */
  rimColor: number;
  rimRoughness?: number;
  rimMetalness?: number;
  /** 车漆：金属度 / 粗糙度（清漆始终开启） */
  paintMetalness?: number;
  paintRoughness?: number;
  /** 车身宽度（氛围灯地面光斑用） */
  width: number;
  /** 车身长度 */
  length: number;
}

export type CarBuilder = (kit: Kit) => CarDesign;
