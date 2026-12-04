import type { GameMode, ItemId } from '../sim/types';

/**
 * 联机契约：客户端 ↔ 房间服务器（Cloudflare Worker + Durable Object）。
 * 联机只支持竞速模式。每个客户端自己算自己的车，把位姿广播出去；
 * 服务器只负责房间、同步出发时刻和转发。
 */

export interface RoomInfo {
  id: string;
  name: string;
  hostId: string;
  trackId: string;
  mode: GameMode;
  laps: number;
  phase: 'lobby' | 'racing';
  players: number;
  max: number;
}

export interface RoomPlayer {
  id: string;
  name: string;
  carId: string;
  paint: string;
  ready: boolean;
  isHost: boolean;
}

export interface NetStart {
  roomId: string;
  trackId: string;
  mode: GameMode;
  laps: number;
  seed: number;
  /** 补几个 AI 到 6 人 */
  fillAI: number;
  /** 服务器时间戳（毫秒）：这一刻所有车同时出发 */
  startAt: number;
  /** 本局已经进行了多久（毫秒，服务器算的）：开赛广播是 0，中途加入或重连补发时带着已进行的时间 */
  elapsed?: number;
  players: RoomPlayer[];
}

/** 一辆车的网络位姿。数值越小越好，字段名会直接出现在报文里。 */
export interface NetPose {
  x: number;
  y: number;
  z: number;
  /** 车身朝向 */
  h: number;
  /** 运动方向 */
  va: number;
  sp: number;
  /** 是否漂移 0/1 */
  dr: number;
  /** 漂移方向 -1/0/1 */
  dd: number;
  /** 氮气中 0/1 */
  nt: number;
  /** 小喷 / 加速带中 0/1 */
  bs: number;
  /** 眩晕剩余秒数 */
  st: number;
  /** 护盾中 0/1 */
  sh: number;
  fog: number;
  s: number;
  d: number;
  lap: number;
  /** 已完赛 0/1 */
  fin: number;
}

export type NetEvent =
  | { type: 'boost'; kind: string }
  | { type: 'itemPickup'; item: ItemId }
  | { type: 'itemUse'; item: ItemId }
  | { type: 'itemHit'; item: ItemId; by: string }
  | { type: 'shieldBlock' }
  | { type: 'finish'; time: number; rank: number }
  | { type: 'chat'; text: string };

export interface NetHandlers {
  onStatus(status: 'connecting' | 'open' | 'closed', detail?: string): void;
  onRooms(rooms: RoomInfo[]): void;
  /** 房间状态变化；离开房间时 room 为 null */
  onRoom(room: RoomInfo | null, players: RoomPlayer[]): void;
  onStart(start: NetStart): void;
  onPose(playerId: string, pose: NetPose): void;
  onEvent(playerId: string, ev: NetEvent): void;
}

export interface NetClient {
  readonly status: 'idle' | 'connecting' | 'open' | 'closed';
  /** 本机在服务器上的玩家 id */
  readonly selfId: string;
  connect(): Promise<void>;
  listRooms(): void;
  createRoom(opts: { name: string; trackId: string; mode: GameMode; laps: number }): void;
  joinRoom(roomId: string): void;
  leaveRoom(): void;
  setProfile(p: { name: string; carId: string; paint: string }): void;
  setReady(ready: boolean): void;
  /** 房主发起比赛。fillAI：补几个 AI 到 6 人 */
  startRace(fillAI: number): void;
  sendPose(pose: NetPose): void;
  sendEvent(ev: NetEvent): void;
  dispose(): void;
}
