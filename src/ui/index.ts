import type { CarViewer } from '../cars/types';
import { clamp, el, hexRgb } from './dom';
import { Hud } from './hud';
import { createOverlay } from './panels';
import {
  createError,
  createGarage,
  createLoading,
  createLobby,
  createMenu,
  createPause,
  createResults,
  type Screen,
  type ScreenHost,
} from './screens';
import { BASE_CSS } from './styles/base';
import { HUD_CSS } from './styles/hud';
import { SCREENS_CSS } from './styles/screens';
import type { ScreenName, UI, UIContext } from './types';

export type * from './types';

/** 联机大厅能不能用：拿一个游离容器试建一次，能建就立刻销毁 */
function probeLobby(ctx: UIContext): boolean {
  try {
    const handle = ctx.actions.createLobby(document.createElement('div'));
    if (!handle) return false;
    handle.dispose();
    return true;
  } catch (err) {
    // 构造时抛异常不算「没有联机」：入口照常显示，点进去再由大厅界面报错
    console.warn('[ui] 探测联机大厅失败：', err);
    return true;
  }
}

/**
 * 界面入口。界面只通过 ctx.actions 发起操作；App 通过 show / progress / hud / onRaceEvent 驱动。
 * 所有界面都建在 root 里的一个 .qq-ui 容器中，尺寸用 --u 等比缩放。
 */
export function createUI(root: HTMLElement, ctx: UIContext): UI {
  const style = document.createElement('style');
  style.textContent = BASE_CSS + SCREENS_CSS + HUD_CSS;
  document.head.appendChild(style);

  const box = el('div', { class: 'qq-ui' });
  root.appendChild(box);
  box.append(el('div', { class: 'qq-rotate' }, el('i'), el('div', { text: '请横屏游玩' }), el('span', { text: '把手机转到横屏，视野更宽，漂移更顺手' })));

  const hud = new Hud(ctx);
  box.append(hud.el);
  const overlay = createOverlay(ctx);

  let viewer: CarViewer | null = null;
  let current: Screen | null = null;
  let currentName: ScreenName | null = null;
  const screens = new Map<ScreenName, Screen>();
  const screenEls: HTMLElement[] = [];

  const releaseViewer = (): void => {
    if (!viewer) return;
    viewer.canvas.remove();
    viewer.dispose();
    viewer = null;
  };

  const host: ScreenHost = {
    attachViewer(slot: HTMLElement): void {
      if (!viewer) {
        try {
          viewer = ctx.createCarViewer(document.createElement('canvas'));
        } catch (err) {
          // 没有 WebGL 之类的极端情况：菜单照常能用，只是没有 3D 展台
          console.warn('[ui] 3D 展台创建失败：', err);
          return;
        }
      }
      slot.append(viewer.canvas);
      viewer.resize();
    },
    showCar(spec, paint): void {
      viewer?.setCar(spec, paint);
    },
    setAccent(hex: string): void {
      const [r, g, b] = hexRgb(hex);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      box.style.setProperty('--accent', hex);
      box.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
      box.style.setProperty('--accent-ink', lum > 0.55 ? '#06101f' : '#ffffff');
    },
    lobbyAvailable: probeLobby(ctx),
    go(screen: ScreenName): void {
      show(screen);
    },
  };

  function build(screen: ScreenName): Screen {
    switch (screen) {
      case 'menu':
        return createMenu(ctx, host, overlay);
      case 'garage':
        return createGarage(ctx, host);
      case 'lobby':
        return createLobby(ctx, host);
      case 'pause':
        return createPause(ctx);
      case 'results':
        return createResults(ctx);
      case 'error':
        return createError(ctx);
      default:
        return createLoading();
    }
  }

  function getScreen(screen: ScreenName): Screen {
    let s = screens.get(screen);
    if (!s) {
      s = build(screen);
      screens.set(screen, s);
      screenEls.push(s.el);
      box.append(s.el);
    }
    return s;
  }

  function show(screen: ScreenName, data?: unknown): void {
    if (screen === currentName && screen !== 'results' && screen !== 'error') {
      if (screen === 'menu') overlay.close();
      return;
    }
    const prev = currentName;
    current?.leave();
    if (prev === 'menu') overlay.close();

    const next = screen === 'race' ? null : getScreen(screen);
    current = next;
    currentName = screen;
    for (const node of screenEls) node.classList.toggle('qq-on', node === next?.el);

    hud.show(screen === 'race');
    // 从暂停恢复不算新比赛；从别处进来（或从暂停点「重新开始」）都要清掉上一场的 HUD 状态
    if (screen === 'race' && prev !== 'pause') hud.reset();
    // 展台只在菜单和车库出现；离开就销毁，比赛期间不占 GPU
    if (screen !== 'menu' && screen !== 'garage') releaseViewer();
    if (screen === 'race') host.setAccent(ctx.tracks.find((t) => t.id === ctx.selections.trackId)?.accent ?? '#27d7ff');

    next?.enter(data);

    // 焦点留在已经隐藏的按钮上，会让空格（氮气）再次触发它
    const active = document.activeElement;
    if (active instanceof HTMLElement && box.contains(active)) active.blur();
  }

  function resize(): void {
    const w = Math.max(1, root.clientWidth);
    const h = Math.max(1, root.clientHeight);
    // 矮而宽的窗口（手机横屏）换一套更紧凑的布局：设计稿 1125×520，字号更大
    const compact = h <= 520;
    const u = compact ? Math.min(h / 520, w / 900) : Math.min(w / 1280, h / 720);
    box.classList.toggle('qq-compact', compact);
    box.style.setProperty('--u', `${clamp(u, 0.35, 3).toFixed(4)}px`);
    hud.resize();
    viewer?.resize();
  }

  // ---- 通用交互：悬停 / 点击音效，鼠标点按钮不抢焦点，回车快捷开始
  let hoverTarget: Element | null = null;
  box.addEventListener('pointerover', (e) => {
    const t = e.target instanceof Element ? e.target.closest('button') : null;
    if (t === hoverTarget) return;
    hoverTarget = t;
    if (t && e.pointerType === 'mouse') ctx.actions.uiSound('hover');
  });
  box.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('button') : null;
    if (t && !t.hasAttribute('data-silent')) ctx.actions.uiSound('click');
  });
  box.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.target instanceof Element && e.target.closest('button')) e.preventDefault();
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const t = e.target;
    if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON')) return;
    if (e.key === 'Escape' && overlay.isOpen) {
      overlay.close();
    } else if (e.key === 'Enter') {
      if (currentName === 'menu' && !overlay.isOpen) {
        ctx.actions.uiSound('start');
        ctx.actions.startRace();
      } else if (currentName === 'results') {
        ctx.actions.restart();
      }
    }
  };
  window.addEventListener('keydown', onKey);

  resize();

  return {
    show,
    progress(ratio: number, label?: string): void {
      if (currentName !== 'loading') show('loading');
      (getScreen('loading') as ReturnType<typeof createLoading>).setProgress(ratio, label);
    },
    hud(snapshot, view): void {
      hud.update(snapshot, view);
    },
    onRaceEvent(ev, snapshot): void {
      hud.event(ev, snapshot);
    },
    resize,
    dispose(): void {
      window.removeEventListener('keydown', onKey);
      current?.leave();
      current = null;
      releaseViewer();
      hud.dispose();
      box.remove();
      style.remove();
    },
  };
}

