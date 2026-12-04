import { createAudio, type GameAudio, type MusicId } from '../audio';
import { CAR_SPECS, createCarViewer, getCarSpec } from '../cars';
import { Input } from '../input/input';
import { createLobby } from '../net/lobby';
import { createNetClient, msUntilStart, type NetClient } from '../net';
import type { NetStart, RoomInfo, RoomPlayer } from '../net/types';
import { Gfx } from '../render/gfx';
import { BotDriver } from '../sim/bot';
import type { Track } from '../sim/track';
import { buildTrack } from '../sim/trackBuilder';
import type { Difficulty, RaceEvent, RacerSetup } from '../sim/types';
import { TRACKS } from '../tracks';
import type { TrackDef } from '../tracks/types';
import { createUI } from '../ui';
import type { ResultsData, Settings, TrackInfo, UI, UIContext, UISelections } from '../ui/types';
import { RaceView } from './RaceView';
import { loadSelections, loadSettings, saveSelections, saveSettings } from './settings';

const AI_NAMES = ['弯道快手', '氮气富翁', '漂移学徒', '直线王者', '贴墙大师', '深夜车手', '追光者', '不进则退', '一路超车', '弯道诗人'];
// AI 水平：弯道速度 = 剖面速度 × 水平；直道极速另外按 autopilot 里的 topScale 略降
const SKILL: Record<Difficulty, number> = { easy: 0.74, normal: 0.82, hard: 0.9, master: 0.98 };
const RACE_MUSIC: MusicId[] = ['race1', 'race2', 'race3'];
const AI_COUNT = 5;

/** 联机：收到开赛报文时比赛已经进行了这么多秒以上，就不再从发车格起步，改成观战 */
const SPECTATE_AFTER_S = 4;
/** 帧率低于 LOW_FPS 持续 LOW_FPS_SECONDS 秒，自动降一档画质 */
const LOW_FPS = 24;
const LOW_FPS_SECONDS = 4;

/** 等下一帧画面（标签页在后台时 rAF 不触发，最多等 100 毫秒） */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

interface TrackEntry {
  def: TrackDef;
  track: Track;
  info: TrackInfo;
}

type AppState = 'menu' | 'race' | 'paused' | 'results';

/** 游戏入口：把各模块接起来，驱动主循环和界面流转 */
export class App {
  private gfx: Gfx;
  private ui: UI;
  private audio: GameAudio;
  private input: Input;
  private settings: Settings;
  private selections: UISelections;
  private trackCache = new Map<string, TrackEntry>();
  private view: RaceView | null = null;
  private net: NetClient;
  /** 演示 / 自动化测试：车手自己开。网址加 ?demo=1 打开，?autostart=1 进来直接开赛 */
  demo = false;
  private bot = new BotDriver();
  private state: AppState = 'menu';
  private last = performance.now();
  private fps = 60;
  private finishTimer = -1;
  private raf = 0;
  /** 正在搭场景（加载画面显示中）：期间忽略重复的开赛请求 */
  private starting = false;
  /** 联机本局的开赛时刻（服务器时间轴）；单机为 null */
  private netStartAt: number | null = null;
  /** 玩家没手动改过画质时才按帧率自动降档 */
  private autoQuality = true;
  private lowFpsTime = 0;
  /** 联机比赛切到后台时的保活定时器：让车自己刹停并继续广播位姿 */
  private bgTimer = 0;
  private canvas: HTMLCanvasElement;

  constructor(private root: HTMLElement) {
    const canvas = root.querySelector<HTMLCanvasElement>('canvas#game');
    const uiRoot = root.querySelector<HTMLElement>('#ui');
    if (!canvas || !uiRoot) throw new Error('页面缺少 #game 画布或 #ui 容器');
    this.canvas = canvas;

    const params = new URLSearchParams(location.search);
    this.settings = loadSettings();
    // 网址加 ?quality=low|medium|high 可以强制画质，同时关掉自动降档
    const forced = params.get('quality');
    if (forced === 'low' || forced === 'medium' || forced === 'high') {
      this.settings.quality = forced;
      this.autoQuality = false;
    }
    this.selections = loadSelections();
    this.gfx = new Gfx(canvas, this.settings.quality);
    this.audio = createAudio();
    this.audio.setVolumes(this.settings);
    this.input = new Input();
    this.input.autoThrottle = this.settings.touch;
    this.input.onGesture = () => this.audio.unlock();
    this.input.onPause = () => this.togglePause();

    const entries = this.buildTrackEntries();
    this.fixSelections();

    this.net = createNetClient({
      onStatus: () => {},
      onRooms: () => {},
      onRoom: (room, players) => this.onNetRoom(room, players),
      onStart: (start) => {
        void this.onNetStart(start).catch((e) => console.error('[app] 联机开赛失败', e));
      },
      onPose: (id, pose) => this.view?.applyNetPose(id, pose),
      onEvent: (id, ev) => this.view?.applyNetEvent(id, ev),
    });

    const ctx: UIContext = {
      online: true,
      tracks: entries.map((e) => e.info),
      cars: CAR_SPECS,
      selections: this.selections,
      settings: this.settings,
      createCarViewer,
      actions: {
        startRace: () => void this.startRace(),
        openGarage: () => this.ui.show('garage'),
        toMenu: () => this.toMenu(),
        pause: () => this.togglePause(),
        resume: () => this.togglePause(),
        // 联机没有「再来一局」：回房间大厅接着准备下一局
        restart: () => (this.view?.online ? this.toLobby() : void this.startRace()),
        quit: () => (this.view?.online ? this.quitOnline() : this.toMenu()),
        leaveLobby: () => this.toMenu(),
        applySettings: (s) => this.applySettings(s),
        virtualKey: (key, down) => this.input.setVirtual(key, down),
        createLobby: (el) => this.createLobby(el),
        uiSound: (name) =>
          this.audio.sfx(name === 'click' ? 'uiClick' : name === 'back' ? 'uiBack' : name === 'hover' ? 'uiHover' : 'uiStart'),
      },
    };
    this.ui = createUI(uiRoot, ctx);
    this.ui.show('menu');
    this.audio.playMusic('menu');

    this.demo = params.has('demo');
    if (params.has('autostart')) void this.startRace();

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.raf = requestAnimationFrame(this.frame);
  }

  private buildTrackEntries(): TrackEntry[] {
    return TRACKS.map((def) => {
      let e = this.trackCache.get(def.id);
      if (!e) {
        const track = buildTrack(def);
        const info: TrackInfo = {
          id: def.id,
          name: def.name,
          nameEn: def.nameEn,
          tagline: def.tagline,
          difficulty: def.difficulty,
          laps: def.laps,
          length: track.length,
          minimap: track.minimap,
          bounds: track.bounds,
          accent: `#${def.theme.wall.neon.toString(16).padStart(6, '0')}`,
        };
        e = { def, track, info };
        this.trackCache.set(def.id, e);
      }
      return e;
    });
  }

  /** 本地存的选择可能已经失效（赛道 / 车被删了），兜底到默认 */
  private fixSelections(): void {
    const s = this.selections;
    if (!this.trackCache.has(s.trackId)) s.trackId = TRACKS[0]!.id;
    const car = getCarSpec(s.carId);
    s.carId = car.id;
    if (!car.paints.includes(s.paint)) s.paint = car.defaultPaint;
  }

  private applySettings(s: Settings, auto = false): void {
    const qualityChanged = s.quality !== this.settings.quality;
    Object.assign(this.settings, s);
    saveSettings(this.settings);
    this.audio.setVolumes(this.settings);
    this.input.autoThrottle = this.settings.touch;
    if (!auto) this.autoQuality = false;
    if (qualityChanged) this.gfx.setQuality(this.settings.quality);
  }

  /** 单机开赛。搭场景要几百毫秒到一两秒，先切到加载画面再开始 */
  private async startRace(): Promise<void> {
    this.audio.unlock();
    if (this.starting) return;
    const sel = this.selections;
    const entry = this.trackCache.get(sel.trackId);
    if (!entry) return;
    this.starting = true;
    try {
      saveSelections(sel);
      this.netStartAt = null;
      this.disposeView();
      this.ui.progress(0, '加载赛道');
      await nextFrame();

      const playerSpec = getCarSpec(sel.carId);
      const pool = CAR_SPECS.filter((c) => c.id !== playerSpec.id);
      const names = [...AI_NAMES].sort(() => Math.random() - 0.5).slice(0, AI_COUNT);
      const racers: RacerSetup[] = names.map((name, i) => {
        const spec = pool[i % pool.length]!;
        return {
          name,
          kind: 'ai',
          spec,
          paint: spec.paints[(i * 2 + 1) % spec.paints.length]!,
          skill: SKILL[sel.difficulty] + (i - 2) * 0.012,
        };
      });
      racers.push({ name: this.settings.name || '车手', kind: 'player', spec: playerSpec, paint: sel.paint });

      this.view = new RaceView(
        this.gfx,
        entry.def,
        entry.track,
        { mode: sel.mode, laps: sel.laps, racers, seed: Math.floor(Math.random() * 2 ** 31) },
        this.audio,
        {
          onEvent: (ev) => this.onRaceEvent(ev),
          onPlayerFinish: () => {
            this.finishTimer = 3;
          },
        },
      );
      this.enterRace(entry.def);
    } finally {
      this.starting = false;
    }
  }

  /** 联机开赛：按服务器给的名单和开赛时刻建比赛 */
  private async onNetStart(start: NetStart): Promise<void> {
    const entry = this.trackCache.get(start.trackId);
    if (!entry) {
      this.ui.notice?.('房间选的赛道本机没有，已退出房间', 'error');
      this.net.leaveRoom();
      return;
    }
    if (this.starting) return;
    this.starting = true;
    try {
      const selfId = this.net.selfId;
      // 比赛已经进行了一会儿才收到开赛报文（中途加入、标签页在后台）：不再从发车格起步，改成观战
      // 优先用服务器给的「本局已进行多久」（开赛广播是 0，中途加入补发的带实际值）：
      // 自己对时在弱网下可能差好几秒，会把房主误判成迟到的人
      const late = typeof start.elapsed === 'number' ? start.elapsed / 1000 : -msUntilStart(this.net, start.startAt) / 1000;
      const spectate = late > SPECTATE_AFTER_S || !start.players.some((p) => p.id === selfId);
      const racers: RacerSetup[] = start.players.map((p) => ({
        name: p.name,
        kind: p.id === selfId && !spectate ? 'player' : 'remote',
        spec: getCarSpec(p.carId),
        paint: p.paint,
      }));
      for (let i = 0; i < start.fillAI; i++) {
        const spec = CAR_SPECS[(i + 1) % CAR_SPECS.length]!;
        racers.push({
          name: AI_NAMES[i % AI_NAMES.length]!,
          kind: 'ai',
          spec,
          paint: spec.paints[i % spec.paints.length]!,
          skill: SKILL.normal + (i - 2) * 0.012,
        });
      }
      // 成绩界面和 HUD 配色都按本局实际跑的赛道，不是本机菜单里选的
      this.selections.trackId = start.trackId;
      saveSelections(this.selections);
      this.disposeView();
      this.ui.progress(0, '加载赛道');
      await nextFrame();

      this.view = new RaceView(
        this.gfx,
        entry.def,
        entry.track,
        { mode: 'speed', laps: start.laps, racers, keepOrder: true, online: true, seed: start.seed },
        this.audio,
        {
          onEvent: (ev) => this.onRaceEvent(ev),
          onPlayerFinish: () => {
            this.finishTimer = 3;
          },
        },
      );
      // keepOrder 下赛车 id 就是名单里的下标
      const ids = new Map<number, string>();
      start.players.forEach((p, i) => ids.set(i, p.id));
      this.view.setNet(this.net, ids);
      this.netStartAt = start.startAt;
      if (spectate) {
        // 观战：把比赛快进到当前时刻，AI 的位置和圈数才和别人的画面一致
        this.ui.progress(0.5, '正在同步比赛进度');
        await nextFrame();
        this.view.fastForward(3 + Math.max(0, late));
      }
      this.enterRace(entry.def);
    } finally {
      this.starting = false;
    }
  }

  /** 比赛画面已经搭好：切界面、放音乐 */
  private enterRace(def: TrackDef): void {
    this.state = 'race';
    this.finishTimer = -1;
    this.audio.setPaused(false);
    this.ui.show('race');
    this.audio.playMusic(RACE_MUSIC[TRACKS.indexOf(def) % RACE_MUSIC.length]!);
  }

  private createLobby(el: HTMLElement): { dispose(): void } {
    const sfx = { click: 'uiClick', back: 'uiBack', hover: 'uiHover', start: 'uiStart', error: 'uiBack' } as const;
    return createLobby(el, this.net, {
      tracks: this.buildTrackEntries().map((e) => e.info),
      getSelection: () => ({ trackId: this.selections.trackId, laps: this.selections.laps }),
      getProfile: () => ({ name: this.settings.name, carId: this.selections.carId, paint: this.selections.paint }),
      sound: (name) => this.audio.sfx(sfx[name]),
      leave: () => this.toMenu(),
      saveName: (name) => {
        this.settings.name = name;
        saveSettings(this.settings);
      },
      carName: (id) => getCarSpec(id).name,
    });
  }

  /** 联机房间名单变化：比赛中有玩家退出，就把他的车移出比赛 */
  private onNetRoom(room: RoomInfo | null, players: RoomPlayer[]): void {
    const view = this.view;
    if (!view || !view.online) return;
    if (!room) {
      // 重连几次都失败：比赛接着跑，但已经不是联机了
      view.setNet(null, new Map());
      this.netStartAt = null;
      this.ui.notice?.('与联机服务器断开连接，比赛已转为本机进行', 'error');
      return;
    }
    const alive = new Set(players.map((p) => p.id));
    for (const id of view.netPlayerIds()) {
      if (!alive.has(id)) view.removeNetPlayer(id);
    }
    // 房间回到准备阶段：观战的人没有成绩界面，直接回大厅等下一局
    if (room.phase === 'lobby' && this.state !== 'menu' && view.race.player === null) this.toLobby();
  }

  private onRaceEvent(ev: RaceEvent): void {
    if (!this.view) return;
    this.ui.onRaceEvent(ev, this.view.race.snapshot());
  }

  private showResults(): void {
    const view = this.view;
    const p = view?.race.player;
    if (!view || !p) return;
    const data: ResultsData = {
      standings: view.race.snapshot().standings,
      trackName: view.trackName,
      mode: view.race.mode,
      laps: view.race.totalLaps,
      playerRank: p.state.rank,
      bestLap: p.state.bestLap,
      time: p.state.finishTime,
    };
    this.state = 'results';
    this.ui.show('results', data);
    this.audio.sfx(p.state.rank <= 3 ? 'win' : 'lose');
  }

  private togglePause(): void {
    if (this.state === 'race') {
      if (this.view?.online) {
        // 联机时暂停会让自己的车在赛道上冻住，别人照样在跑
        this.ui.notice?.('联机比赛中不能暂停');
        return;
      }
      this.state = 'paused';
      this.audio.setPaused(true);
      this.ui.show('pause');
    } else if (this.state === 'paused') {
      this.state = 'race';
      this.audio.setPaused(false);
      this.ui.show('race');
    }
  }

  /** 回主菜单：退出房间 */
  private toMenu(): void {
    // 先拆比赛视图：leaveRoom 会同步回调 onRoom(null)，那时已经没有视图，不会误报「连接断开」
    this.leaveRace();
    this.net.leaveRoom();
    this.ui.show('menu');
  }

  /** 联机比赛结束：回房间大厅接着准备下一局，不退出房间 */
  private toLobby(): void {
    this.leaveRace();
    this.ui.show('lobby');
  }

  /** 联机比赛中退出：离开房间（服务器把车手移出本局），回到房间列表 */
  private quitOnline(): void {
    this.leaveRace();
    this.net.leaveRoom();
    this.ui.show('lobby');
  }

  private leaveRace(): void {
    this.disposeView();
    // 菜单状态下主循环不渲染，把画布上残留的最后一帧清掉
    this.gfx.renderer.clear();
    this.netStartAt = null;
    this.state = 'menu';
    this.audio.setPaused(false);
    this.audio.playMusic('menu');
  }

  private disposeView(): void {
    this.view?.dispose();
    this.view = null;
    this.finishTimer = -1;
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    this.tick(now);
  };

  private tick(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    const view = this.view;
    if (!view) return;
    const race = view.race;
    const paused = this.state === 'paused';
    if (!paused && this.state === 'race') {
      const p = race.player;
      if (this.bgTimer) {
        // 联机比赛切到后台：只刹车，让车自己停住并继续广播位姿
        const i = this.input.read(race.mode);
        i.throttle = false;
        i.nitro = false;
        i.drift = false;
        i.item = false;
        i.steer = 0;
        i.brake = !!p && p.state.speed > 1.5;
        view.input = i;
      } else {
        view.input =
          this.demo && p && race.phase === 'racing'
            ? this.bot.update(p.state, view.track, dt)
            : this.input.read(race.mode);
      }
    }
    // 联机：倒计时按服务器的开赛时刻对齐（标签页在后台时本地时钟会停，回来后直接跳到剩下的时间）
    if (view.online && this.netStartAt !== null && !paused && (race.phase === 'grid' || race.phase === 'countdown')) {
      const remain = msUntilStart(this.net, this.netStartAt) / 1000;
      if (race.phase === 'grid') view.gridDelay = Math.max(0, remain - 3);
      else race.syncStart(remain);
    }
    view.update(dt, paused, !this.bgTimer);
    this.ui.hud(race.snapshot(), view.hudView(this.fps, this.settings.touch));
    if (this.finishTimer > 0 && !paused) {
      this.finishTimer -= dt;
      if (this.finishTimer <= 0) this.showResults();
    }
    this.watchFps(dt, paused);
  }

  /** 帧率持续偏低时自动降一档画质（只降不升；玩家手动改过画质后不再干预） */
  private watchFps(dt: number, paused: boolean): void {
    if (paused || this.state !== 'race' || !this.autoQuality || document.hidden) return;
    if (this.fps >= LOW_FPS) {
      this.lowFpsTime = Math.max(0, this.lowFpsTime - dt);
      return;
    }
    this.lowFpsTime += dt;
    if (this.lowFpsTime < LOW_FPS_SECONDS) return;
    this.lowFpsTime = 0;
    const q = this.settings.quality;
    const next = q === 'high' ? 'medium' : q === 'medium' ? 'low' : null;
    if (!next) return;
    this.applySettings({ ...this.settings, quality: next }, true);
    this.ui.notice?.('帧率偏低，已自动降低画质');
  }

  private onResize = (): void => {
    this.gfx.resize();
    this.ui.resize();
  };

  private onVisibility = (): void => {
    if (document.hidden) {
      if (this.state === 'race') {
        if (this.view?.online) {
          // 联机没有暂停：后台定时器接着推进（后台标签页的定时器会被浏览器压到一秒一次）
          if (!this.bgTimer) this.bgTimer = window.setInterval(() => this.tick(performance.now()), 100);
        } else {
          this.togglePause();
        }
      }
    } else if (this.bgTimer) {
      clearInterval(this.bgTimer);
      this.bgTimer = 0;
    }
    this.last = performance.now();
  };

  private onContextRestored = (): void => {
    // 环境贴图是烘焙出来的渲染目标，上下文恢复后它的 GL 句柄已经丢了，要重新烘焙
    this.view?.rebuildEnvironment();
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    if (this.bgTimer) clearInterval(this.bgTimer);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.disposeView();
    this.input.dispose();
    this.ui.dispose();
    this.audio.dispose();
    this.gfx.dispose();
    this.root.remove();
  }
}
