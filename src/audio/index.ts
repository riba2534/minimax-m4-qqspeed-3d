/**
 * 音频总管：引擎、漂移胎噪、氮气、一次性音效、背景音乐。
 * 占位实现：全部静音，接口先定下来。
 */

export type MusicId = 'menu' | 'race1' | 'race2' | 'race3';

export type SfxName =
  | 'countdown'
  | 'go'
  | 'miniBoost'
  | 'bigBoost'
  | 'nitro'
  | 'pad'
  | 'wall'
  | 'land'
  | 'takeoff'
  | 'lap'
  | 'bestLap'
  | 'finish'
  | 'win'
  | 'lose'
  | 'itemPickup'
  | 'itemUse'
  | 'itemHit'
  | 'shieldBlock'
  | 'overtake'
  | 'reset'
  | 'uiClick'
  | 'uiBack'
  | 'uiHover'
  | 'uiStart';

export interface EngineParams {
  /** 车速 / 基础极速，可以超过 1 */
  speed01: number;
  throttle: boolean;
  boosting: boolean;
  airborne: boolean;
  /** false 时引擎声淡出（菜单、暂停、完赛） */
  active: boolean;
}

export interface GameAudio {
  /** 浏览器要求先有用户手势才能出声：第一次点击 / 按键时调用 */
  unlock(): void;
  setVolumes(v: { master: number; music: number; sfx: number }): void;
  /** 切歌，传 null 停止。正在播同一首时重复调用不打断 */
  playMusic(id: MusicId | null): void;
  /** 每帧调用 */
  setEngine(p: EngineParams): void;
  /** 漂移胎噪强度 0..1 */
  setDrift(intensity: number): void;
  /** 氮气喷射声开关 */
  setNitro(on: boolean): void;
  sfx(name: SfxName, opts?: { volume?: number; pan?: number }): void;
  /** 暂停时压低 / 恢复所有声音 */
  setPaused(paused: boolean): void;
  dispose(): void;
}

export function createAudio(): GameAudio {
  return {
    unlock(): void {},
    setVolumes(): void {},
    playMusic(): void {},
    setEngine(): void {},
    setDrift(): void {},
    setNitro(): void {},
    sfx(): void {},
    setPaused(): void {},
    dispose(): void {},
  };
}
