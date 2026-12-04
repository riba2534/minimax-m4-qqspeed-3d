/** 界面层的小工具：建 DOM、格式化数字。所有面向玩家的文字都在各界面模块里写。 */

type Child = Node | string | null | undefined | false;

interface Props {
  class?: string;
  text?: string;
  html?: string;
  attrs?: Record<string, string | number | boolean>;
  style?: Partial<CSSStyleDeclaration>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (ev: HTMLElementEventMap[K]) => void }>;
}

/**
 * 建一个元素。html 只用来放本文件里的静态图标标记，带数据的文字一律走 text。
 * 这样玩家昵称之类的外部文字永远进不了 innerHTML。
 */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) {
      if (v === false) continue;
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  if (props.style) Object.assign(node.style, props.style);
  if (props.on) {
    for (const [k, fn] of Object.entries(props.on)) node.addEventListener(k, fn as EventListener);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c);
  }
  return node;
}

/** 只会写 textContent 的缓存 setter：值没变就不碰 DOM。HUD 每帧调用。 */
export class TextSlot {
  private last = '';
  constructor(private node: HTMLElement) {}
  set(value: string): void {
    if (value === this.last) return;
    this.last = value;
    this.node.textContent = value;
  }
}

/** 只会切 class 的缓存 setter */
export class Flag {
  private last: boolean | null = null;
  constructor(
    private node: HTMLElement,
    private cls: string,
  ) {}
  set(on: boolean): void {
    if (on === this.last) return;
    this.last = on;
    this.node.classList.toggle(this.cls, on);
  }
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 秒 → m:ss.cc（padMin 时分钟补零）。0 或无效值显示为 0:00.00。 */
export function fmtTime(t: number, padMin = false): string {
  if (!(t > 0) || !Number.isFinite(t)) return padMin ? '00:00.00' : '0:00.00';
  const cs = Math.floor(t * 100 + 1e-6);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  const mm = padMin ? String(m).padStart(2, '0') : String(m);
  return `${mm}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** 米 → 2.1 km / 850 m */
export function fmtLength(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/** #rrggbb → [r, g, b]；解析不了就按青色算 */
export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [39, 215, 255];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * 重播一次 CSS 动画：去掉 class、强制回流、再加回去。
 * 只在事件发生时调用（倒计时、飘字），不在每帧路径上。
 */
export function replay(node: HTMLElement, cls: string): void {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}
