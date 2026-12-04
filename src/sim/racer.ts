import type { Rng } from '../core/rng';
import type { Track } from './track';
import type { CarSpec, ItemId, RaceEvent, RacePhase, VehicleState } from './types';

/** 比赛提供给每辆车的上下文 */
export interface RaceContext {
  readonly track: Track;
  /** 总时钟，含倒计时，单调递增 */
  readonly clock: number;
  /** 比赛时钟，出发后才走 */
  readonly time: number;
  readonly phase: RacePhase;
  /** 联机比赛：AI 不做橡皮筋、不躲人、不和人碰撞，各客户端算出来的 AI 走位才一致 */
  readonly online: boolean;
  readonly racers: readonly Racer[];
  readonly rng: Rng;
  emit(ev: RaceEvent): void;
}

/** 参赛车辆：玩家车、AI 车、联机远端车都实现这个接口 */
export interface Racer {
  readonly id: number;
  readonly name: string;
  readonly kind: 'player' | 'ai' | 'remote';
  readonly spec: CarSpec;
  readonly paint: string;
  readonly state: VehicleState;
  /** 手里捏着的道具 */
  item: ItemId | null;
  step(dt: number, race: RaceContext): void;
  /** 被别的车撞开：位置与速度的修正量 */
  displace(dx: number, dz: number, dvx: number, dvz: number): void;
  placeOnGrid(track: Track, slot: number): void;
}
