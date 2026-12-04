import { ITEM_NAMES } from '../sim/items';
import type { HudSnapshot, ItemId, RaceEvent } from '../sim/types';
import { Flag, TextSlot, clamp, el, fmtTime, replay } from './dom';
import { ITEM_ICONS, UI_ICONS } from './icons';
import { Minimap } from './minimap';
import { TouchControls } from './touch';
import type { HudView, UIContext } from './types';

/** 表盘刻度上限 km/h：顶级车开氮气约 300 */
const DIAL_MAX = 320;
const SEGMENTS = 30;
const FLOATS = 4;
const TOASTS = 3;
/** 一条飘字从出现到消失的时长（毫秒） */
const FLOAT_MS = 1150;
/** 上下两条飘字之间留的空隙（设计稿像素） */
const FLOAT_GAP = 10;
/** 飘字占的高度（设计稿像素，line-height 为 1）。手机横屏下三种大小统一成 50 */
const FLOAT_H: Record<FloatStyle['size'], number> = { '': 60, 'qq-sm': 40, 'qq-lg': 78 };
const FLOAT_H_COMPACT = 50;

const OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const IN = 'cubic-bezier(0.42, 0, 1, 1)';

interface FloatStyle {
  text: string;
  color: string;
  glow: string;
  size: '' | 'qq-sm' | 'qq-lg';
}

/** 各种喷的飘字。颜色和大小按「越强越大」排 */
const BOOST_FLOAT: Record<string, FloatStyle> = {
  drift: { text: '漂移', color: '#ffffff', glow: 'rgba(255, 61, 127, 0.9)', size: 'qq-sm' },
  mini: { text: '小喷', color: '#c8f6ff', glow: 'rgba(39, 215, 255, 0.95)', size: '' },
  double: { text: '双喷', color: '#8aecff', glow: 'rgba(47, 111, 237, 1)', size: 'qq-lg' },
  duanwei: { text: '段位喷', color: '#ead9ff', glow: 'rgba(155, 107, 255, 1)', size: 'qq-lg' },
  land: { text: '落地喷', color: '#d2ffed', glow: 'rgba(61, 255, 176, 0.95)', size: '' },
  wall: { text: '撞墙喷', color: '#ffe9a8', glow: 'rgba(255, 194, 51, 0.95)', size: '' },
  start: { text: '超级起步', color: '#fff3b0', glow: 'rgba(255, 170, 40, 1)', size: 'qq-lg' },
  nitro: { text: '氮气', color: '#ffe9a8', glow: 'rgba(255, 90, 60, 1)', size: 'qq-lg' },
  pad: { text: '加速带', color: '#c8f6ff', glow: 'rgba(39, 215, 255, 0.9)', size: 'qq-sm' },
  magnet: { text: '磁铁加速', color: '#d2ffed', glow: 'rgba(61, 255, 176, 0.95)', size: '' },
  overtake: { text: '超越', color: '#fff3b0', glow: 'rgba(255, 170, 40, 1)', size: '' },
  reset: { text: '复位', color: '#ffffff', glow: 'rgba(150, 185, 255, 0.9)', size: 'qq-sm' },
};

function mix(a: [number, number, number], b: [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i]! - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** 表盘刻度颜色：青 → 亮青 → 琥珀 → 粉红，越快越热 */
function segColor(t: number): string {
  const cyan: [number, number, number] = [39, 215, 255];
  const ice: [number, number, number] = [122, 240, 255];
  const amber: [number, number, number] = [255, 194, 51];
  const pink: [number, number, number] = [255, 61, 127];
  if (t < 0.55) return mix(cyan, ice, t / 0.55);
  if (t < 0.8) return mix(ice, amber, (t - 0.55) / 0.25);
  return mix(amber, pink, (t - 0.8) / 0.2);
}

function dialSvg(): string {
  const cx = 100;
  const cy = 104;
  const r = 86;
  let out = '<svg viewBox="0 0 200 116" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">';
  for (let i = 0; i < SEGMENTS; i++) {
    const a0 = ((180 + i * 6 + 0.9) * Math.PI) / 180;
    const a1 = ((180 + (i + 1) * 6 - 0.9) * Math.PI) / 180;
    const x0 = (cx + r * Math.cos(a0)).toFixed(2);
    const y0 = (cy + r * Math.sin(a0)).toFixed(2);
    const x1 = (cx + r * Math.cos(a1)).toFixed(2);
    const y1 = (cy + r * Math.sin(a1)).toFixed(2);
    out += `<path class="qq-dseg" stroke="${segColor(i / (SEGMENTS - 1))}" stroke-width="12" d="M${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}"/>`;
  }
  for (const v of [0, 100, 200, 300]) {
    const a = ((180 + (v / DIAL_MAX) * 180) * Math.PI) / 180;
    const x = (cx + 99 * Math.cos(a)).toFixed(2);
    const y = (cy + 99 * Math.sin(a) + 2.6).toFixed(2);
    out += `<text x="${x}" y="${y}" text-anchor="middle" font-size="7.5" fill="rgba(255,255,255,0.6)">${v}</text>`;
  }
  return `${out}</svg>`;
}

function bottleSvg(): string {
  return (
    '<svg viewBox="0 0 20 52" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path d="M7 9h6v5l3 4v27a4 4 0 01-4 4H8a4 4 0 01-4-4V18l3-4z" fill="rgba(6,10,24,0.66)" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path class="fill" d="M5.5 24h9v21a2.5 2.5 0 01-2.5 2.5H8A2.5 2.5 0 015.5 45z" fill="#ff7a3c"/>' +
    '<path class="fill" d="M5.5 24h9v10h-9z" fill="#ffd23f"/>' +
    '<rect x="6.5" y="3" width="7" height="6" rx="1.5" fill="currentColor"/>' +
    '</svg>'
  );
}

function animate(node: HTMLElement, frames: Keyframe[], ms: number): Animation | null {
  if (typeof node.animate !== 'function') return null;
  return node.animate(frames, { duration: ms, fill: 'both' });
}

interface TagNode {
  el: HTMLElement;
  rank: TextSlot;
  name: TextSlot;
  x: number;
  y: number;
  vis: boolean;
  paint: string;
  /** 最后一次在 view.tags 里出现是哪一帧；落后于当前帧的节点会被回收 */
  seen: number;
}

/**
 * 比赛 HUD。
 * update() 每帧调用：所有写入都先和上一次比较，值没变就不碰 DOM。
 * 会动的元素只用 transform / opacity（CSS 动画或 Web Animations）。
 */
export class Hud {
  readonly el: HTMLElement;
  private touch: TouchControls;
  private map = new Minimap();
  private on = false;

  // 状态（用来判断「新的一场比赛」和「值变没变」）
  private playerId = -1;
  private lastTime = 0;
  private lastPhase = '';
  private touchOn = false;
  private lastItem: ItemId | null | undefined = undefined;
  private lastRank = 0;
  private lit = 0;
  private tipDeg = -90;
  private gaugeQ = -1;
  private fpsAt = -Infinity;
  private spectating = false;
  /** 联机比赛的「退出」按钮和它的二次确认计时 */
  private quitBtn: HTMLElement | null = null;
  private quitTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private frame = 0;

  // 节点
  private root: Record<'touch' | 'nitro' | 'boost' | 'stun' | 'wrong' | 'itemMode' | 'fog' | 'shock' | 'spectating' | 'online', Flag>;
  private rankBox: HTMLElement;
  private rankNo: TextSlot;
  private rankTotal: TextSlot;
  private lapNo: TextSlot;
  private lapTotal: TextSlot;
  private spectateName: TextSlot;
  private time: TextSlot;
  private lapTime: TextSlot;
  private best: TextSlot;
  private speed: TextSlot;
  private tip: HTMLElement;
  private segs: HTMLElement[] = [];
  private bar: HTMLElement;
  private bottles: Flag[];
  private barFull: Flag;
  private chips: Record<'drift' | 'boost' | 'nitro' | 'shield' | 'shock', Flag>;
  private wrongSign: Flag;
  private fpsBox: HTMLElement;
  private fpsOn: Flag;
  private fps: TextSlot;
  private count: HTMLElement;
  private floats: HTMLElement[] = [];
  private floatAnims: (Animation | null)[] = [];
  /** 每个飘字位当前那条的高度、中心离基准线的距离（设计稿像素）和消失时刻（performance.now()） */
  private floatH: number[] = new Array<number>(FLOATS).fill(0);
  private floatRow: number[] = new Array<number>(FLOATS).fill(0);
  private floatUntil: number[] = new Array<number>(FLOATS).fill(0);
  private banner: HTMLElement;
  private bannerTitle: TextSlot;
  private bannerDetail: TextSlot;
  private bannerAnim: Animation | null = null;
  private finish: HTMLElement;
  private finishRank: TextSlot;
  private finishTime: TextSlot;
  private toasts: HTMLElement[] = [];
  private toastAnims: (Animation | null)[] = [];
  private toastNext = 0;
  private item: HTMLElement;
  private itemIco: HTMLElement;
  private itemName: TextSlot;
  private flash: HTMLElement;
  private tagLayer: HTMLElement;
  private tags = new Map<number, TagNode>();

  constructor(private ctx: UIContext) {
    const num = (cls: string): HTMLElement => el('span', { class: `qq-num ${cls}` });
    const label = (text: string): HTMLElement => el('span', { class: 'qq-hud-label', text });

    // 名次、圈数、时速的数字用 b / i 标签，样式直接按标签选
    this.rankBox = el('div', { class: 'qq-hud-box qq-rank' }, label('名次'), el('div', { class: 'qq-rank-no' }, el('b', { class: 'qq-num' }), el('i', { class: 'qq-num' })));
    this.rankNo = new TextSlot(this.rankBox.querySelector('b')!);
    this.rankTotal = new TextSlot(this.rankBox.querySelector('i')!);
    const lapBox = el('div', { class: 'qq-hud-box qq-lap' }, label('圈数'), el('div', { class: 'qq-lap-no' }, el('b', { class: 'qq-num' }), el('i', { class: 'qq-num' })));
    this.lapNo = new TextSlot(lapBox.querySelector('b')!);
    this.lapTotal = new TextSlot(lapBox.querySelector('i')!);
    // 观战标记：只在联机观战时出现，名字是被跟的那辆车（排行榜第一名）
    const spectate = el('div', { class: 'qq-spectate' }, el('span', { class: 'qq-ico', html: UI_ICONS.eye }), el('span', { text: '观战中 · 跟车：' }), el('b'));
    this.spectateName = new TextSlot(spectate.querySelector('b')!);

    const timeBox = el('div', { class: 'qq-time qq-num' });
    const lapTimeBox = num('qq-lap-time');
    const bestBox = num('qq-best');
    const wrong = el('div', { class: 'qq-wrong' }, el('span', { class: 'qq-ico', html: UI_ICONS.warn }), el('span', { text: '逆行！请掉头' }));
    this.time = new TextSlot(timeBox);
    this.lapTime = new TextSlot(lapTimeBox);
    this.best = new TextSlot(bestBox);
    this.wrongSign = new Flag(wrong, 'qq-on');

    this.fpsBox = el('div', { class: 'qq-fps qq-num' });
    this.fpsOn = new Flag(this.fpsBox, 'qq-on');
    this.fps = new TextSlot(this.fpsBox);

    this.count = el('div', { class: 'qq-count' });
    for (let i = 0; i < FLOATS; i++) this.floats.push(el('div', { class: 'qq-float' }));
    this.banner = el('div', { class: 'qq-banner' }, el('b'), el('span', { class: 'qq-num' }));
    this.bannerTitle = new TextSlot(this.banner.querySelector('b')!);
    this.bannerDetail = new TextSlot(this.banner.querySelector('span')!);
    this.finish = el('div', { class: 'qq-finish' }, el('small', { text: '完赛' }), el('b'), el('span', { class: 'qq-num' }));
    this.finishRank = new TextSlot(this.finish.querySelector('b')!);
    this.finishTime = new TextSlot(this.finish.querySelector('span')!);

    for (let i = 0; i < TOASTS; i++) {
      const t = el('div', { class: 'qq-toast' }, el('span', { class: 'qq-ico' }), el('span', { class: 'qq-toast-text' }));
      this.toasts.push(t);
    }

    this.itemIco = el('span', { class: 'qq-item-ico', html: UI_ICONS.item });
    this.item = el('div', { class: 'qq-item' }, el('div', { class: 'qq-item-box' }, this.itemIco), el('span', { class: 'qq-item-name' }), el('span', { class: 'qq-item-key', text: '空格' }));
    this.itemName = new TextSlot(this.item.querySelector<HTMLElement>('.qq-item-name')!);

    const dial = el('div', { class: 'qq-dial', html: dialSvg() });
    this.segs = [...dial.querySelectorAll<HTMLElement>('.qq-dseg')];
    this.tip = el('div', { class: 'qq-dial-tip' });
    this.bar = el('i');
    const speedBox = el('div', { class: 'qq-speed' }, el('b', { class: 'qq-num' }), el('i', { text: 'km/h' }));
    this.speed = new TextSlot(speedBox.querySelector('b')!);
    const nitroBar = el('div', { class: 'qq-bar qq-warm qq-nitrobar' }, this.bar, el('b'));
    this.barFull = new Flag(nitroBar, 'qq-full');
    dial.append(this.tip, speedBox, nitroBar);
    const bottleEls = [el('span', { class: 'qq-bottle', html: bottleSvg() }), el('span', { class: 'qq-bottle', html: bottleSvg() })];
    this.bottles = [new Flag(bottleEls[0]!, 'on'), new Flag(bottleEls[1]!, 'on')];
    const chip = (cls: string, text: string): HTMLElement => el('span', { class: `qq-chip qq-chip-${cls}`, text });
    const chipEls = { drift: chip('drift', '漂移'), boost: chip('boost', '小喷'), nitro: chip('nitro', '氮气'), shield: chip('shield', '护盾'), shock: chip('shock', '电击') };
    this.chips = {
      drift: new Flag(chipEls.drift, 'on'),
      boost: new Flag(chipEls.boost, 'on'),
      nitro: new Flag(chipEls.nitro, 'on'),
      shield: new Flag(chipEls.shield, 'on'),
      shock: new Flag(chipEls.shock, 'on'),
    };

    this.flash = el('div', { class: 'qq-fx qq-fx-flash' });
    this.tagLayer = el('div', { class: 'qq-tags' });
    this.touch = new TouchControls(ctx.actions);
    const stars = el('div', { class: 'qq-stars' });
    for (let i = 0; i < 3; i++) {
      const star = el('i', {}, el('b', { html: UI_ICONS.star }));
      star.style.setProperty('--i', String(i));
      stars.append(star);
    }

    this.el = el(
      'div',
      { class: 'qq-hud' },
      el('div', { class: 'qq-fx qq-fx-boost' }),
      el('div', { class: 'qq-fx qq-fx-nitro' }),
      el('div', { class: 'qq-fx qq-fx-wrong' }),
      el('div', { class: 'qq-fx qq-fx-stun' }),
      el('div', { class: 'qq-fx qq-fx-shock' }, el('span', { class: 'qq-zap qq-zap-l', html: ITEM_ICONS.lightning }), el('span', { class: 'qq-zap qq-zap-r', html: ITEM_ICONS.lightning })),
      el('div', { class: 'qq-fx qq-fx-fog' }),
      this.flash,
      stars,
      this.tagLayer,
      el('div', { class: 'qq-tl' }, this.rankBox, lapBox, spectate),
      this.map.el,
      el('div', { class: 'qq-timer' }, timeBox, el('div', { class: 'qq-times' }, el('span', {}, '本圈', lapTimeBox), el('span', {}, '最快', bestBox)), wrong),
      el(
        'div',
        { class: 'qq-tr' },
        el('div', { class: 'qq-quit-btn', attrs: { 'data-act': 'quit' } }, '退出'),
        el('div', { class: 'qq-reset-btn', attrs: { 'data-act': 'reset' }, html: `<span class="qq-ico">${UI_ICONS.reset}</span>` }),
        el('div', { class: 'qq-pause-btn', attrs: { 'data-act': 'pause' }, html: `<span class="qq-ico">${UI_ICONS.pause}</span>` }),
        this.fpsBox,
      ),
      el('div', { class: 'qq-center' }, this.count, ...this.floats, this.banner, this.finish),
      el('div', { class: 'qq-toasts' }, ...this.toasts),
      this.item,
      el('div', { class: 'qq-gauge' }, el('div', { class: 'qq-bottles' }, ...bottleEls), dial, el('div', { class: 'qq-chips' }, chipEls.drift, chipEls.boost, chipEls.nitro, chipEls.shield, chipEls.shock)),
      this.touch.el,
    );
    this.root = {
      touch: new Flag(this.el, 'qq-touch'),
      nitro: new Flag(this.el, 'qq-nitro-on'),
      boost: new Flag(this.el, 'qq-boost-on'),
      stun: new Flag(this.el, 'qq-stunned'),
      wrong: new Flag(this.el, 'qq-wrongway'),
      itemMode: new Flag(this.el, 'qq-item-mode'),
      fog: new Flag(this.el, 'qq-fogged'),
      shock: new Flag(this.el, 'qq-shocked'),
      spectating: new Flag(this.el, 'qq-spectating'),
      online: new Flag(this.el, 'qq-online'),
    };

    // 右上角两个按钮：复位按住生效，暂停点一下
    const tr = this.el.querySelector<HTMLElement>('.qq-tr')!;
    const reset = tr.querySelector<HTMLElement>('.qq-reset-btn')!;
    reset.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        reset.setPointerCapture(e.pointerId);
      } catch {
        // 忽略
      }
      ctx.actions.virtualKey('reset', true);
      reset.classList.add('on');
    });
    const resetUp = (): void => {
      ctx.actions.virtualKey('reset', false);
      reset.classList.remove('on');
    };
    reset.addEventListener('pointerup', resetUp);
    reset.addEventListener('pointercancel', resetUp);
    reset.addEventListener('lostpointercapture', resetUp);
    tr.querySelector<HTMLElement>('.qq-pause-btn')!.addEventListener('click', () => ctx.actions.pause());

    // 联机不能暂停，右上角多一个「退出」：点两下才真的退出，免得手滑
    this.quitBtn = tr.querySelector<HTMLElement>('.qq-quit-btn')!;
    this.quitBtn.addEventListener('click', () => {
      if (!this.quitBtn!.classList.contains('armed')) {
        this.quitBtn!.classList.add('armed');
        this.quitBtn!.textContent = '确认退出';
        this.quitTimer = setTimeout(() => this.disarmQuit(), 3000);
        return;
      }
      this.disarmQuit();
      ctx.actions.quit();
    });
  }

  /** 退出按钮恢复成「退出」：没点第二下就过期，或者比赛画面关掉 */
  private disarmQuit(): void {
    if (this.quitTimer) clearTimeout(this.quitTimer);
    this.quitTimer = 0;
    if (this.quitBtn) {
      this.quitBtn.classList.remove('armed');
      this.quitBtn.textContent = '退出';
    }
  }

  show(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle('qq-on', on);
    if (on) this.resize();
    else {
      this.touch.releaseAll();
      this.disarmQuit();
    }
  }

  /** 新的一场比赛：清掉上一场留下的飘字、横幅、状态 */
  reset(): void {
    for (let i = 0; i < FLOATS; i++) {
      this.floatAnims[i]?.cancel();
      this.floatAnims[i] = null;
      this.floats[i]!.style.opacity = '0';
    }
    this.floatUntil.fill(0);
    for (let i = 0; i < TOASTS; i++) {
      this.toastAnims[i]?.cancel();
      this.toastAnims[i] = null;
      this.toasts[i]!.style.opacity = '0';
    }
    this.bannerAnim?.cancel();
    this.bannerAnim = null;
    this.banner.style.opacity = '0';
    this.finish.classList.remove('qq-on');
    this.count.classList.remove('qq-run', 'qq-go');
    for (const n of this.tags.values()) {
      n.vis = false;
      n.el.style.opacity = '0';
    }
    this.lastTime = 0;
    this.lastPhase = '';
    this.lastItem = undefined;
    this.lastRank = 0;
    this.playerId = -1;
  }

  resize(): void {
    if (!this.on) return;
    this.map.layout();
    this.touch.layout();
  }

  /** 每帧：把快照和视图数据刷到界面上 */
  update(s: HudSnapshot, v: HudView): void {
    // 比赛时间只会往前走；倒流或回到发车格 = 换了一场新比赛
    if (s.time < this.lastTime - 0.25 || (s.phase === 'grid' && this.lastPhase !== '' && this.lastPhase !== 'grid')) this.reset();
    this.lastTime = s.time;
    this.lastPhase = s.phase;
    if (!this.on) return;

    // 观战：本机没有参赛。隐藏只属于玩家的部件，圈数改看被跟的那辆车（排行榜第一名）
    if (s.spectating !== this.spectating) {
      this.spectating = s.spectating;
      if (s.spectating) this.touch.releaseAll();
    }
    this.root.spectating.set(s.spectating);
    const lead = s.spectating ? s.standings[0] : undefined;
    if (lead) this.spectateName.set(lead.name);

    // 名次 / 圈数
    if (s.rank !== this.lastRank) {
      const up = this.lastRank > 0 && s.rank < this.lastRank;
      this.lastRank = s.rank;
      this.rankBox.dataset.rank = String(s.rank);
      if (up) replay(this.rankBox, 'qq-pop');
    }
    this.rankNo.set(String(s.rank));
    this.rankTotal.set(`/${s.total}`);
    this.lapNo.set(String(lead ? lead.lap : s.lap));
    this.lapTotal.set(`/${s.totalLaps}`);

    // 计时
    this.time.set(fmtTime(s.time, true));
    this.lapTime.set(fmtTime(s.lapTime));
    this.best.set(s.bestLap > 0 ? fmtTime(s.bestLap) : '--:--.--');

    // 时速：数字、指针、点亮的刻度
    const kmh = Math.max(0, s.speedKmh);
    this.speed.set(String(Math.round(kmh)));
    const deg = Math.round((-90 + clamp(kmh / DIAL_MAX, 0, 1) * 180) * 2) / 2;
    if (deg !== this.tipDeg) {
      this.tipDeg = deg;
      this.tip.style.transform = `rotate(${deg}deg)`;
    }
    const lit = clamp(Math.round((kmh / DIAL_MAX) * SEGMENTS), 0, SEGMENTS);
    if (lit !== this.lit) {
      const lo = Math.min(lit, this.lit);
      const hi = Math.max(lit, this.lit);
      for (let i = lo; i < hi; i++) this.segs[i]!.classList.toggle('on', i < lit);
      this.lit = lit;
    }

    // 氮气：集气条、氮气瓶、状态
    const g = Math.round(clamp(s.nitroGauge, 0, 1) * 400) / 400;
    if (g !== this.gaugeQ) {
      this.gaugeQ = g;
      this.bar.style.transform = `scaleX(${g})`;
    }
    this.barFull.set(g >= 0.999);
    this.bottles[0]!.set(s.nitroCount >= 1);
    this.bottles[1]!.set(s.nitroCount >= 2);
    this.root.nitro.set(s.nitroActive);
    this.root.boost.set(s.boostActive);
    this.chips.nitro.set(s.nitroActive);
    this.chips.boost.set(s.boostActive);
    this.chips.drift.set(s.drifting);
    this.chips.shield.set(s.shield);
    this.chips.shock.set(s.shocked);

    // 逆行 / 眩晕 / 迷雾 / 电击
    this.root.wrong.set(s.wrongWay);
    this.wrongSign.set(s.wrongWay);
    this.root.stun.set(s.stunned);
    this.root.fog.set(s.fogged);
    this.root.shock.set(s.shocked);

    // 道具槽：只在道具模式显示，模式由 RaceView 直接给
    this.root.itemMode.set(v.mode === 'item');
    this.root.online.set(v.online);
    if (s.item !== this.lastItem) {
      const had = this.lastItem;
      this.lastItem = s.item;
      if (s.item) {
        this.itemIco.innerHTML = ITEM_ICONS[s.item];
        this.itemName.set(ITEM_NAMES[s.item]);
        this.touch.setItemIcon(ITEM_ICONS[s.item]);
      } else {
        this.itemIco.innerHTML = UI_ICONS.item;
        this.itemName.set('道具');
        this.touch.setItemIcon(null);
      }
      this.item.classList.toggle('has', s.item !== null);
      if (s.item && s.item !== had) replay(this.item, 'qq-pop');
    }

    // 小地图：静态层只在赛道变了时重画，这里只画点
    this.map.setData(v.minimap, v.bounds, this.accent());
    this.map.draw(v.cars, performance.now());

    // 其它车头顶的名牌：用 transform 定位
    const layer = this.tagLayer;
    const frame = ++this.frame;
    for (const t of v.tags) {
      let n = this.tags.get(t.id);
      if (!n) {
        const box = el('div', { class: 'qq-tag' }, el('b', { class: 'qq-num' }), el('i'), el('span'));
        layer.append(box);
        n = { el: box, rank: new TextSlot(box.querySelector('b')!), name: new TextSlot(box.querySelector('span')!), x: -1, y: -1, vis: false, paint: '', seen: frame };
        this.tags.set(t.id, n);
      }
      n.seen = frame;
      n.rank.set(String(t.rank));
      n.name.set(t.name);
      const car = v.cars.find((c) => c.id === t.id);
      if (car && car.paint !== n.paint) {
        n.paint = car.paint;
        n.el.style.setProperty('--c', car.paint);
      }
      if (t.visible !== n.vis) {
        n.vis = t.visible;
        n.el.style.opacity = t.visible ? '1' : '0';
      }
      if (t.visible) {
        const x = Math.round(t.x);
        const y = Math.round(t.y);
        if (x !== n.x || y !== n.y) {
          n.x = x;
          n.y = y;
          n.el.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
        }
      }
    }
    // 这一帧没再出现的车（联机时中途退出的玩家）：名牌不能留在原地
    for (const [id, n] of this.tags) {
      if (n.seen === frame) continue;
      n.el.remove();
      this.tags.delete(id);
    }

    // 触屏按键（观战时没有可操作的东西）
    const touch = v.touch && !s.spectating;
    if (touch !== this.touchOn) {
      this.touchOn = touch;
      this.root.touch.set(touch);
      if (touch) this.touch.layout();
    }

    // 帧率：最多每秒刷 4 次
    const showFps = this.ctx.settings.showFps;
    this.fpsOn.set(showFps);
    if (showFps) {
      const now = performance.now();
      if (now - this.fpsAt > 250) {
        this.fpsAt = now;
        this.fps.set(`${Math.round(v.fps)} FPS`);
      }
    }
  }

  /** 比赛事件 → 倒计时、飘字、横幅、道具提示。只处理和玩家有关的 */
  event(ev: RaceEvent, s: HudSnapshot): void {
    const me = s.standings.find((x) => x.isPlayer)?.id ?? this.playerId;
    this.playerId = me;
    switch (ev.type) {
      case 'countdown':
        this.countdown(String(ev.n), false);
        break;
      case 'go':
        this.countdown('出发！', true);
        break;
      case 'boost':
        if (ev.racer === me) this.float(BOOST_FLOAT[ev.kind] ?? BOOST_FLOAT.mini!);
        break;
      case 'driftStart':
        if (ev.racer === me) this.float(BOOST_FLOAT.drift!);
        break;
      case 'lap':
        // 跑完最后一圈时 sim 会同时发 lap 和 finish：那一圈交给完赛横幅，不再弹「最后一圈」
        if (ev.racer === me && ev.lap < s.totalLaps) {
          const last = ev.lap + 1 >= s.totalLaps;
          this.showBanner(last ? '最后一圈' : `第 ${ev.lap + 1} 圈`, fmtTime(ev.lapTime), ev.best);
        }
        break;
      case 'finish':
        if (ev.racer === me) {
          this.finishRank.set(`第 ${ev.rank} 名`);
          this.finishTime.set(fmtTime(ev.time));
          replay(this.finish, 'qq-on');
        } else {
          this.toast(UI_ICONS.flag, `${this.nameOf(s, ev.racer)} 完赛`, '');
        }
        break;
      case 'overtake':
        if (ev.racer === me) this.float({ ...BOOST_FLOAT.overtake!, text: `超越 · 第 ${ev.to} 名` });
        break;
      case 'reset':
        if (ev.racer === me) this.float(BOOST_FLOAT.reset!);
        break;
      case 'itemPickup':
        if (ev.racer === me) this.toast(ITEM_ICONS[ev.item], `获得 ${ITEM_NAMES[ev.item]}`, 'qq-good');
        break;
      case 'itemUse':
        if (ev.racer === me) this.toast(ITEM_ICONS[ev.item], `使用 ${ITEM_NAMES[ev.item]}`, '');
        break;
      case 'itemHit':
        if (ev.racer === me) {
          this.toast(ITEM_ICONS[ev.item], `被 ${this.nameOf(s, ev.by)} 的${ITEM_NAMES[ev.item]}击中`, 'qq-bad');
          animate(this.flash, [{ opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { opacity: 0 }], 480);
        } else if (ev.by === me) {
          this.toast(ITEM_ICONS[ev.item], `${ITEM_NAMES[ev.item]}命中 ${this.nameOf(s, ev.racer)}`, 'qq-good');
        }
        break;
      case 'shieldBlock':
        if (ev.racer === me) this.toast(ITEM_ICONS.shield, '护盾挡下了攻击', 'qq-good');
        break;
      default:
        break;
    }
  }

  private accent(): string {
    const t = this.ctx.tracks.find((x) => x.id === this.ctx.selections.trackId);
    return t ? t.accent : '#27d7ff';
  }

  private nameOf(s: HudSnapshot, id: number): string {
    return s.standings.find((x) => x.id === id)?.name ?? '对手';
  }

  private countdown(text: string, go: boolean): void {
    this.count.textContent = text;
    this.count.classList.toggle('qq-go', go);
    replay(this.count, 'qq-run');
  }

  private float(style: FloatStyle): void {
    const now = performance.now();
    // 找一个空位；四个都在用就顶掉最早的那条
    let i = 0;
    let oldest = Infinity;
    for (let k = 0; k < FLOATS; k++) {
      const until = this.floatUntil[k]!;
      if (until <= now) {
        i = k;
        break;
      }
      if (until < oldest) {
        oldest = until;
        i = k;
      }
    }
    // 叠在还没消失的飘字下面：排在最下面那条的下沿之下，谁也不盖谁。
    // 不能从基准线往下推算：上面那条自己可能已经是第二行（它出现时上面还有一条）
    const compact = this.el.parentElement?.classList.contains('qq-compact') ?? false;
    const height = (k: number): number => (compact ? FLOAT_H_COMPACT : this.floatH[k]!);
    const h = compact ? FLOAT_H_COMPACT : FLOAT_H[style.size];
    let bottom = -Infinity;
    for (let k = 0; k < FLOATS; k++) {
      if (k === i || this.floatUntil[k]! <= now) continue;
      bottom = Math.max(bottom, this.floatRow[k]! + height(k) / 2);
    }
    const row = bottom === -Infinity ? 0 : bottom + FLOAT_GAP + h / 2;

    const node = this.floats[i]!;
    node.textContent = style.text;
    node.className = `qq-float ${style.size}`;
    node.style.setProperty('--fc', style.color);
    node.style.setProperty('--fg', style.glow);
    node.style.setProperty('--row', row.toFixed(1));
    this.floatAnims[i]?.cancel();
    this.floatH[i] = FLOAT_H[style.size];
    this.floatRow[i] = row;
    this.floatUntil[i] = now + FLOAT_MS;
    this.floatAnims[i] = animate(
      node,
      [
        { opacity: 0, transform: 'translate(-50%,-50%) scale(1.35)', easing: OUT },
        { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.16 },
        { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.68, easing: IN },
        // 离场只在自己那一行里上浮一点（不超过行间空隙），不串到上一行
        { opacity: 0, transform: 'translate(-50%,-62%) scale(0.94)' },
      ],
      FLOAT_MS,
    );
  }

  private showBanner(title: string, detail: string, best: boolean): void {
    this.bannerTitle.set(title);
    this.bannerDetail.set(best ? `最快圈 ${detail}` : detail);
    this.banner.classList.toggle('qq-best', best);
    this.bannerAnim?.cancel();
    this.bannerAnim = animate(
      this.banner,
      [
        { opacity: 0, transform: 'translateX(-50%) translateX(calc(var(--u) * 120))', easing: OUT },
        { opacity: 1, transform: 'translateX(-50%)', offset: 0.1 },
        { opacity: 1, transform: 'translateX(-50%)', offset: 0.86, easing: IN },
        { opacity: 0, transform: 'translateX(-50%) translateX(calc(var(--u) * -120))' },
      ],
      2600,
    );
  }

  private toast(icon: string, text: string, cls: string): void {
    const i = this.toastNext;
    this.toastNext = (i + 1) % TOASTS;
    const node = this.toasts[i]!;
    node.className = `qq-toast ${cls}`;
    node.querySelector<HTMLElement>('.qq-ico')!.innerHTML = icon;
    node.querySelector<HTMLElement>('.qq-toast-text')!.textContent = text;
    this.toastAnims[i]?.cancel();
    this.toastAnims[i] = animate(
      node,
      [
        { opacity: 0, transform: 'translateX(calc(var(--u) * -40))', easing: OUT },
        { opacity: 1, transform: 'none', offset: 0.07 },
        { opacity: 1, transform: 'none', offset: 0.88, easing: IN },
        { opacity: 0, transform: 'translateX(calc(var(--u) * -20))' },
      ],
      2600,
    );
  }

  dispose(): void {
    this.touch.dispose();
    this.reset();
    this.el.remove();
  }
}
