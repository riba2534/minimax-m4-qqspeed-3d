import { createAudio, type GameAudio, type MusicId } from '../audio';
import { CAR_SPECS, createCarViewer, getCarSpec } from '../cars';
import { Input } from '../input/input';
import { createNetClient, msUntilStart, type NetClient } from '../net';
import { BotDriver } from '../sim/bot';
import { createLobby } from '../net/lobby';
import type { NetStart, RoomInfo, RoomPlayer } from '../net/types';
import { Gfx } from '../render/gfx';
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

  constructor(private root: HTMLElement) {
    const canvas = root.querySelector<HTMLCanvasElement>('canvas#game');
    const uiRoot = root.querySelector<HTMLElement>('#ui');
    if (!canvas || !uiRoot) throw new Error('页面缺少 #game 画布或 #ui 容器');

    this.settings = loadSettings();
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
      onStart: (start) => this.onNetStart(start),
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
        startRace: () => this.startRace(),
        openGarage: () => this.ui.show('garage'),
        toMenu: () => this.toMenu(),
        pause: () => this.togglePause(),
        resume: () => this.togglePause(),
        restart: () => (this.view?.online ? this.toMenu() : this.startRace()),
        quit: () => this.toMenu(),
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

    const params = new URLSearchParams(location.search);
    this.demo = params.has('demo');
    if (params.has('autostart')) this.startRace();

    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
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

  private applySettings(s: Settings): void {
    const qualityChanged = s.quality !== this.settings.quality;
    Object.assign(this.settings, s);
    saveSettings(this.settings);
    this.audio.setVolumes(this.settings);
    this.input.autoThrottle = this.settings.touch;
    if (qualityChanged) this.gfx.setQuality(this.settings.quality);
  }

  private startRace(): void {
    this.audio.unlock();
    const sel = this.selections;
    saveSelections(sel);
    const entry = this.trackCache.get(sel.trackId);
    if (!entry) return;
    this.disposeView();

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
    this.state = 'race';
    this.finishTimer = -1;
    this.audio.setPaused(false);
    this.ui.show('race');
    this.audio.playMusic(RACE_MUSIC[TRACKS.indexOf(entry.def) % RACE_MUSIC.length]!);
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

  /** 联机开赛：按服务器给的名单和开赛时刻建比赛 */
  private onNetStart(start: NetStart): void {
    const entry = this.trackCache.get(start.trackId);
    if (!entry) return;
    this.disposeView();

    const selfId = this.net.selfId;
    const racers: RacerSetup[] = start.players.map((p) => ({
      name: p.name,
      kind: p.id === selfId ? 'player' : 'remote',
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
    // 倒计时 3 秒，出发时刻对齐服务器的 startAt
    this.view.gridDelay = Math.max(0, msUntilStart(this.net, start.startAt) / 1000 - 3);

    this.state = 'race';
    this.finishTimer = -1;
    this.audio.setPaused(false);
    this.ui.show('race');
    this.audio.playMusic(RACE_MUSIC[TRACKS.indexOf(entry.def) % RACE_MUSIC.length]!);
  }

  /** 联机房间名单变化：比赛中有玩家退出，就把他的车移出比赛 */
  private onNetRoom(room: RoomInfo | null, players: RoomPlayer[]): void {
    const view = this.view;
    if (!view || !view.online) return;
    if (!room) {
      view.setNet(null, new Map());
      return;
    }
    const alive = new Set(players.map((p) => p.id));
    for (const id of view.netPlayerIds()) {
      if (!alive.has(id)) view.removeNetPlayer(id);
    }
  }

  private onRaceEvent(ev: RaceEvent): void {
    if (!this.view) return;
    this.ui.onRaceEvent(ev, this.view.race.snapshot());
  }

  private showResults(): void {
    const view = this.view;
    const p = view?.race.player;
    const entry = view ? this.trackCache.get(this.selections.trackId) : undefined;
    if (!view || !p || !entry) return;
    const data: ResultsData = {
      standings: view.race.snapshot().standings,
      trackName: entry.def.name,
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
      this.state = 'paused';
      this.audio.setPaused(true);
      this.ui.show('pause');
    } else if (this.state === 'paused') {
      this.state = 'race';
      this.audio.setPaused(false);
      this.ui.show('race');
    }
  }

  private toMenu(): void {
    this.net.leaveRoom();
    this.disposeView();
    // 菜单状态下主循环不渲染，把画布上残留的最后一帧清掉
    this.gfx.renderer.clear();
    this.state = 'menu';
    this.audio.setPaused(false);
    this.ui.show('menu');
    this.audio.playMusic('menu');
  }

  private disposeView(): void {
    this.view?.dispose();
    this.view = null;
    this.finishTimer = -1;
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;

    const view = this.view;
    if (view) {
      const paused = this.state === 'paused';
      if (!paused && this.state === 'race') {
        const p = view.race.player;
        view.input =
          this.demo && p && view.race.phase === 'racing'
            ? this.bot.update(p.state, view.track, dt)
            : this.input.read(view.race.mode);
      }
      view.update(dt, paused);
      this.ui.hud(view.race.snapshot(), view.hudView(this.fps, this.settings.touch));
      if (this.finishTimer > 0 && !paused) {
        this.finishTimer -= dt;
        if (this.finishTimer <= 0) this.showResults();
      }
    }
  };

  private onResize = (): void => {
    this.gfx.resize();
    this.ui.resize();
  };

  private onVisibility = (): void => {
    if (document.hidden && this.state === 'race') this.togglePause();
    this.last = performance.now();
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.disposeView();
    this.input.dispose();
    this.ui.dispose();
    this.audio.dispose();
    this.gfx.dispose();
    this.root.remove();
  }
}
