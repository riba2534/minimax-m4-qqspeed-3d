import type * as THREE from 'three';
import type { CarModel } from '../cars/types';
import type { ItemSystem } from '../sim/items';
import type { Racer } from '../sim/racer';
import type { Track } from '../sim/track';
import type { Quality, RaceEvent } from '../sim/types';
import type { TrackTheme } from '../tracks/types';

export interface EffectsContext {
  scene: THREE.Scene;
  track: Track;
  theme: TrackTheme;
  quality: Quality;
}

/**
 * 特效总管：漂移烟与火花、氮气尾焰、胎痕、落地尘、道具特效、加速带反馈。
 * 占位实现什么都不做，接口先定下来。
 */
export interface Effects {
  /** 给一辆车挂上持续特效 */
  attachVehicle(id: number, model: CarModel, opts: { isPlayer: boolean }): void;
  /** 每帧调用，读取各车状态 */
  update(dt: number, racers: readonly Racer[]): void;
  /** 一次性事件 */
  onEvent(ev: RaceEvent, racers: readonly Racer[]): void;
  /** 道具模式：把道具箱、飞行物、地面陷阱同步成可见物体 */
  syncItems(items: ItemSystem): void;
  dispose(): void;
}

export function createEffects(_ctx: EffectsContext): Effects {
  return {
    attachVehicle(): void {},
    update(): void {},
    onEvent(): void {},
    syncItems(): void {},
    dispose(): void {},
  };
}
