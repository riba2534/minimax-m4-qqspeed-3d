import type * as THREE from 'three';
import type { Rng } from '../core/rng';
import type { Track } from '../sim/track';
import type { Quality } from '../sim/types';

/**
 * 赛道定义：控制点 + 特征 + 主题 + 场景搭建函数。
 * 赛道是闭合环线，points 按行驶方向排列；起点在 points[0]。
 */
export interface TrackPoint {
  x: number;
  z: number;
  /** 路面高度，默认 0 */
  y?: number;
  /** 半宽（米），默认 8 */
  hw?: number;
}

/**
 * 赛道特征。位置用「控制点参数」at 表示：整数 = 控制点下标，小数 = 两个控制点之间。
 * 例如 at: 12.5 表示 points[12] 和 points[13] 正中间。闭环绕回，下标可以超过 points.length。
 */
export type TrackFeature =
  /** 加速带 */
  | { type: 'boost'; at: number; d?: number; len?: number; width?: number }
  /** 飞坡：len 米内抬高 height，然后 drop 米内落回。车辆会以当前速度飞出去 */
  | { type: 'ramp'; at: number; len?: number; height?: number; drop?: number }
  /** 一排道具箱（道具模式） */
  | { type: 'itemRow'; at: number; count?: number }
  /** 隧道（只给场景搭建用，不影响物理） */
  | { type: 'tunnel'; at: number; len: number }
  /** 给场景搭建用的提示，例如 'bridge' | 'plaza' | 'hairpin' */
  | { type: 'scenery'; at: number; len: number; kind: string };

export interface TrackTheme {
  sky: {
    zenith: number;
    horizon: number;
    nadir: number;
    /** 指向太阳的方向，不需要归一化 */
    sunDir: [number, number, number];
    sunColor: number;
    /** 0..1 */
    sunSize: number;
    /** 0..1 星空强度 */
    stars: number;
    /** 0..1 云量 */
    clouds: number;
    cloudColor: number;
  };
  fog: { color: number; near: number; far: number };
  light: {
    sun: number;
    sunIntensity: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
  };
  road: {
    asphalt: string;
    line: string;
    edge: string;
    center: 'dashed' | 'solid' | 'none';
  };
  /** 路肩配色，null 表示不要路肩 */
  curb: { a: string; b: string } | null;
  wall: {
    base: string;
    stripe: string;
    /** 顶部灯带颜色（自发光） */
    neon: number;
    height: number;
    style: 'barrier' | 'glass' | 'neon';
  };
  /** 高架桥体颜色 */
  slab: string;
  /** 地面：颜色与高度。场景搭建函数里自己加地面网格 */
  ground: { color: string; y: number };
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number };
}

export interface SceneryContext {
  scene: THREE.Scene;
  track: Track;
  quality: Quality;
  rng: Rng;
  /** 赛道本体（路面、护栏、起跑门、加速带、飞坡）的 Group，场景物件不要放进来 */
  trackGroup: THREE.Group;
}

export interface SceneryHandle {
  /** 每帧调用，可用于动画（旋转招牌、水面等） */
  update?(dt: number, camera: THREE.Camera): void;
  dispose(): void;
}

export interface TrackDef {
  id: string;
  name: string;
  nameEn: string;
  tagline: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  laps: number;
  theme: TrackTheme;
  points: TrackPoint[];
  features: TrackFeature[];
  /** 往 scene 里加场景物件。返回的 handle 会在离开比赛时 dispose。 */
  buildScenery(ctx: SceneryContext): SceneryHandle | void;
}
