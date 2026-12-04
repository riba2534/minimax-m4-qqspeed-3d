/**
 * 全项目共享的类型契约。
 * 约定：长度 = 米，时间 = 秒，角度 = 弧度，速度 = m/s（界面显示再乘 3.6）。
 * 朝向 h：forward = (sin h, cos h)，right = (-cos h, sin h)；h 增大 = 左转。
 * 赛道横向偏移 d：沿赛道 right 方向为正（右侧）。
 */

export type GameMode = 'speed' | 'item';
export type Difficulty = 'easy' | 'normal' | 'hard' | 'master';
export type Quality = 'low' | 'medium' | 'high';

// ---------------------------------------------------------------- 输入

export interface InputState {
  /** ↑ 油门 */
  throttle: boolean;
  /** ↓ 刹车 / 倒车 */
  brake: boolean;
  /** -1 左 … +1 右 */
  steer: number;
  /** Shift 漂移 */
  drift: boolean;
  /** Ctrl / 空格：氮气（竞速模式） */
  nitro: boolean;
  /** 道具键（道具模式） */
  item: boolean;
  /** R 复位 */
  reset: boolean;
  /** 小喷键（触屏用）：和重新按下油门一样，只产生一次上升沿 */
  boost: boolean;
}

export function emptyInput(): InputState {
  return { throttle: false, brake: false, steer: 0, drift: false, nitro: false, item: false, reset: false, boost: false };
}

// ---------------------------------------------------------------- 车辆

export type BoostKind = 'mini' | 'double' | 'duanwei' | 'land' | 'wall' | 'start' | 'pad' | 'magnet';

export interface CarSpec {
  id: string;
  name: string;
  nameEn: string;
  /** 级别：入门 / 进阶 / 顶级 */
  tier: 'C' | 'B' | 'A' | 'S';
  desc: string;
  /** 车库展示用评分，0–10 */
  stats: { topSpeed: number; accel: number; handling: number; nitro: number; drift: number };
  /** 物理参数 */
  topSpeed: number; // 基础极速 m/s
  accel: number; // 起步加速度 m/s²
  handling: number; // 转向倍率，1 = 标准
  nitroPower: number; // 氮气期间额外极速 m/s
  nitroDuration: number; // 氮气持续秒数
  nitroCharge: number; // 集气效率倍率
  driftLoss: number; // 漂移掉速倍率，越小越稳
  weight: number; // 碰撞质量
  /** 外观 */
  model: string; // 对应 src/cars 里的车型 id
  defaultPaint: string;
  paints: string[];
}

export interface VehicleState {
  // 位置与姿态
  x: number;
  y: number;
  z: number;
  heading: number; // 车身朝向
  velAng: number; // 运动方向（速度方向）
  vx: number;
  vz: number;
  vy: number;
  speed: number; // 速率 >= 0
  fwdSpeed: number; // 沿车头方向的有符号速度
  slip: number; // 侧滑角 = heading - velAng
  grounded: boolean;
  airTime: number;
  steer: number; // 平滑后的转向 -1..1
  throttle: boolean; // 当前是否踩着油门（供音效用）
  // 漂移
  drifting: boolean;
  driftDir: number; // -1 左 / +1 右 / 0
  driftTime: number;
  // 加速
  nitroTime: number; // 当前氮气剩余秒数
  nitroCount: number; // 库存氮气瓶
  nitroGauge: number; // 集气 0..1
  boostTime: number; // 小喷 / 落地喷 / 加速带 剩余
  boostPower: number; // 额外极速 m/s
  boostKind: BoostKind | null;
  // 赛道关系
  idx: number; // 最近采样点下标
  s: number; // 沿赛道距离 0..L
  d: number; // 横向偏移，右为正
  lap: number; // 已完成圈数
  progress: number; // 累计里程，排名用
  // 状态
  stun: number; // 被击中打转剩余
  shield: number; // 护盾剩余
  shock: number; // 闪电减速剩余
  magnet: number; // 磁铁加速剩余
  fog: number; // 被迷雾笼罩剩余
  finished: boolean;
  finishTime: number;
  rank: number;
  // 计时
  lapStart: number;
  bestLap: number;
  lastLap: number;
  // 输入边沿（由车辆自己维护）
  prevThrottle: boolean;
  prevDrift: boolean;
  prevNitro: boolean;
  prevItem: boolean;
  prevReset: boolean;
  prevBoost: boolean;
}

export function createVehicleState(): VehicleState {
  return {
    x: 0, y: 0, z: 0,
    heading: 0, velAng: 0,
    vx: 0, vz: 0, vy: 0,
    speed: 0, fwdSpeed: 0, slip: 0,
    grounded: true, airTime: 0, steer: 0, throttle: false,
    drifting: false, driftDir: 0, driftTime: 0,
    nitroTime: 0, nitroCount: 0, nitroGauge: 0,
    boostTime: 0, boostPower: 0, boostKind: null,
    idx: -1, s: 0, d: 0, lap: 0, progress: 0,
    stun: 0, shield: 0, shock: 0, magnet: 0, fog: 0,
    finished: false, finishTime: 0, rank: 0,
    lapStart: 0, bestLap: 0, lastLap: 0,
    prevThrottle: false, prevDrift: false, prevNitro: false, prevItem: false, prevReset: false, prevBoost: false,
  };
}

// ---------------------------------------------------------------- 道具

export type ItemId = 'missile' | 'shield' | 'oil' | 'lightning' | 'magnet' | 'fog';

export interface ItemBox {
  id: number;
  s: number;
  d: number;
  x: number;
  y: number;
  z: number;
  active: boolean;
  respawn: number; // 剩余复活秒数
}

export interface Hazard {
  id: number;
  kind: 'oil';
  owner: number;
  s: number;
  d: number;
  x: number;
  y: number;
  z: number;
  ttl: number;
}

export interface Projectile {
  id: number;
  kind: 'missile';
  owner: number;
  target: number; // 目标 racer id，-1 表示无
  s: number;
  d: number;
  x: number;
  y: number;
  z: number;
  ttl: number;
  speed: number;
}

// ---------------------------------------------------------------- 比赛

export type RacePhase = 'grid' | 'countdown' | 'racing' | 'finished';

export type RaceEvent =
  | { type: 'countdown'; n: number }
  | { type: 'go' }
  | { type: 'boost'; racer: number; kind: BoostKind | 'nitro' }
  | { type: 'nitroEnd'; racer: number }
  | { type: 'driftStart'; racer: number }
  | { type: 'driftEnd'; racer: number; duration: number; valid: boolean }
  | { type: 'wallHit'; racer: number; intensity: number; side: number; x: number; z: number }
  | { type: 'takeoff'; racer: number }
  | { type: 'land'; racer: number; airTime: number }
  | { type: 'lap'; racer: number; lap: number; lapTime: number; best: boolean }
  | { type: 'finish'; racer: number; time: number; rank: number }
  | { type: 'overtake'; racer: number; from: number; to: number }
  | { type: 'itemPickup'; racer: number; box: number; item: ItemId }
  | { type: 'itemUse'; racer: number; item: ItemId }
  | { type: 'itemHit'; racer: number; item: ItemId; by: number }
  | { type: 'shieldBlock'; racer: number }
  | { type: 'reset'; racer: number };

export interface Standing {
  id: number;
  name: string;
  rank: number;
  lap: number;
  progress: number;
  finished: boolean;
  time: number;
  isPlayer: boolean;
  paint: string;
}

export interface HudSnapshot {
  phase: RacePhase;
  /** 倒计时：3、2、1，0 表示出发 */
  countdown: number;
  time: number;
  speedKmh: number;
  nitroGauge: number;
  nitroCount: number;
  nitroActive: boolean;
  boostActive: boolean;
  drifting: boolean;
  airborne: boolean;
  lap: number;
  totalLaps: number;
  rank: number;
  total: number;
  lapTime: number;
  bestLap: number;
  lastLap: number;
  wrongWay: boolean;
  item: ItemId | null;
  shield: boolean;
  stunned: boolean;
  /** 被迷雾笼罩（道具） */
  fogged: boolean;
  /** 被闪电减速（道具） */
  shocked: boolean;
  /** 本机没有参赛（联机比赛进行中才加入，在观战） */
  spectating: boolean;
  standings: Standing[];
}

export interface RacerSetup {
  name: string;
  kind: 'player' | 'ai' | 'remote';
  spec: CarSpec;
  paint: string;
  /** AI 水平 0..1.1（玩家和远端车忽略） */
  skill?: number;
}
