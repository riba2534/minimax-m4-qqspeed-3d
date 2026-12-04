import type { Quality } from '../sim/types';
import { el } from './dom';
import type { UIContext } from './types';

const QUALITY: { v: Quality; label: string }[] = [
  { v: 'low', label: '流畅' },
  { v: 'medium', label: '均衡' },
  { v: 'high', label: '精致' },
];

const VOLUMES: { key: 'master' | 'music' | 'sfx'; label: string }[] = [
  { key: 'master', label: '主音量' },
  { key: 'music', label: '音乐' },
  { key: 'sfx', label: '音效' },
];

const NAME_MAX = 12;

/** 改完就调 applySettings；App 那边会存盘并生效 */
function apply(ctx: UIContext): void {
  ctx.actions.applySettings({ ...ctx.settings });
}

/**
 * 设置表单。主菜单浮层和暂停界面共用同一套控件。
 * sync() 把控件刷成 ctx.settings 的当前值（设置可能在别处被改过）。
 */
export function createSettingsForm(ctx: UIContext): { el: HTMLElement; sync(): void } {
  const s = ctx.settings;
  const root = el('div', { class: 'qq-form' });
  const rows: HTMLElement[] = [];
  const row = (name: string, ...content: HTMLElement[]): HTMLElement => el('div', { class: 'qq-row' }, el('span', { class: 'qq-row-name', text: name }), ...content);

  // 画质
  const qualityBtns = new Map<Quality, HTMLElement>();
  const quality = el(
    'div',
    { class: 'qq-seg qq-brand' },
    ...QUALITY.map((q) => {
      const b = el('button', { text: q.label, attrs: { type: 'button' } });
      b.addEventListener('click', () => {
        s.quality = q.v;
        apply(ctx);
        sync();
      });
      qualityBtns.set(q.v, b);
      return b;
    }),
  );

  // 音量
  const sliders = VOLUMES.map((v) => {
    const val = el('b', { class: 'qq-row-val' });
    const input = el('input', { class: 'qq-range', attrs: { type: 'range', min: 0, max: 100, step: 1, 'aria-label': v.label } });
    input.addEventListener('input', () => {
      s[v.key] = Number(input.value) / 100;
      apply(ctx);
      paint();
    });
    const paint = (): void => {
      const pct = Math.round(s[v.key] * 100);
      input.value = String(pct);
      input.style.setProperty('--fill', `${pct}%`);
      val.textContent = String(pct);
    };
    rows.push(row(v.label, input, val));
    return paint;
  });

  // 开关
  const toggles = (['touch', 'showFps'] as const).map((key) => {
    const b = el('button', { class: 'qq-switch', attrs: { type: 'button', role: 'switch' } }, el('i'));
    b.addEventListener('click', () => {
      s[key] = !s[key];
      apply(ctx);
      sync();
    });
    rows.push(row(key === 'touch' ? '触屏按键' : '显示帧率', b));
    return { key, b };
  });

  // 昵称：失焦或回车时才提交，避免每敲一个字就存一次盘
  const name = el('input', { class: 'qq-input', attrs: { type: 'text', maxlength: NAME_MAX, autocomplete: 'off', spellcheck: 'false', 'aria-label': '昵称' } });
  name.addEventListener('change', () => {
    const v = name.value.trim().slice(0, NAME_MAX);
    s.name = v || '车手';
    apply(ctx);
    sync();
  });
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') name.blur();
  });

  // 顺序：画质、昵称、三条音量、两个开关
  root.append(row('画质', quality), row('昵称', name), ...rows);

  const sync = (): void => {
    for (const [v, b] of qualityBtns) b.classList.toggle('on', s.quality === v);
    for (const paint of sliders) paint();
    for (const t of toggles) {
      t.b.classList.toggle('on', s[t.key]);
      t.b.setAttribute('aria-checked', String(s[t.key]));
    }
    if (document.activeElement !== name) name.value = s.name;
  };
  sync();
  return { el: root, sync };
}

/** 操作说明：键位 + 技巧。文字和 src/sim/vehicle.ts 里的判定一致 */
export function createHelp(): HTMLElement {
  const key = (k: string, text: string): HTMLElement => el('div', { class: 'qq-key' }, el('kbd', { text: k }), el('span', { text }));
  const tip = (name: string, text: string): HTMLElement => el('div', { class: 'qq-tip' }, el('b', { text: name }), el('span', { text }));
  return el(
    'div',
    { class: 'qq-help' },
    el('div', { class: 'qq-label', text: '键位' }),
    el(
      'div',
      { class: 'qq-keys' },
      key('↑ ↓ ← →', '驾驶 / W S A D'),
      key('Shift', '漂移'),
      key('空格', '氮气 / Ctrl / N'),
      key('空格', '道具模式：使用道具'),
      key('R', '复位'),
      key('Esc / P', '暂停'),
      key('小喷', '触屏键：松开漂移后点一下'),
    ),
    el('div', { class: 'qq-label', text: '技巧' }),
    el(
      'div',
      { class: 'qq-tips' },
      tip('漂移集气', '按住 Shift 加方向过弯，车身甩得越开集气越快。'),
      tip('小喷', '漂移够久后松开漂移，立刻按一下 ↑（触屏点「小喷」）。'),
      tip('段位喷', '两次漂移间隔不到半秒，第二次松开后接小喷，比小喷更猛。'),
      tip('双喷', '连成一串后再漂一次、接小喷，就是双喷。'),
      tip('落地喷', '飞坡落地的一瞬间按 ↑。'),
      tip('撞墙喷', '擦到护栏后立刻按 ↑。'),
      tip('超级起步', '倒计时结束、出发前后半秒内按一下 ↑。'),
      tip('氮气', '集气条攒满得一瓶，最多存两瓶，按空格使用。'),
    ),
  );
}

export interface Tabs {
  el: HTMLElement;
  pick(id: string): void;
}

/** 标签页切换条。onPick 在切换时调用，界面自己决定显示哪一块 */
export function createTabs(tabs: { id: string; label: string }[], onPick: (id: string) => void): Tabs {
  const buttons = new Map<string, HTMLElement>();
  const el2 = el(
    'div',
    { class: 'qq-tabs' },
    ...tabs.map((t) => {
      const b = el('button', { text: t.label, attrs: { type: 'button' } });
      b.addEventListener('click', () => {
        api.pick(t.id);
        onPick(t.id);
      });
      buttons.set(t.id, b);
      return b;
    }),
  );
  const api: Tabs = {
    el: el2,
    pick(id: string): void {
      for (const [k, b] of buttons) b.classList.toggle('on', k === id);
    },
  };
  api.pick(tabs[0]!.id);
  return api;
}

export interface Overlay {
  el: HTMLElement;
  open(tab: string): void;
  close(): void;
  readonly isOpen: boolean;
}

/** 主菜单里的设置 / 说明浮层 */
export function createOverlay(ctx: UIContext): Overlay {
  const settings = createSettingsForm(ctx);
  const help = createHelp();
  help.hidden = true;
  const body = el('div', { class: 'qq-tab-body qq-scroll' }, settings.el, help);
  const tabs = createTabs(
    [
      { id: 'settings', label: '设置' },
      { id: 'help', label: '操作说明' },
    ],
    (id) => {
      settings.el.hidden = id !== 'settings';
      help.hidden = id !== 'help';
    },
  );
  const close = el('button', { class: 'qq-btn qq-sm qq-ghost qq-overlay-close', attrs: { type: 'button' }, html: `关闭` });
  const box = el('div', { class: 'qq-panel qq-flat qq-overlay-box' }, tabs.el, close, body);
  const root = el('div', { class: 'qq-overlay' }, box);
  let open = false;
  const api: Overlay = {
    el: root,
    open(tab: string): void {
      settings.sync();
      tabs.pick(tab);
      settings.el.hidden = tab !== 'settings';
      help.hidden = tab !== 'help';
      open = true;
      root.classList.add('qq-on');
      ctx.actions.uiSound('click');
    },
    close(): void {
      if (!open) return;
      open = false;
      root.classList.remove('qq-on');
      ctx.actions.uiSound('back');
    },
    get isOpen(): boolean {
      return open;
    },
  };
  close.addEventListener('click', () => api.close());
  root.addEventListener('pointerdown', (e) => {
    if (e.target === root) api.close();
  });
  return api;
}
