import type { CarViewer } from '../cars/types';
import type { CarSpec, Difficulty, GameMode, HudSnapshot, Quality, RaceEvent, Standing } from '../sim/types';

/** 界面层与游戏层之间的契约。界面只通过 UIActions 发起操作，只通过 UI 接口接收数据。 */

export interface Settings {
  quality: Quality;
  /** 0..1 */
  master: number;
  music: number;
  sfx: number;
  /** 是否显示触屏按键 */
  touch: boolean;
  showFps: boolean;
  /** 玩家昵称 */
  name: string;
}

/** 菜单里的赛道卡片信息 */
export interface TrackInfo {
  id: string;
  name: string;
  nameEn: string;
  tagline: string;
  /** 1..5 */
  difficulty: number;
  laps: number;
  /** 赛道长度（米） */
  length: number;
  /** 小地图折线 [x0, z0, x1, z1, ...] */
  minimap: number[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** 主题强调色（#rrggbb），用于卡片和 HUD 配色 */
  accent: string;
}

export interface UISelections {
  mode: GameMode;
  trackId: string;
  carId: string;
  paint: string;
  difficulty: Difficulty;
  laps: number;
}

export type VirtualKey = 'left' | 'right' | 'throttle' | 'brake' | 'drift' | 'nitro' | 'item' | 'reset' | 'boost';

export type ScreenName = 'loading' | 'menu' | 'garage' | 'lobby' | 'race' | 'pause' | 'results' | 'error';

/** 界面能发起的所有操作 */
export interface UIActions {
  /** 按当前选择开赛 */
  startRace(): void;
  openGarage(): void;
  /** 回主菜单（比赛结束后也走这里） */
  toMenu(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  /** 退出比赛回主菜单 */
  quit(): void;
  /** 从联机大厅返回主菜单：先退出房间，再回菜单 */
  leaveLobby(): void;
  applySettings(s: Settings): void;
  /** 触屏按键按下 / 抬起 */
  virtualKey(key: VirtualKey, down: boolean): void;
  /** 联机大厅。没有联机功能时返回 null，界面应隐藏联机入口 */
  createLobby(container: HTMLElement): { dispose(): void } | null;
  /** 界面音效 */
  uiSound(name: 'click' | 'back' | 'hover' | 'start'): void;
}

export interface UIContext {
  /** 联机功能是否可用。纯标记，不发请求；可用时界面的联机入口才显示 */
  online: boolean;
  tracks: TrackInfo[];
  cars: CarSpec[];
  /** 当前选择。界面修改选择时直接改这个对象的字段 */
  selections: UISelections;
  settings: Settings;
  actions: UIActions;
  /** 车库和菜单里的 3D 展台 */
  createCarViewer(canvas: HTMLCanvasElement): CarViewer;
}

/** HUD 每帧除了比赛快照之外还要的数据 */
export interface HudView {
  /** 本场比赛的模式。道具槽、道具键只在 item 模式显示 */
  mode: GameMode;
  minimap: number[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  cars: { id: number; x: number; z: number; isPlayer: boolean; paint: string }[];
  /** 其它车头顶的名牌，屏幕像素坐标 */
  tags: { id: number; name: string; rank: number; x: number; y: number; visible: boolean }[];
  fps: number;
  touch: boolean;
  /** 本场是联机比赛：HUD 多一个「退出」入口（联机不能暂停） */
  online: boolean;
}

export interface ResultsData {
  standings: Standing[];
  trackName: string;
  mode: GameMode;
  laps: number;
  playerRank: number;
  bestLap: number;
  time: number;
}

export interface UI {
  /** 切换界面。data：results 界面收 ResultsData；error 界面收 { message: string } */
  show(screen: ScreenName, data?: unknown): void;
  /** 加载进度 0..1 */
  progress(ratio: number, label?: string): void;
  /** 屏幕顶部的一条提示（掉线、画质自动调整等），几秒后自动消失 */
  notice(text: string, kind?: 'info' | 'error'): void;
  /** 比赛 HUD，每帧调用。只在数值变化时改 DOM */
  hud(snapshot: HudSnapshot, view: HudView): void;
  /** 比赛事件：倒计时、飘字、道具提示等 */
  onRaceEvent(ev: RaceEvent, snapshot: HudSnapshot): void;
  resize(): void;
  dispose(): void;
}
