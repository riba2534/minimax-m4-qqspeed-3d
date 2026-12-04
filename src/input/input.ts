import { emptyInput, type GameMode, type InputState } from '../sim/types';
import type { VirtualKey } from '../ui/types';

const HANDLED = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'KeyN', 'KeyR', 'KeyP', 'Escape',
]);

/**
 * 输入：键盘 + 手柄 + 触屏虚拟按键，合成一份 InputState。
 * 键盘（QQ 飞车经典键位）：
 *   ↑ ↓ ← → 或 W S A D 驾驶    Shift 漂移    空格 / Ctrl / N 氮气
 *   道具模式下空格 = 使用道具    R 复位    Esc / P 暂停
 * 注意：macOS 上 Ctrl + ←/→ 会切换桌面，氮气建议用空格。
 */
export class Input {
  /** 暂停键被按下 */
  onPause: (() => void) | null = null;
  /** 任意一次用户操作（用来解锁音频） */
  onGesture: (() => void) | null = null;
  /** 触屏模式下自动给油，刹车键优先 */
  autoThrottle = false;

  private down = new Set<string>();
  private virtual = new Set<VirtualKey>();
  private padPause = false;

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointerdown', this.onPointer);
    // 触屏上 pointerdown 不算用户手势，抬起才算；音频要靠这个解锁
    window.addEventListener('pointerup', this.onPointer);
    window.addEventListener('touchend', this.onPointer);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    this.onGesture?.();
    if (!HANDLED.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    this.down.add(e.code);
    if (e.code === 'Escape' || e.code === 'KeyP') this.onPause?.();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private onBlur = (): void => {
    this.down.clear();
    this.virtual.clear();
  };

  private onPointer = (): void => {
    this.onGesture?.();
  };

  setVirtual(key: VirtualKey, down: boolean): void {
    if (down) this.virtual.add(key);
    else this.virtual.delete(key);
  }

  read(mode: GameMode): InputState {
    const d = this.down;
    const v = this.virtual;
    const k = (...codes: string[]): boolean => {
      for (const c of codes) if (d.has(c)) return true;
      return false;
    };
    const inp = emptyInput();
    const space = k('Space');

    let steer = (k('ArrowRight', 'KeyD') || v.has('right') ? 1 : 0) - (k('ArrowLeft', 'KeyA') || v.has('left') ? 1 : 0);
    inp.brake = k('ArrowDown', 'KeyS') || v.has('brake');
    inp.throttle = k('ArrowUp', 'KeyW') || v.has('throttle') || (this.autoThrottle && !inp.brake);
    inp.drift = k('ShiftLeft', 'ShiftRight') || v.has('drift');
    inp.nitro = k('ControlLeft', 'ControlRight', 'KeyN') || (mode === 'speed' && space) || v.has('nitro');
    inp.item = (mode === 'item' && space) || v.has('item');
    inp.reset = k('KeyR') || v.has('reset');
    inp.boost = v.has('boost');

    // 手柄：左摇杆转向，A / RT 油门，B / LT 刹车，RB / X 漂移，LB / Y 氮气，十字键上 道具，Start 暂停
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const b = (i: number): boolean => !!p.buttons[i]?.pressed;
      const ax = p.axes[0] ?? 0;
      if (!steer && Math.abs(ax) > 0.15) steer = Math.max(-1, Math.min(1, ax * 1.2));
      if (b(14)) steer = -1;
      if (b(15)) steer = 1;
      inp.throttle = inp.throttle || b(0) || b(7);
      inp.brake = inp.brake || b(1) || b(6);
      inp.drift = inp.drift || b(5) || b(2);
      inp.nitro = inp.nitro || b(4) || b(3);
      inp.item = inp.item || b(12);
      const start = b(9);
      if (start && !this.padPause) this.onPause?.();
      this.padPause = start;
      break;
    }
    inp.steer = steer;
    return inp;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointerdown', this.onPointer);
    window.removeEventListener('pointerup', this.onPointer);
    window.removeEventListener('touchend', this.onPointer);
  }
}
