import type { Quality } from '../sim/types';
import type { TrackTheme } from '../tracks/types';
import type { Gfx } from './gfx';

/**
 * 后期处理（泛光、暗角、速度感）。
 * 占位实现：不做任何后期，createPostFX 返回 null，Gfx 直接渲染场景。
 */
export interface PostFX {
  render(dt: number): void;
  setSize(w: number, h: number): void;
  setQuality(q: Quality): void;
  /** 换赛道时同步主题里的 bloom / exposure 参数 */
  setTheme(theme: TrackTheme): void;
  /** 0..1，加速时的画面反馈（径向模糊、色散等） */
  setBoost(amount: number): void;
  dispose(): void;
}

export function createPostFX(_gfx: Gfx, _quality: Quality): PostFX | null {
  return null;
}
