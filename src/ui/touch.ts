import { el } from './dom';
import { UI_ICONS } from './icons';
import type { UIActions, VirtualKey } from './types';

/** 手指移出按钮边缘多少像素以内仍算按住（漂移键按着按着滑出去一点不该松） */
const SLOP = 16;

interface Pad {
  key: VirtualKey;
  el: HTMLElement;
  rect: DOMRect;
}

/**
 * 触屏按键。
 * 指针在容器上统一处理：按下时捕获指针，移动时按位置重新判断按的是哪个键
 * （转向键可以在左右之间滑着换，移出其它按键太远就算松开），抬起 / 取消 / 丢失捕获时松开。
 * 多指同时按互不影响；同一个键被两根手指按住时，要都松开才算松开。
 */
export class TouchControls {
  readonly el: HTMLElement;
  private pads: Pad[] = [];
  private steer: { left: DOMRect; right: DOMRect } | null = null;
  private pointers = new Map<number, VirtualKey | null>();
  private held = new Map<VirtualKey, number>();
  private itemIco: HTMLElement;

  constructor(private actions: UIActions) {
    const btn = (key: VirtualKey, cls: string, html: string): HTMLElement =>
      el('div', { class: `qq-tbtn ${cls}`, attrs: { 'data-key': key }, html });
    this.itemIco = el('span', { class: 'qq-ico', html: UI_ICONS.item });
    this.el = el(
      'div',
      { class: 'qq-pad' },
      el(
        'div',
        { class: 'qq-steer' },
        btn('left', '', `<span class="qq-ico">${UI_ICONS.left}</span>`),
        btn('right', '', `<span class="qq-ico">${UI_ICONS.right}</span>`),
      ),
      el(
        'div',
        { class: 'qq-actions' },
        btn('brake', 'qq-tbtn-brake', '<span>刹车</span>'),
        btn('nitro', 'qq-tbtn-nitro', `<span class="qq-ico">${UI_ICONS.nitro}</span><span>氮气</span>`),
        btn('boost', 'qq-tbtn-boost', `<span class="qq-ico">${UI_ICONS.boost}</span><span>小喷</span>`),
        el('div', { class: 'qq-tbtn qq-tbtn-item', attrs: { 'data-key': 'item' } }, this.itemIco),
        btn('drift', 'qq-tbtn-drift', `<span class="qq-ico">${UI_ICONS.drift}</span><span>漂移</span>`),
      ),
    );
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove);
    this.el.addEventListener('pointerup', this.onUp);
    this.el.addEventListener('pointercancel', this.onUp);
    this.el.addEventListener('lostpointercapture', this.onUp);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    // 窗口失焦时收不到抬起事件，直接全部松开，免得按键卡住
    window.addEventListener('blur', this.releaseAll);
  }

  /** 按键位置变了（显示、窗口缩放）之后重新量一遍 */
  layout(): void {
    this.pads = [];
    let left: DOMRect | null = null;
    let right: DOMRect | null = null;
    for (const node of this.el.querySelectorAll<HTMLElement>('.qq-tbtn')) {
      const key = node.dataset.key as VirtualKey;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0) continue;
      this.pads.push({ key, el: node, rect });
      if (key === 'left') left = rect;
      if (key === 'right') right = rect;
    }
    this.steer = left && right ? { left, right } : null;
  }

  /** 道具键上显示当前手里的道具图标；null 显示空道具箱 */
  setItemIcon(html: string | null): void {
    this.itemIco.innerHTML = html ?? UI_ICONS.item;
  }

  /** 全部松开（界面切走、窗口失焦时） */
  releaseAll = (): void => {
    this.pointers.clear();
    this.rebalance();
  }

  private hit(x: number, y: number): VirtualKey | null {
    const s = this.steer;
    if (s) {
      const L = s.left;
      const R = s.right;
      if (x >= L.left - SLOP && x <= R.right + SLOP && y >= L.top - SLOP && y <= L.bottom + SLOP) {
        return x < (L.right + R.left) / 2 ? 'left' : 'right';
      }
    }
    let best: VirtualKey | null = null;
    let bestD = SLOP;
    for (const p of this.pads) {
      if (p.key === 'left' || p.key === 'right') continue;
      const r = p.rect;
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d <= bestD) {
        bestD = d;
        best = p.key;
      }
    }
    return best;
  }

  private onDown = (e: PointerEvent): void => {
    // 按在图标上时 target 是 SVG 元素，不是 HTMLElement，所以用 Element
    if (!(e.target instanceof Element) || !e.target.closest('.qq-tbtn')) return;
    e.preventDefault();
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // 个别浏览器在指针已经失效时会抛，忽略即可
    }
    this.pointers.set(e.pointerId, null);
    this.track(e.pointerId, e.clientX, e.clientY);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.track(e.pointerId, e.clientX, e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    this.rebalance();
  };

  private track(id: number, x: number, y: number): void {
    const key = this.hit(x, y);
    if (key === this.pointers.get(id)) return;
    this.pointers.set(id, key);
    this.rebalance();
  }

  /** 按当前所有手指的位置重算哪些键按着，只在状态变化时上报 */
  private rebalance(): void {
    const next = new Map<VirtualKey, number>();
    for (const key of this.pointers.values()) {
      if (key) next.set(key, (next.get(key) ?? 0) + 1);
    }
    for (const [key, count] of next) {
      if (!this.held.has(key)) {
        this.held.set(key, count);
        this.actions.virtualKey(key, true);
        this.pads.find((p) => p.key === key)?.el.classList.add('on');
      } else {
        this.held.set(key, count);
      }
    }
    for (const key of [...this.held.keys()]) {
      if (next.has(key)) continue;
      this.held.delete(key);
      this.actions.virtualKey(key, false);
      this.pads.find((p) => p.key === key)?.el.classList.remove('on');
    }
  }

  dispose(): void {
    this.releaseAll();
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onUp);
    this.el.removeEventListener('lostpointercapture', this.onUp);
    window.removeEventListener('blur', this.releaseAll);
  }
}
