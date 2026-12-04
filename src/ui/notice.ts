import { el } from './dom';
import { UI_ICONS } from './icons';

/** 一条提示从出现到消失的总时长（毫秒） */
const DURATION = 4000;
/** 等待队列最多留几条；超过就丢掉最旧的，免得提示越积越晚 */
const MAX_PENDING = 5;

interface Pending {
  text: string;
  kind: 'info' | 'error';
}

export interface Notices {
  readonly el: HTMLElement;
  push(text: string, kind?: 'info' | 'error'): void;
  dispose(): void;
}

/**
 * 屏幕顶部居中的提示条：一次只显示一条，多条排队，前一条消失后出下一条。
 * 挂在界面最上层，任何界面（HUD、暂停、成绩、菜单）上都能显示。
 */
export function createNotices(): Notices {
  const icon = el('span', { class: 'qq-ico' });
  const text = el('span', { class: 'qq-notice-text' });
  const node = el('div', { class: 'qq-notice', attrs: { role: 'status', 'aria-live': 'polite' } }, icon, text);
  const root = el('div', { class: 'qq-notices' }, node);

  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const queue: Pending[] = [];
  let current: Pending | null = null;
  let timer = 0;
  let anim: Animation | null = null;

  const next = (): void => {
    timer = 0;
    const item = queue.shift();
    current = item ?? null;
    if (!item) {
      node.style.opacity = '0';
      return;
    }
    node.classList.toggle('qq-error', item.kind === 'error');
    icon.innerHTML = item.kind === 'error' ? UI_ICONS.warn : UI_ICONS.info;
    text.textContent = item.text;
    anim?.cancel();
    // 「减少动态效果」时只淡入淡出，不做位移
    const edge = still ? 'none' : 'translateY(calc(var(--u) * -18))';
    anim =
      typeof node.animate === 'function'
        ? node.animate(
            [
              { opacity: 0, transform: edge },
              { opacity: 1, transform: 'none', offset: 0.07 },
              { opacity: 1, transform: 'none', offset: 0.92 },
              { opacity: 0, transform: edge },
            ],
            { duration: DURATION, fill: 'both' },
          )
        : null;
    // 没有 Web Animations 的浏览器：退化成定时显隐
    if (!anim) node.style.opacity = '1';
    // 用定时器而不是动画的 finish 事件来轮到下一条：浏览器不支持 animate 时也照常排队
    timer = window.setTimeout(next, DURATION);
  };

  return {
    el: root,
    push(raw: string, kind: 'info' | 'error' = 'info'): void {
      const value = raw.trim();
      if (!value) return;
      // 正在显示或还在排队的同一句话不重复提示
      if (current?.text === value || queue.some((p) => p.text === value)) return;
      if (queue.length >= MAX_PENDING) queue.shift();
      queue.push({ text: value, kind });
      if (!timer) next();
    },
    dispose(): void {
      window.clearTimeout(timer);
      timer = 0;
      anim?.cancel();
      root.remove();
    },
  };
}
