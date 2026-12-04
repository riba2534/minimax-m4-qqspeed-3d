import type { CarSpec, Difficulty, GameMode } from '../sim/types';
import { clamp, el, fmtLength, fmtTime } from './dom';
import { difficultyPips, UI_ICONS } from './icons';
import { minimapPath } from './minimap';
import { createHelp, createSettingsForm, createTabs, type Overlay } from './panels';
import type { ResultsData, ScreenName, UIContext } from './types';

/** 界面之间、以及界面和 3D 展台之间打交道的中介，由 index.ts 实现 */
export interface ScreenHost {
  /** 把 3D 展台挂到 slot 里。菜单和车库共用同一个 WebGL 上下文 */
  attachViewer(slot: HTMLElement): void;
  showCar(spec: CarSpec, paint: string): void;
  /** 换主题色（选中赛道的 accent） */
  setAccent(hex: string): void;
  /** 界面自己切到另一个界面（车库 / 大厅 ↔ 主菜单） */
  go(screen: ScreenName): void;
}

export interface Screen {
  readonly el: HTMLElement;
  enter(data?: unknown): void;
  leave(): void;
}

const MODE_LABEL: Record<GameMode, string> = { speed: '竞速', item: '道具' };

const DIFFS: { v: Difficulty; label: string; hint: string }[] = [
  { v: 'easy', label: '新手', hint: '对手偶尔失误，适合熟悉赛道' },
  { v: 'normal', label: '普通', hint: '对手稳定发挥，有来有回' },
  { v: 'hard', label: '高手', hint: '对手很少失误，得靠喷和氮气' },
  { v: 'master', label: '大师', hint: '对手全力以赴，容不得半点失误' },
];

const LAP_CHOICES = [1, 2, 3, 4, 5];

const STAT_NAMES: [keyof CarSpec['stats'], string][] = [
  ['topSpeed', '极速'],
  ['accel', '加速'],
  ['handling', '操控'],
  ['nitro', '氮气'],
  ['drift', '漂移'],
];

const TIPS = [
  '漂移时车身甩得越开，集气越快。',
  '松开漂移后立刻按 ↑，就是小喷。',
  '氮气最多存两瓶，弯多的赛道优势更大。',
  '两次漂移间隔不到半秒再接喷，就是段位喷。',
  '飞坡落地的一瞬间按 ↑，能再快一截。',
];

function currentCar(ctx: UIContext): CarSpec {
  return ctx.cars.find((c) => c.id === ctx.selections.carId) ?? ctx.cars[0]!;
}

/** 换车：涂装尽量沿用原来的颜色，这辆车没有就换成它的默认涂装 */
function pickCar(ctx: UIContext, car: CarSpec): void {
  const sel = ctx.selections;
  sel.carId = car.id;
  if (!car.paints.includes(sel.paint)) sel.paint = car.defaultPaint;
}

function stepCar(ctx: UIContext, delta: number): void {
  const cars = ctx.cars;
  const i = cars.indexOf(currentCar(ctx));
  pickCar(ctx, cars[(i + delta + cars.length) % cars.length]!);
}

function createLogo(): HTMLElement {
  return el(
    'div',
    { class: 'qq-logo' },
    el('span', { class: 'qq-logo-main', text: '极速漂移' }),
    el('span', { class: 'qq-logo-tag', text: '3D' }),
    el('span', { class: 'qq-logo-sub', text: 'DRIFT · BOOST · NITRO' }),
  );
}

/** 菜单 / 车库 / 加载页的背景：透视网格地面 + 斜向流光，全部 CSS 画 */
function createBackground(): HTMLElement {
  const bg = el('div', { class: 'qq-bg' }, el('div', { class: 'qq-bg-floor' }), el('div', { class: 'qq-bg-horizon' }));
  const streaks: [string, string, string, string][] = [
    ['12%', '2.6s', '-0.4s', '0.5'],
    ['27%', '3.4s', '-1.9s', '0.35'],
    ['41%', '2.2s', '-1.1s', '0.6'],
    ['58%', '3.9s', '-2.7s', '0.3'],
    ['76%', '2.9s', '-0.9s', '0.45'],
  ];
  for (const [y, t, d, o] of streaks) {
    const s = el('div', { class: 'qq-bg-streak' });
    s.style.setProperty('--y', y);
    s.style.setProperty('--t', t);
    s.style.setProperty('--d', d);
    s.style.setProperty('--o', o);
    bg.append(s);
  }
  bg.append(el('div', { class: 'qq-bg-scan' }));
  return bg;
}

function icon(name: keyof typeof UI_ICONS): string {
  return `<span class="qq-ico">${UI_ICONS[name]}</span>`;
}

interface Seg<T extends string | number> {
  el: HTMLElement;
  set(v: T): void;
}

function createSeg<T extends string | number>(cls: string, options: { v: T; label: string }[], onPick: (v: T) => void): Seg<T> {
  const buttons = new Map<T, HTMLElement>();
  const root = el(
    'div',
    { class: `qq-seg ${cls}` },
    ...options.map((o) => {
      const b = el('button', { text: o.label, attrs: { type: 'button' } });
      b.addEventListener('click', () => {
        onPick(o.v);
        api.set(o.v);
      });
      buttons.set(o.v, b);
      return b;
    }),
  );
  const api: Seg<T> = {
    el: root,
    set(v: T): void {
      for (const [k, b] of buttons) b.classList.toggle('on', k === v);
    },
  };
  return api;
}

interface Stage {
  el: HTMLElement;
  slot: HTMLElement;
  /** 涂装色块。车库把它挪到右侧面板里 */
  paints: HTMLElement;
  refresh(): void;
}

/** 3D 展台的外框：左右换车箭头、车名、级别、涂装。画布由 ScreenHost 挂进 slot */
function createStage(ctx: UIContext, onChange: () => void): Stage {
  const sel = ctx.selections;
  const slot = el('div', { class: 'qq-stage-canvas' });
  const name = el('b');
  const en = el('span', { class: 'qq-car-en' });
  const tier = el('i', { class: 'qq-tier' });
  const paints = el('div', { class: 'qq-paints' });
  const root = el('div', { class: 'qq-stage' }, slot, el('div', { class: 'qq-stage-foot' }, el('div', { class: 'qq-car-name' }, name, en, tier), paints));
  const arrow = (dir: -1 | 1, cls: string, ico: 'left' | 'right'): HTMLElement => {
    const b = el('button', { class: `qq-arrow ${cls}`, attrs: { type: 'button', 'aria-label': dir < 0 ? '上一辆' : '下一辆' }, html: icon(ico) });
    b.addEventListener('click', () => {
      stepCar(ctx, dir);
      onChange();
    });
    return b;
  };
  root.append(arrow(-1, 'qq-prev', 'left'), arrow(1, 'qq-next', 'right'));
  let paintCar = '';
  return {
    el: root,
    slot,
    paints,
    refresh(): void {
      const car = currentCar(ctx);
      name.textContent = car.name;
      en.textContent = car.nameEn;
      tier.textContent = car.tier;
      tier.dataset.tier = car.tier;
      if (car.id !== paintCar) {
        paintCar = car.id;
        paints.replaceChildren(
          ...car.paints.map((p) => {
            const b = el('button', { class: 'qq-swatch', attrs: { type: 'button', 'aria-label': `涂装 ${p}` } });
            b.style.setProperty('--c', p);
            b.addEventListener('click', () => {
              sel.paint = p;
              onChange();
            });
            return b;
          }),
        );
      }
      paints.querySelectorAll<HTMLElement>('.qq-swatch').forEach((b, i) => b.classList.toggle('on', car.paints[i] === sel.paint));
    },
  };
}

/** 五维数据条 */
function createStats(ctx: UIContext): { el: HTMLElement; refresh(): void } {
  const fills: HTMLElement[] = [];
  const vals: HTMLElement[] = [];
  const rows = STAT_NAMES.map(([, label]) => {
    const fill = el('i');
    const val = el('span', { class: 'qq-stat-val', text: '0' });
    fills.push(fill);
    vals.push(val);
    return el('div', { class: 'qq-stat' }, el('span', { class: 'qq-stat-name', text: label }), el('div', { class: 'qq-bar' }, fill, el('b')), val);
  });
  return {
    el: el('div', { class: 'qq-stats' }, ...rows),
    refresh(): void {
      const car = currentCar(ctx);
      STAT_NAMES.forEach(([key], i) => {
        const v = clamp(car.stats[key], 0, 10);
        fills[i]!.style.transform = `scaleX(${v / 10})`;
        vals[i]!.textContent = v.toFixed(1);
      });
    },
  };
}

// ---------------------------------------------------------------- 主菜单

export function createMenu(ctx: UIContext, host: ScreenHost, overlay: Overlay): Screen {
  const sel = ctx.selections;
  // 每条赛道记住自己选过的圈数；没选过就用赛道推荐的圈数
  const lapsByTrack = new Map<string, number>();
  // 第一次进菜单时，当前赛道已经带着上次存的圈数：只记这一次，之后切回来都按记住的来
  let firstDraw = true;

  const mode = createSeg<GameMode>(
    'qq-brand',
    [
      { v: 'speed', label: '竞速' },
      { v: 'item', label: '道具' },
    ],
    (v) => {
      sel.mode = v;
      sync();
    },
  );
  const diffHint = el('div', { class: 'qq-set-hint' });
  const diff = createSeg<Difficulty>(
    '',
    DIFFS.map((d) => ({ v: d.v, label: d.label })),
    (v) => {
      sel.difficulty = v;
      sync();
    },
  );
  const laps = createSeg<number>(
    '',
    LAP_CHOICES.map((n) => ({ v: n, label: String(n) })),
    (n) => {
      sel.laps = n;
      lapsByTrack.set(sel.trackId, n);
      sync();
    },
  );

  const stage = createStage(ctx, onCarChange);
  // 车库入口：桌面放在「车辆数据」面板里，手机横屏面板隐藏后改放到展台右上角
  const garageBtn = (cls: string): HTMLElement => {
    const b = el('button', { class: `qq-btn qq-sm ${cls}`, attrs: { type: 'button' }, html: `${icon('garage')}车库` });
    b.addEventListener('click', () => ctx.actions.openGarage());
    return b;
  };
  stage.el.append(garageBtn('qq-stage-garage'));

  const desc = el('p', { class: 'qq-car-desc' });
  const stats = createStats(ctx);
  const startSum = el('span', { class: 'qq-start-sum' });
  const start = el('button', { class: 'qq-start', attrs: { type: 'button', 'data-silent': true } }, startSum, el('span', { class: 'qq-start-main', html: `${icon('play')}开始比赛` }), el('span', { class: 'qq-start-hint', text: 'ENTER' }));
  start.addEventListener('click', () => startRace());

  const trackCards = ctx.tracks.map((t) => {
    const { d, start: s0 } = minimapPath(t.minimap, t.bounds);
    const card = el(
      'button',
      { class: 'qq-track', attrs: { type: 'button' } },
      el('span', {
        class: 'qq-track-map',
        html: `<svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet"><path class="glow" d="${d}"/><path d="${d}"/><circle cx="${s0[0].toFixed(2)}" cy="${s0[1].toFixed(2)}" r="2.4"/></svg>`,
      }),
      el('span', { class: 'qq-track-name', text: t.name }),
      el('span', { class: 'qq-track-en', text: t.nameEn }),
      el('span', { class: 'qq-track-tag', text: t.tagline }),
      el('span', { class: 'qq-track-meta' }, el('span', { html: difficultyPips(t.difficulty) }), el('span', { class: 'qq-num', text: fmtLength(t.length) })),
    );
    card.style.setProperty('--accent', t.accent);
    card.addEventListener('click', () => setTrack(t.id));
    return card;
  });

  const lobbyBtn = el('button', { class: 'qq-btn qq-sm', attrs: { type: 'button' }, html: `${icon('users')}联机对战` });
  lobbyBtn.addEventListener('click', () => host.go('lobby'));
  const settingsBtn = el('button', { class: 'qq-btn qq-sm', attrs: { type: 'button' }, html: `${icon('gear')}设置` });
  settingsBtn.addEventListener('click', () => overlay.open('settings'));
  const helpBtn = el('button', { class: 'qq-btn qq-sm', attrs: { type: 'button' }, html: `${icon('help')}操作说明` });
  helpBtn.addEventListener('click', () => overlay.open('help'));

  const root = el(
    'div',
    { class: 'qq-screen qq-menu' },
    createBackground(),
    el('header', { class: 'qq-menu-head' }, createLogo(), el('nav', { class: 'qq-menu-nav' }, lobbyBtn, settingsBtn, helpBtn)),
    el(
      'main',
      { class: 'qq-menu-main' },
      el(
        'section',
        { class: 'qq-menu-left' },
        el('div', { class: 'qq-panel qq-set' }, el('span', { class: 'qq-label', text: '模式' }), mode.el),
        el('div', { class: 'qq-panel qq-set' }, el('span', { class: 'qq-label', text: '难度' }), diff.el, diffHint),
        el('div', { class: 'qq-panel qq-set' }, el('span', { class: 'qq-label', text: '圈数' }), laps.el),
      ),
      stage.el,
      el('section', { class: 'qq-menu-right' }, el('div', { class: 'qq-panel qq-carinfo' }, el('span', { class: 'qq-label', text: '车辆数据' }), desc, stats.el, garageBtn('qq-block'))),
    ),
    el('footer', { class: 'qq-menu-foot' }, el('div', { class: 'qq-tracks' }, ...trackCards), start),
    overlay.el,
  );

  function setTrack(id: string): void {
    const t = ctx.tracks.find((x) => x.id === id);
    if (!t) return;
    sel.trackId = id;
    sel.laps = lapsByTrack.get(id) ?? clamp(t.laps, 1, 5);
    sync();
  }

  function onCarChange(): void {
    stage.refresh();
    stats.refresh();
    desc.textContent = currentCar(ctx).desc;
    host.showCar(currentCar(ctx), sel.paint);
  }

  function sync(): void {
    const track = ctx.tracks.find((t) => t.id === sel.trackId) ?? ctx.tracks[0];
    if (track) host.setAccent(track.accent);
    mode.set(sel.mode);
    diff.set(sel.difficulty);
    laps.set(sel.laps);
    diffHint.textContent = DIFFS.find((d) => d.v === sel.difficulty)?.hint ?? '';
    trackCards.forEach((c, i) => c.classList.toggle('on', ctx.tracks[i]!.id === sel.trackId));
    startSum.textContent = `${MODE_LABEL[sel.mode]} · ${track ? track.name : ''} · ${sel.laps} 圈`;
    onCarChange();
  }

  function startRace(): void {
    ctx.actions.uiSound('start');
    ctx.actions.startRace();
  }

  return {
    el: root,
    enter(): void {
      if (firstDraw) {
        firstDraw = false;
        lapsByTrack.set(sel.trackId, clamp(sel.laps, 1, 5));
      }
      lobbyBtn.hidden = !ctx.online;
      sync();
      host.attachViewer(stage.slot);
      host.showCar(currentCar(ctx), sel.paint);
    },
    leave(): void {},
  };
}

// ---------------------------------------------------------------- 车库

export function createGarage(ctx: UIContext, host: ScreenHost): Screen {
  const sel = ctx.selections;
  const stage = createStage(ctx, onCarChange);
  const desc = el('p', { class: 'qq-car-desc' });
  const stats = createStats(ctx);
  const chips = ctx.cars.map((car) => {
    const b = el('button', { class: 'qq-car-chip', attrs: { type: 'button' } }, el('span', { text: car.name }), el('i', { class: 'qq-tier', text: car.tier }));
    b.querySelector<HTMLElement>('.qq-tier')!.dataset.tier = car.tier;
    b.addEventListener('click', () => {
      pickCar(ctx, car);
      onCarChange();
    });
    return b;
  });
  const back = el('button', { class: 'qq-btn qq-sm', attrs: { type: 'button', 'data-silent': true }, html: `${icon('back')}返回` });
  back.addEventListener('click', () => {
    ctx.actions.uiSound('back');
    host.go('menu');
  });
  const note = el('span', { class: 'qq-muted' });

  const root = el(
    'div',
    { class: 'qq-screen qq-garage' },
    createBackground(),
    el('header', { class: 'qq-sub-head' }, back, el('div', { class: 'qq-sub-title' }, el('h2', { class: 'qq-title', text: '车库' }), el('span', { text: '挑一辆顺手的车，再换一身涂装' })), note),
    el(
      'main',
      { class: 'qq-garage-main' },
      stage.el,
      el(
        'aside',
        { class: 'qq-panel qq-garage-info qq-scroll' },
        el('span', { class: 'qq-label', text: '车辆' }),
        el('div', { class: 'qq-car-list' }, ...chips),
        desc,
        el('span', { class: 'qq-label', text: '性能' }),
        stats.el,
        el('span', { class: 'qq-label', text: '涂装' }),
        stage.paints,
      ),
    ),
  );

  function onCarChange(): void {
    const car = currentCar(ctx);
    stage.refresh();
    stats.refresh();
    desc.textContent = car.desc;
    chips.forEach((c, i) => c.classList.toggle('on', ctx.cars[i]!.id === sel.carId));
    host.showCar(car, sel.paint);
    const track = ctx.tracks.find((t) => t.id === sel.trackId);
    note.textContent = track ? `下一场：${MODE_LABEL[sel.mode]} · ${track.name}` : '';
  }

  return {
    el: root,
    enter(): void {
      onCarChange();
      host.attachViewer(stage.slot);
      host.showCar(currentCar(ctx), sel.paint);
    },
    leave(): void {},
  };
}

// ---------------------------------------------------------------- 暂停

export function createPause(ctx: UIContext): Screen {
  const settings = createSettingsForm(ctx);
  const help = createHelp();
  settings.el.hidden = true;
  const body = el('div', { class: 'qq-tab-body qq-scroll' }, help, settings.el);
  const tabs = createTabs(
    [
      { id: 'help', label: '操作说明' },
      { id: 'settings', label: '设置' },
    ],
    (id) => {
      help.hidden = id !== 'help';
      settings.el.hidden = id !== 'settings';
    },
  );
  const act = (label: string, ico: keyof typeof UI_ICONS, fn: () => void, cls = ''): HTMLElement => {
    const b = el('button', { class: `qq-btn qq-block ${cls}`, attrs: { type: 'button' }, html: `${icon(ico)}${label}` });
    b.addEventListener('click', fn);
    return b;
  };
  const root = el(
    'div',
    { class: 'qq-screen qq-pause' },
    el('div', { class: 'qq-dim' }),
    el(
      'div',
      { class: 'qq-pause-body' },
      el(
        'nav',
        { class: 'qq-pause-menu' },
        el('div', { class: 'qq-pause-title' }, el('span', { text: '比赛暂停' }), el('small', { text: 'PAUSED' })),
        act('继续', 'play', () => ctx.actions.resume(), 'qq-primary'),
        act('重新开始', 'reset', () => ctx.actions.restart()),
        act('退出比赛', 'home', () => ctx.actions.quit()),
      ),
      el('section', { class: 'qq-panel qq-flat qq-pause-side' }, tabs.el, body),
    ),
  );
  return {
    el: root,
    enter(): void {
      settings.sync();
    },
    leave(): void {},
  };
}

// ---------------------------------------------------------------- 成绩

const RANK_TITLE = ['冠军', '亚军', '季军'];

export function createResults(ctx: UIContext): Screen {
  const head = el('header', { class: 'qq-results-head' });
  const medal = el('section', { class: 'qq-medal' });
  const table = el('section', { class: 'qq-panel qq-flat qq-results-table' });
  const again = el('button', { class: 'qq-btn qq-primary', attrs: { type: 'button' }, html: `${icon('reset')}再来一局` });
  again.addEventListener('click', () => ctx.actions.restart());
  const menu = el('button', { class: 'qq-btn', attrs: { type: 'button', 'data-silent': true }, html: `${icon('home')}返回菜单` });
  menu.addEventListener('click', () => {
    ctx.actions.uiSound('back');
    ctx.actions.toMenu();
  });
  const root = el('div', { class: 'qq-screen qq-results' }, el('div', { class: 'qq-dim' }), el('div', { class: 'qq-results-body' }, head, el('main', { class: 'qq-results-main' }, medal, table), el('footer', { class: 'qq-results-foot' }, again, menu)));

  return {
    el: root,
    enter(data?: unknown): void {
      const r = data as ResultsData | undefined;
      if (!r) return;
      const rank = Math.max(1, r.playerRank);
      head.replaceChildren(
        el('span', { class: 'qq-label', text: '比赛结束' }),
        el('h2', { class: 'qq-title', text: r.trackName }),
        el('p', { text: `${MODE_LABEL[r.mode]} · ${r.laps} 圈` }),
      );
      const stat = (label: string, value: string): HTMLElement => el('div', {}, el('small', { text: label }), el('b', { text: value }));
      medal.className = `qq-medal r${rank <= 3 ? rank : 'n'}`;
      medal.replaceChildren(
        el('div', { class: 'qq-medal-no', text: String(rank) }),
        el('div', { class: 'qq-medal-title', text: RANK_TITLE[rank - 1] ?? '完赛' }),
        el('div', { class: 'qq-results-stats' }, stat('用时', fmtTime(r.time)), r.bestLap > 0 ? stat('最快圈', fmtTime(r.bestLap)) : el('span')),
      );
      table.replaceChildren(
        ...r.standings.map((s, i) => {
          const row = el(
            'div',
            { class: `qq-res-row r${s.rank <= 3 ? s.rank : 'n'}${s.isPlayer ? ' me' : ''}` },
            el('span', { class: 'qq-res-rank', text: String(s.rank) }),
            el('i', { class: 'qq-res-dot' }),
            el('span', { class: 'qq-res-name' }, s.name, s.isPlayer ? el('i', { text: '我' }) : null),
            el('span', { class: 'qq-res-time' }, s.finished ? null : el('small', { text: '≈' }), fmtTime(s.time)),
          );
          row.style.setProperty('--i', String(i));
          (row.querySelector('.qq-res-dot') as HTMLElement).style.setProperty('--c', s.paint);
          return row;
        }),
      );
    },
    leave(): void {},
  };
}

// ---------------------------------------------------------------- 加载

export function createLoading(): Screen & { setProgress(ratio: number, label?: string): void } {
  const fill = el('i');
  const pct = el('div', { class: 'qq-load-pct', text: '0%' });
  const label = el('div', { class: 'qq-load-label', text: '正在加载' });
  const tip = el('div', { class: 'qq-load-tip' });
  const root = el(
    'div',
    { class: 'qq-screen qq-loading' },
    createBackground(),
    el('div', { class: 'qq-center' }, createLogo(), el('div', { class: 'qq-load-bar' }, fill), pct, label, tip),
  );
  let tipTimer = 0;
  let tipIndex = Math.floor(Math.random() * TIPS.length);
  const showTip = (): void => {
    tip.textContent = `提示：${TIPS[tipIndex % TIPS.length]}`;
    tipIndex++;
  };
  return {
    el: root,
    enter(): void {
      showTip();
      tipTimer = window.setInterval(showTip, 3600);
    },
    leave(): void {
      window.clearInterval(tipTimer);
    },
    setProgress(ratio: number, text?: string): void {
      const p = clamp(ratio, 0, 1);
      fill.style.transform = `scaleX(${p})`;
      pct.textContent = `${Math.round(p * 100)}%`;
      if (text !== undefined) label.textContent = text;
    },
  };
}

// ---------------------------------------------------------------- 错误

export function createError(ctx: UIContext): Screen {
  const msg = el('p', { class: 'qq-err-msg' });
  const back = el('button', { class: 'qq-btn qq-primary', attrs: { type: 'button' }, html: `${icon('home')}返回菜单` });
  back.addEventListener('click', () => ctx.actions.toMenu());
  const reload = el('button', { class: 'qq-btn', attrs: { type: 'button' }, html: `${icon('reset')}刷新页面` });
  reload.addEventListener('click', () => location.reload());
  const root = el(
    'div',
    { class: 'qq-screen qq-error' },
    createBackground(),
    el('div', { class: 'qq-center' }, el('div', { class: 'qq-panel qq-flat qq-err-box' }, el('span', { class: 'qq-ico qq-err-icon', html: UI_ICONS.warn }), el('h2', { class: 'qq-title', text: '出错了' }), msg, el('div', { class: 'qq-err-actions' }, back, reload))),
  );
  return {
    el: root,
    enter(data?: unknown): void {
      const m = (data as { message?: string } | undefined)?.message;
      msg.textContent = m && m.trim() ? m : '游戏运行中遇到了问题。';
    },
    leave(): void {},
  };
}

// ---------------------------------------------------------------- 联机大厅

export function createLobby(ctx: UIContext, host: ScreenHost): Screen {
  const slot = el('div', { class: 'qq-lobby-slot' });
  const back = el('button', { class: 'qq-btn qq-sm', attrs: { type: 'button', 'data-silent': true }, html: `${icon('back')}返回` });
  back.addEventListener('click', () => {
    ctx.actions.uiSound('back');
    // 返回要真的退出房间：只切界面的话人还留在房间里，房主开赛会把正在跑的单机比赛顶掉
    ctx.actions.leaveLobby();
  });
  const root = el(
    'div',
    { class: 'qq-screen qq-lobby' },
    createBackground(),
    el('header', { class: 'qq-lobby-head' }, back, el('h2', { class: 'qq-title', text: '联机对战' })),
    slot,
  );
  let handle: { dispose(): void } | null = null;
  return {
    el: root,
    enter(): void {
      slot.replaceChildren();
      try {
        handle = ctx.actions.createLobby(slot);
      } catch (err) {
        console.error(err);
        handle = null;
      }
      if (!handle) {
        slot.append(el('div', { class: 'qq-lobby-empty' }, el('span', { class: 'qq-ico', html: UI_ICONS.lock }), el('span', { text: '联机暂不可用' })));
      }
    },
    leave(): void {
      handle?.dispose();
      handle = null;
      slot.replaceChildren();
    },
  };
}
