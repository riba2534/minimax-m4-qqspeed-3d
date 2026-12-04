import type * as THREE from 'three';
import type { CarModel } from '../cars/types';
import type { ItemSystem } from '../sim/items';
import type { Racer } from '../sim/racer';
import type { Track } from '../sim/track';
import type { Quality, RaceEvent } from '../sim/types';
import type { TrackTheme } from '../tracks/types';
import { EffectsImpl } from './fx/effects';

export interface EffectsContext {
  scene: THREE.Scene;
  track: Track;
  theme: TrackTheme;
  quality: Quality;
}

/**
 * 特效总管：漂移烟与火花、氮气尾焰、胎痕、落地尘、道具特效、加速带反馈。
 * 全部粒子共用一个实例化网格；每帧不新建对象，同时存活粒子不超过 2500。
 */
export interface Effects {
  /** 给一辆车挂上持续特效 */
  attachVehicle(id: number, model: CarModel, opts: { isPlayer: boolean }): void;
  /** 一辆车离开比赛（联机玩家中途退出）：移除并释放它的特效 */
  detachVehicle(id: number): void;
  /**
   * 预热：把所有贴图用 renderer.initTexture 传到显存，并预编译效果层的着色器。
   * 在挂好车之后调用一次，之后第一次漂移 / 氮气 / 护盾不再卡顿。
   */
  warmup(renderer: THREE.WebGLRenderer): void;
  /** 每帧调用，读取各车状态 */
  update(dt: number, racers: readonly Racer[]): void;
  /** 一次性事件 */
  onEvent(ev: RaceEvent, racers: readonly Racer[]): void;
  /** 道具模式：把道具箱、飞行物、地面陷阱同步成可见物体 */
  syncItems(items: ItemSystem): void;
  /** 调试 / 开发页用：当前存活的粒子数 */
  readonly stats: { readonly particles: number };
  dispose(): void;
}

export function createEffects(ctx: EffectsContext): Effects {
  return new EffectsImpl(ctx.scene, ctx.track, ctx.quality);
}
