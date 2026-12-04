/**
 * 界面预览页（只在开发时用，不进生产构建）。
 *
 *   /dev/ui.html?screen=menu|garage|race|results|pause|lobby|loading|error
 *     &sim=1        race 界面下用合成的快照和事件驱动 HUD（不带则停在 &t= 指定的时刻）
 *     &t=12.3       时间轴上的时刻（秒）。sim=1 时是起始时刻；freeze=1 时停在这个时刻
 *     &freeze=1     sim 跑到 t 之后不再往前走（截图用）
 *     &size=desktop|phone   固定容器尺寸（1280×720 / 844×390）；不带则铺满窗口。也可用 &w=&h=
 *     &mode=item|speed      道具 / 竞速模式（默认 item）
 *     &touch=1     打开触屏按键
 *     &fps=1       显示帧率
 *     &spectating=1  观战状态（本机没有参赛：隐藏时速表 / 道具槽 / 按键 / 名次，顶部显示跟车对象）
 *     &online=1     联机比赛（右上角多一个「退出」入口）
 *     &notice=文本1|文本2   顶部提示，多条用 | 分开（排队，一条 4 秒）
 *     &kind=error  提示用红色调（默认 info）
 *     &overlay=settings|help   菜单里顺手打开设置 / 说明浮层
 *     &lobby=null  联机大厅返回 null（默认挂一个占位大厅）
 *     &online=0    隐藏联机入口（默认显示）
 *     &p=0.6       loading 界面的进度
 *     &laps=3      菜单里当前赛道的圈数（检查「切走再切回来」的圈数记忆）
 *     &rank=2      results 界面里玩家的名次
 *     &results=1   sim=1 时跑完一场后自动切到成绩界面（检查「完赛横幅 → 成绩」的整条流程）
 *
 * 页面渲染出第一帧后把 window.__ready 设为 true，配合 scripts/shot.mjs 截图。
 * window.__ui / window.__sim 暴露出来，方便在控制台里试。
 */
import { CAR_SPECS, createCarViewer } from '../src/cars';
import { buildTrack } from '../src/sim/trackBuilder';
import type { CarSpec, HudSnapshot, ItemId, RaceEvent, Standing } from '../src/sim/types';
import { exampleTrack } from '../src/tracks/_example';
import type { TrackDef } from '../src/tracks/types';
import { createUI } from '../src/ui';
import type { HudView, ResultsData, ScreenName, Settings, TrackInfo, UIActions, UIContext, UISelections, VirtualKey } from '../src/ui/types';

const q = new URLSearchParams(location.search);
const num = (key: string, def: number): number => {
  const v = q.get(key);
  return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : def;
};
const screen = (q.get('screen') ?? 'menu') as ScreenName;
const simOn = q.get('sim') === '1';
const freeze = q.get('freeze') === '1';
const t0 = num('t', 12.3);
const mode = q.get('mode') === 'speed' ? 'speed' : 'item';
const spectating = q.get('spectating') === '1';
const online = q.get('online') === '1';
const PLAYER = 5;

// ---------------------------------------------------------------- 假数据

// 两条假赛道：用示例赛道的几何，一条原样、一条镜像并拉长，拿到真实的折线和包围盒
const example = buildTrack(exampleTrack);
const mirrored: TrackDef = {
  ...exampleTrack,
  id: 'example-mirror',
  points: exampleTrack.points.map((p, i) => ({ x: -p.x * 1.25 + (i % 3) * 14, z: p.z * 0.82 + (i % 2) * 18, hw: 7 })),
  features: [],
};
const mirror = buildTrack(mirrored);
const tracks: TrackInfo[] = [
  { id: 'example', name: '示例赛道', nameEn: 'EXAMPLE', tagline: '带发卡弯和飞坡的入门环线', difficulty: 2, laps: 2, length: example.length, minimap: example.minimap, bounds: example.bounds, accent: '#4fd1ff' },
  { id: 'example-mirror', name: '镜像环线', nameEn: 'MIRROR LOOP', tagline: '反过来的示例赛道，连续 S 弯更多', difficulty: 4, laps: 3, length: mirror.length, minimap: mirror.minimap, bounds: mirror.bounds, accent: '#ff8a3c' },
];

// 假车辆：照搬真实规格的结构和数值，再加两辆凑数的长名字，检验列表和文字截断
const cars: CarSpec[] = [
  ...CAR_SPECS.map((c) => ({ ...c })),
  { ...CAR_SPECS[1]!, id: 'fake-long', name: '超长名字测试车', nameEn: 'VERY LONG NAME', tier: 'A', desc: '名字很长的一辆测试车，用来检查车库和菜单里的文字会不会被截断或者换行。', model: 'thunder', defaultPaint: '#00c2a8', paints: ['#00c2a8', '#e63946', '#f1f1f1'] },
  { ...CAR_SPECS[2]!, id: 'fake-two', name: '备用测试车', nameEn: 'SPARE', tier: 'C', model: 'xuantie', defaultPaint: '#0077b6', paints: ['#0077b6', '#fb8500'] },
];

const selections: UISelections = { mode, trackId: tracks[0]!.id, carId: cars[1]!.id, paint: cars[1]!.defaultPaint, difficulty: 'normal', laps: num('laps', 2) };
const settings: Settings = { quality: 'medium', master: 0.8, music: 0.6, sfx: 0.9, touch: q.get('touch') === '1', showFps: q.get('fps') === '1', name: '车手' };

const logEl = document.getElementById('log')!;
const log = (msg: string): void => {
  logEl.textContent = msg;
};

// ---------------------------------------------------------------- 合成的比赛

interface SimEvent {
  t: number;
  ev: RaceEvent;
}

const EVENTS: SimEvent[] = [
  { t: 1.0, ev: { type: 'countdown', n: 3 } },
  { t: 2.0, ev: { type: 'countdown', n: 2 } },
  { t: 3.0, ev: { type: 'countdown', n: 1 } },
  { t: 4.0, ev: { type: 'go' } },
  { t: 4.25, ev: { type: 'boost', racer: PLAYER, kind: 'start' } },
  { t: 6.0, ev: { type: 'driftStart', racer: PLAYER } },
  { t: 7.0, ev: { type: 'driftEnd', racer: PLAYER, duration: 1.0, valid: true } },
  { t: 7.15, ev: { type: 'boost', racer: PLAYER, kind: 'mini' } },
  { t: 8.6, ev: { type: 'driftStart', racer: PLAYER } },
  { t: 9.6, ev: { type: 'driftEnd', racer: PLAYER, duration: 1.0, valid: true } },
  { t: 9.75, ev: { type: 'boost', racer: PLAYER, kind: 'duanwei' } },
  { t: 11.4, ev: { type: 'driftStart', racer: PLAYER } },
  { t: 12.2, ev: { type: 'driftEnd', racer: PLAYER, duration: 0.8, valid: true } },
  { t: 12.35, ev: { type: 'boost', racer: PLAYER, kind: 'double' } },
  { t: 14.0, ev: { type: 'takeoff', racer: PLAYER } },
  { t: 15.2, ev: { type: 'land', racer: PLAYER, airTime: 1.2 } },
  { t: 15.3, ev: { type: 'boost', racer: PLAYER, kind: 'land' } },
  { t: 17.0, ev: { type: 'boost', racer: PLAYER, kind: 'nitro' } },
  { t: 18.6, ev: { type: 'itemPickup', racer: PLAYER, box: 1, item: 'missile' } },
  { t: 19.4, ev: { type: 'itemUse', racer: PLAYER, item: 'missile' } },
  { t: 19.9, ev: { type: 'itemHit', racer: 2, item: 'missile', by: PLAYER } },
  { t: 21.0, ev: { type: 'itemPickup', racer: PLAYER, box: 2, item: 'shield' } },
  { t: 21.2, ev: { type: 'itemUse', racer: PLAYER, item: 'shield' } },
  { t: 23.0, ev: { type: 'shieldBlock', racer: PLAYER } },
  { t: 25.0, ev: { type: 'lap', racer: PLAYER, lap: 1, lapTime: 21.0, best: true } },
  { t: 26.0, ev: { type: 'itemHit', racer: PLAYER, item: 'missile', by: 3 } },
  { t: 28.0, ev: { type: 'boost', racer: PLAYER, kind: 'nitro' } },
  { t: 29.5, ev: { type: 'overtake', racer: PLAYER, from: 4, to: 2 } },
  { t: 30.0, ev: { type: 'itemHit', racer: PLAYER, item: 'lightning', by: 0 } },
  { t: 31.0, ev: { type: 'boost', racer: PLAYER, kind: 'pad' } },
  { t: 32.0, ev: { type: 'wallHit', racer: PLAYER, intensity: 8, side: 1, x: 0, z: 0 } },
  { t: 32.1, ev: { type: 'boost', racer: PLAYER, kind: 'wall' } },
  { t: 33.0, ev: { type: 'reset', racer: 2 } },
  { t: 34.0, ev: { type: 'itemPickup', racer: PLAYER, box: 3, item: 'fog' } },
  { t: 35.0, ev: { type: 'itemUse', racer: PLAYER, item: 'fog' } },
  { t: 36.0, ev: { type: 'boost', racer: PLAYER, kind: 'magnet' } },
  { t: 36.5, ev: { type: 'itemHit', racer: PLAYER, item: 'fog', by: 1 } },
  { t: 37.0, ev: { type: 'finish', racer: 0, time: 33.0, rank: 1 } },
  { t: 39.0, ev: { type: 'finish', racer: PLAYER, time: 35.0, rank: 2 } },
];
const LOOP = 43;
const GO = 4;
const FINISH = 39;
const NAMES = ['弯道快手', '氮气富翁', '漂移学徒', '直线王者', '贴墙大师', '车手'];
const PAINTS = ['#e63946', '#1d9bf0', '#35d07f', '#f5f5f5', '#8a5cff', '#ffcc00'];
/** 其它车相对玩家的位置（占赛道长度的比例），正数在前面 */
const GAPS = [0.06, 0.025, -0.02, -0.05, 0, -0.085];

class FakeRace {
  t = 0;
  private next = 0;
  private drifting = false;
  private nitroUntil = 0;
  private boostUntil = 0;
  private shieldUntil = 0;
  private stunUntil = 0;
  private fogUntil = 0;
  private shockUntil = 0;
  private nitroCount = 1;
  private gauge = 0.35;
  private item: ItemId | null = null;
  private lap = 1;
  private lapStart = GO;
  private bestLap = 0;
  private lastLap = 0;
  private rank = 4;
  private finished = false;

  reset(): void {
    this.t = 0;
    this.next = 0;
    this.drifting = false;
    this.nitroUntil = 0;
    this.boostUntil = 0;
    this.shieldUntil = 0;
    this.stunUntil = 0;
    this.fogUntil = 0;
    this.shockUntil = 0;
    this.nitroCount = 1;
    this.gauge = 0.35;
    this.item = null;
    this.lap = 1;
    this.lapStart = GO;
    this.bestLap = 0;
    this.lastLap = 0;
    this.rank = 4;
    this.finished = false;
  }

  /** 推进 dt 秒，把这段时间里发生的事件交给 onEvent（第二个参数是事件发生的时刻） */
  step(dt: number, onEvent: (ev: RaceEvent, at: number) => void): void {
    this.t += dt;
    while (this.next < EVENTS.length && EVENTS[this.next]!.t <= this.t) {
      const ev = EVENTS[this.next]!.ev;
      this.next++;
      if (mode !== 'item' && 'item' in ev) continue;
      this.apply(ev);
      onEvent(ev, EVENTS[this.next - 1]!.t);
    }
    if (this.drifting) {
      this.gauge += dt * 0.55;
      if (this.gauge >= 1) {
        if (this.nitroCount < 2) {
          this.nitroCount++;
          this.gauge -= 1;
        } else {
          this.gauge = 1;
        }
      }
    }
    if (this.t >= LOOP) this.reset();
  }

  /** 直接跳到 t：把之前的事件按顺序都发一遍 */
  seek(t: number, onEvent: (ev: RaceEvent, at: number) => void): void {
    this.reset();
    while (this.t + 1 / 60 < t) this.step(1 / 60, onEvent);
  }

  private apply(ev: RaceEvent): void {
    if (ev.type === 'driftStart' && ev.racer === PLAYER) this.drifting = true;
    else if (ev.type === 'driftEnd' && ev.racer === PLAYER) this.drifting = false;
    else if (ev.type === 'boost' && ev.racer === PLAYER) {
      if (ev.kind === 'nitro') {
        this.nitroCount = Math.max(0, this.nitroCount - 1);
        this.nitroUntil = this.t + 3;
      } else {
        this.boostUntil = this.t + (ev.kind === 'magnet' ? 3.5 : 0.9);
      }
    } else if (ev.type === 'itemPickup' && ev.racer === PLAYER) this.item = ev.item;
    else if (ev.type === 'itemUse' && ev.racer === PLAYER) {
      this.item = null;
      if (ev.item === 'shield') this.shieldUntil = this.t + 8;
    } else if (ev.type === 'shieldBlock' && ev.racer === PLAYER) {
      this.shieldUntil = 0;
    } else if (ev.type === 'itemHit' && ev.racer === PLAYER) {
      if (this.t < this.shieldUntil) this.shieldUntil = 0;
      else if (ev.item === 'lightning') this.shockUntil = this.t + 4.5;
      else if (ev.item === 'fog') this.fogUntil = this.t + 5;
      else this.stunUntil = this.t + 1.3;
    } else if (ev.type === 'lap' && ev.racer === PLAYER) {
      this.lap = ev.lap + 1;
      this.lastLap = ev.lapTime;
      if (ev.best) this.bestLap = ev.lapTime;
      this.lapStart = this.t;
    } else if (ev.type === 'overtake' && ev.racer === PLAYER) this.rank = ev.to;
    else if (ev.type === 'finish' && ev.racer === PLAYER) {
      this.finished = true;
      this.rank = ev.rank;
    }
  }

  snapshot(): HudSnapshot {
    const t = this.t;
    const racing = t >= GO;
    const nitro = t < this.nitroUntil;
    const boost = t < this.boostUntil;
    const stunned = t < this.stunUntil;
    const shocked = t < this.shockUntil;
    let v = 0;
    if (racing) {
      v = Math.min(206, (Math.min(t, FINISH) - GO) * 42);
      if (this.drifting) v -= 24;
      if (nitro) v += 66;
      if (boost) v += 24;
      if (stunned) v *= 0.4;
      if (shocked) v *= 0.7;
      if (t > FINISH) v = Math.max(0, v - (t - FINISH) * 55);
    }
    const time = Math.max(0, Math.min(t, FINISH) - GO);
    // 观战时本机没有车：只属于玩家的量都按「没有」给，和 Race.snapshot() 里没有玩家时一致
    const p = !spectating;
    return {
      phase: t < 1 ? 'grid' : t < GO ? 'countdown' : this.finished ? 'finished' : 'racing',
      countdown: t < 1 ? 0 : t < GO ? Math.ceil(GO - t) : 0,
      time,
      speedKmh: p ? v : 0,
      nitroGauge: p ? this.gauge : 0,
      nitroCount: p ? this.nitroCount : 0,
      nitroActive: p && nitro,
      boostActive: p && boost,
      drifting: p && this.drifting,
      airborne: p && t > 14 && t < 15.2,
      lap: this.lap,
      totalLaps: 2,
      rank: p ? this.rank : 0,
      total: 6,
      lapTime: p && racing ? Math.max(0, time - (this.lapStart - GO)) : 0,
      bestLap: p ? this.bestLap : 0,
      lastLap: p ? this.lastLap : 0,
      wrongWay: p && t > 33 && t < 35.2,
      item: p ? this.item : null,
      shield: p && t < this.shieldUntil,
      stunned: p && stunned,
      fogged: p && t < this.fogUntil,
      shocked: p && shocked,
      spectating,
      standings: this.standings(),
    };
  }

  private standings(): Standing[] {
    const progress = this.t < GO ? 0 : Math.min(1, (this.t - GO) / (FINISH - GO));
    const list = NAMES.map((name, id) => ({
      id,
      name,
      rank: 0,
      lap: this.lap,
      progress: id === PLAYER ? progress : Math.max(0, progress + GAPS[id]!),
      finished: id === 0 ? this.t > 37 : id === PLAYER && this.finished,
      time: id === 0 ? 33 : id === PLAYER && this.finished ? 35 : 0,
      isPlayer: id === PLAYER && !spectating,
      paint: PAINTS[id]!,
    }));
    list.sort((a, b) => b.progress - a.progress);
    list.forEach((s, i) => {
      s.rank = i + 1;
      if (!s.finished) s.time = 35 + (i + 1) * 1.37;
    });
    return list;
  }

  view(w: number, h: number): HudView {
    const mm = example.minimap;
    const n = mm.length >> 1;
    const progress = this.t < GO ? 0 : Math.min(1, (this.t - GO) / (FINISH - GO));
    const at = (f: number): [number, number] => {
      const u = (((f % 1) + 1) % 1) * n;
      const i = Math.floor(u) % n;
      const k = u - Math.floor(u);
      const j = (i + 1) % n;
      return [mm[i * 2]! + (mm[j * 2]! - mm[i * 2]!) * k, mm[i * 2 + 1]! + (mm[j * 2 + 1]! - mm[i * 2 + 1]!) * k];
    };
    const carsView = NAMES.map((_, id) => {
      const [x, z] = at(progress + GAPS[id]! + 0.02);
      return { id, x, z, isPlayer: id === PLAYER && !spectating, paint: PAINTS[id]! };
    });
    const racing = this.t >= GO;
    // 观战时没有自己的车，头顶的名牌多给几辆，把前几名都标出来
    const tagIds = spectating ? [0, 1, 2, 3] : [0, 1];
    const tags = tagIds.map((id) => ({
      id,
      name: NAMES[id]!,
      rank: id + 1,
      x: w * (0.5 + (id === 0 ? 0.13 : id === 1 ? -0.1 : id === 2 ? 0.26 : -0.25)),
      y: h * (id === 0 ? 0.5 : id === 1 ? 0.46 : id === 2 ? 0.56 : 0.58),
      visible: racing && this.t < FINISH,
    }));
    return { mode: selections.mode, minimap: mm, bounds: example.bounds, cars: carsView, tags, fps: 60, touch: settings.touch, online };
  }
}

// ---------------------------------------------------------------- 背景（比赛界面后面垫一张假画面，检查对比度）

function paintScene(canvas: HTMLCanvasElement): void {
  const w = (canvas.width = canvas.clientWidth || 1280);
  const h = (canvas.height = canvas.clientHeight || 720);
  const c = canvas.getContext('2d')!;
  const hz = h * 0.46;
  const sky = c.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, '#2f7fe6');
  sky.addColorStop(1, '#d8ecff');
  c.fillStyle = sky;
  c.fillRect(0, 0, w, hz);
  c.fillStyle = '#fff6d8';
  c.beginPath();
  c.arc(w * 0.78, hz * 0.3, h * 0.06, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#7fb7e8';
  for (let i = 0; i < 9; i++) {
    c.beginPath();
    c.ellipse(w * (i / 8), hz - h * 0.02, w * 0.09, h * (0.05 + (i % 3) * 0.02), 0, 0, Math.PI * 2);
    c.fill();
  }
  const grass = c.createLinearGradient(0, hz, 0, h);
  grass.addColorStop(0, '#8fcf7a');
  grass.addColorStop(1, '#3f8f4a');
  c.fillStyle = grass;
  c.fillRect(0, hz, w, h - hz);
  c.fillStyle = '#3b3f46';
  c.beginPath();
  c.moveTo(w * 0.46, hz);
  c.lineTo(w * 0.54, hz);
  c.lineTo(w * 0.98, h);
  c.lineTo(w * 0.02, h);
  c.closePath();
  c.fill();
  c.strokeStyle = '#f2f2f2';
  c.lineWidth = Math.max(2, h * 0.006);
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(w * (0.5 + s * 0.045), hz);
    c.lineTo(w * (0.5 + s * 0.46), h);
    c.stroke();
  }
  c.fillStyle = '#ffd23f';
  for (let i = 0; i < 6; i++) {
    const k = i / 6;
    const y0 = hz + (h - hz) * k * k;
    const y1 = hz + (h - hz) * (k + 0.08) * (k + 0.08);
    const hw0 = (w * 0.004) * (1 + k * 6);
    const hw1 = (w * 0.004) * (1 + (k + 0.08) * 6);
    c.beginPath();
    c.moveTo(w * 0.5 - hw0, y0);
    c.lineTo(w * 0.5 + hw0, y0);
    c.lineTo(w * 0.5 + hw1, y1);
    c.lineTo(w * 0.5 - hw1, y1);
    c.closePath();
    c.fill();
  }
  // 玩家车的剪影
  c.fillStyle = '#ffcc00';
  c.beginPath();
  c.roundRect(w * 0.5 - w * 0.055, h * 0.6, w * 0.11, h * 0.13, 10);
  c.fill();
  c.fillStyle = '#0b1220';
  c.fillRect(w * 0.5 - w * 0.04, h * 0.63, w * 0.08, h * 0.035);
  c.fillStyle = '#15181e';
  c.fillRect(w * 0.5 - w * 0.062, h * 0.69, w * 0.022, h * 0.05);
  c.fillRect(w * 0.5 + w * 0.04, h * 0.69, w * 0.022, h * 0.05);
}

// ---------------------------------------------------------------- 界面与动作

const stage = document.getElementById('stage')!;
const scene = document.getElementById('scene') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui')!;

const size = q.get('size');
if (size) {
  const [w, h] = size === 'phone' ? [844, 390] : [num('w', 1280), num('h', 720)];
  stage.classList.add('fixed');
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
}

const sim = new FakeRace();
let racing = false;
let shown: ScreenName = screen;

function fakeLobby(container: HTMLElement): { dispose(): void } {
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;place-items:center;height:100%;color:#9db0d2;font:600 16px/1.6 system-ui,"PingFang SC",sans-serif;text-align:center';
  box.textContent = '联机大厅（开发页占位组件，由 src/net 提供真实实现）';
  container.append(box);
  return {
    dispose(): void {
      box.remove();
      log('lobby.dispose()');
    },
  };
}

const actions: UIActions = {
  startRace: () => {
    log('actions.startRace()');
    sim.reset();
    racing = true;
    ui.show('race');
  },
  openGarage: () => ui.show('garage'),
  toMenu: () => {
    racing = false;
    ui.show('menu');
  },
  pause: () => ui.show('pause'),
  resume: () => ui.show('race'),
  restart: () => {
    sim.reset();
    racing = true;
    ui.show('race');
  },
  quit: () => {
    racing = false;
    ui.show('menu');
  },
  leaveLobby: () => {
    log('actions.leaveLobby()');
    ui.show('menu');
  },
  applySettings: (s) => {
    Object.assign(settings, s);
    log(`actions.applySettings(${JSON.stringify(s)})`);
  },
  virtualKey: (key: VirtualKey, down: boolean) => {
    log(`actions.virtualKey(${key}, ${down})`);
  },
  createLobby: (container) => (q.get('lobby') === 'null' ? null : fakeLobby(container)),
  uiSound: (name) => {
    log(`actions.uiSound(${name})`);
  },
};

const ctx: UIContext = { online: q.get('online') !== '0', tracks, cars, selections, settings, actions, createCarViewer };
const ui = createUI(uiRoot, ctx);

function showScreen(name: ScreenName): void {
  shown = name;
  if (name === 'race') {
    ui.show('race');
    // 把 t 之前发生的事件按顺序发给 HUD，飘字和横幅才会出现（要在 show 之后，show 会清空上一场的状态）
    sim.seek(t0, (ev, at) => {
      // 只重放最近 1.2 秒的事件：更早的飘字早就该散了
      if (t0 - at <= 1.2) ui.onRaceEvent(ev, sim.snapshot());
    });
    ui.hud(sim.snapshot(), sim.view(uiRoot.clientWidth, uiRoot.clientHeight));
    return;
  }
  if (name === 'results') {
    const s = sim.snapshot();
    const rank = num('rank', 2);
    // 玩家插到第 rank 名，其余 AI 依次排在前后
    const others = s.standings.filter((x) => !x.isPlayer).map((x, i) => ({ ...x, finished: true, time: 93.1 + (i >= rank - 1 ? i + 1 : i) * 1.37 }));
    const me = { ...(s.standings.find((x) => x.isPlayer) ?? s.standings[0]!), finished: true, time: 93.1 + (rank - 1) * 1.37 + 0.3 };
    const standings = [...others.slice(0, rank - 1), me, ...others.slice(rank - 1)].map((x, i) => ({ ...x, rank: i + 1 }));
    const data: ResultsData = {
      standings,
      trackName: tracks[0]!.name,
      mode: selections.mode,
      laps: 2,
      playerRank: rank,
      bestLap: 46.18,
      time: 95.42,
    };
    ui.show('results', data);
    return;
  }
  if (name === 'error') {
    ui.show('error', { message: '赛道「示例赛道」加载失败：几何数据校验没有通过（最小弯道半径 12 m，低于 20 m）。' });
    return;
  }
  ui.show(name);
}

showScreen(screen);
if (screen === 'race' && simOn) racing = true;
for (const text of (q.get('notice') ?? '').split('|')) {
  if (text.trim()) ui.notice(text, q.get('kind') === 'error' ? 'error' : 'info');
}
if (screen === 'menu') {
  const which = q.get('overlay');
  if (which) (document.querySelector(which === 'help' ? '.qq-menu-nav button:last-child' : '.qq-menu-nav button:nth-child(2)') as HTMLElement | null)?.click();
}
if (screen === 'loading') ui.progress(num('p', 0.62), '正在生成赛道网格…');
if (screen === 'pause' || screen === 'results') {
  // 暂停和成绩界面后面垫着比赛画面
  ui.hud(sim.snapshot(), sim.view(uiRoot.clientWidth, uiRoot.clientHeight));
}

const onResize = (): void => {
  ui.resize();
  paintScene(scene);
};
window.addEventListener('resize', onResize);
paintScene(scene);

let last = performance.now();
let frames = 0;
const frame = (now: number): void => {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (racing && simOn && !freeze) {
    sim.step(dt, (ev) => ui.onRaceEvent(ev, sim.snapshot()));
    if (q.get('results') === '1' && sim.t >= 41.2) {
      // 完赛 2 秒后出成绩
      racing = false;
      showScreen('results');
    } else if (sim.t < 0.05) {
      // 一轮结束：走一遍「暂停 → 重新开始」，顺带检验 HUD 的重置
      ui.show('pause');
      ui.show('race');
    }
  }
  if (racing || shown === 'pause' || shown === 'results') ui.hud(sim.snapshot(), sim.view(uiRoot.clientWidth, uiRoot.clientHeight));
  frames++;
  if (frames === 4) {
    if (freeze) {
      // 定格：把飘字、横幅、倒计时这些动画停在「停留」阶段，截图不取决于时机
      for (const a of document.getAnimations()) {
        const d = a.effect?.getComputedTiming().duration;
        if (typeof d === 'number' && d >= 300) {
          a.pause();
          a.currentTime = d * 0.4;
        }
      }
    }
    (window as unknown as { __ready: boolean }).__ready = true;
  }
};
requestAnimationFrame(frame);

Object.assign(window, { __ui: ui, __sim: sim, __ctx: ctx });
