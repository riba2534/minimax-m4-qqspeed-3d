import type { NetEvent, NetPose, NetStart, RoomInfo, RoomPlayer } from './types';

/**
 * 联机报文（JSON 文本帧）。字段名尽量短，位姿用数组装，省掉字段名。
 * 服务端实现见 worker/src/index.js，两边靠这份约定对上。
 *
 * 客户端 → 服务器
 *   { t: 'create', name, trackId, mode: 'speed', laps }   创建房间（连接时已指定房间号）
 *   { t: 'join', roomId }                                  加入房间
 *   { t: 'leave' }                                         离开房间
 *   { t: 'profile', name, carId, paint }                   昵称 / 车 / 涂装
 *   { t: 'ready', ready }                                  准备状态
 *   { t: 'start', fillAI }                                 房主开赛
 *   { t: 'p', d: number[17] }                              位姿（NetPose 按字段顺序）
 *   { t: 'e', e: NetEvent }                                事件
 *   { t: 'ping', c }                                       心跳，c 是本机发送时刻
 *
 * 服务器 → 客户端
 *   { t: 'welcome', id, now, v }                           连上：玩家 id、服务器时间、协议版本
 *   { t: 'room', room: RoomInfo | null, players }          房间状态；room 为 null 表示已不在房间
 *   { t: 'start', ...NetStart }                            开赛；迟到的人会补发同一份（startAt 已过去，elapsed 是本局已进行的毫秒数）
 *   { t: 'p', id, d }                                      别人的位姿
 *   { t: 'e', id, e }                                      别人的事件
 *   { t: 'pong', c, now }                                  心跳应答
 *   { t: 'error', code, msg }                              操作被拒绝；code 见下
 *
 * error 的 code：ROOM_EXISTS ROOM_FULL NO_ROOM ALREADY_JOINED BAD_REQUEST NOT_HOST NOT_READY RACING ROOM_LIMIT
 *
 * 连接地址：/ws?room=<房间号>&cid=<本标签页的 32 位十六进制密钥>。
 * 服务器用 cid 的 SHA-256 前 16 位当公开玩家 id：同一个 cid 断线重连后 id 不变、仍在比赛名单里。
 *
 * 另有 HTTP：GET /health → { ok, now, v }；GET /rooms → RoomInfo[]（按人数从多到少）。
 */

export const NET_PROTOCOL_VERSION = 1;

export const LIMITS = {
  roomName: 24,
  nick: 16,
  carId: 24,
  paint: 16,
  trackId: 32,
  laps: 9,
  chat: 80,
  maxPlayers: 6,
} as const;

/** 位姿数组的长度（NetPose 的字段数） */
export const POSE_SIZE = 17;

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const flag = (v: number): number => (v ? 1 : 0);

/** NetPose → 17 个数字。任何一个不是有限数就整包不发 */
export function packPose(p: NetPose): number[] | null {
  const d = [
    round2(p.x),
    round2(p.y),
    round2(p.z),
    round3(p.h),
    round3(p.va),
    round2(p.sp),
    flag(p.dr),
    p.dd > 0 ? 1 : p.dd < 0 ? -1 : 0,
    flag(p.nt),
    flag(p.bs),
    round2(p.st),
    flag(p.sh),
    flag(p.fog),
    round2(p.s),
    round2(p.d),
    Math.round(p.lap),
    flag(p.fin),
  ];
  for (const v of d) if (!Number.isFinite(v)) return null;
  return d;
}

export function unpackPose(d: unknown): NetPose | null {
  if (!Array.isArray(d) || d.length !== POSE_SIZE) return null;
  for (const v of d) if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const a = d as number[];
  return {
    x: a[0]!,
    y: a[1]!,
    z: a[2]!,
    h: a[3]!,
    va: a[4]!,
    sp: a[5]!,
    dr: a[6]!,
    dd: a[7]!,
    nt: a[8]!,
    bs: a[9]!,
    st: a[10]!,
    sh: a[11]!,
    fog: a[12]!,
    s: a[13]!,
    d: a[14]!,
    lap: a[15]!,
    fin: a[16]!,
  };
}

/** 发出前把事件收拾干净：聊天太长的截掉，不认识的类型不发 */
export function cleanEvent(ev: NetEvent): NetEvent | null {
  switch (ev.type) {
    case 'chat': {
      const text = ev.text.trim().slice(0, LIMITS.chat);
      return text ? { type: 'chat', text } : null;
    }
    case 'finish':
      return Number.isFinite(ev.time) && Number.isFinite(ev.rank) ? ev : null;
    default:
      return ev;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isRoomInfo(v: unknown): v is RoomInfo {
  if (!isRecord(v)) return false;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.hostId === 'string' &&
    typeof v.trackId === 'string' &&
    (v.mode === 'speed' || v.mode === 'item') &&
    isCount(v.laps) &&
    (v.phase === 'lobby' || v.phase === 'racing') &&
    isCount(v.players) &&
    isCount(v.max)
  );
}

export function isRoomPlayer(v: unknown): v is RoomPlayer {
  if (!isRecord(v)) return false;
  return (
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    typeof v.carId === 'string' &&
    typeof v.paint === 'string' &&
    typeof v.ready === 'boolean' &&
    typeof v.isHost === 'boolean'
  );
}

const ITEM_IDS = new Set<string>(['missile', 'shield', 'oil', 'lightning', 'magnet', 'fog']);

export function isNetEvent(v: unknown): v is NetEvent {
  if (!isRecord(v)) return false;
  switch (v.type) {
    case 'boost':
      return typeof v.kind === 'string';
    case 'itemPickup':
    case 'itemUse':
      return typeof v.item === 'string' && ITEM_IDS.has(v.item);
    case 'itemHit':
      return typeof v.item === 'string' && ITEM_IDS.has(v.item) && typeof v.by === 'string';
    case 'shieldBlock':
      return true;
    case 'finish':
      return isCount(v.time) && isCount(v.rank);
    case 'chat':
      return typeof v.text === 'string';
    default:
      return false;
  }
}

export function isNetStart(v: unknown): v is NetStart {
  if (!isRecord(v)) return false;
  return (
    typeof v.roomId === 'string' &&
    typeof v.trackId === 'string' &&
    (v.mode === 'speed' || v.mode === 'item') &&
    isCount(v.laps) &&
    isCount(v.seed) &&
    isCount(v.fillAI) &&
    isCount(v.startAt) &&
    (v.elapsed === undefined || isCount(v.elapsed)) &&
    Array.isArray(v.players) &&
    v.players.every(isRoomPlayer)
  );
}

/** 只保留契约里的字段（服务端会多带一个创建时间） */
export function toRoomInfo(v: RoomInfo): RoomInfo {
  return {
    id: v.id,
    name: v.name,
    hostId: v.hostId,
    trackId: v.trackId,
    mode: v.mode,
    laps: v.laps,
    phase: v.phase,
    players: v.players,
    max: v.max,
  };
}

/** 服务器发来的报文（收到后按 t 分发） */
export type ServerMessage =
  | { t: 'welcome'; id: unknown; now: unknown; v: unknown }
  | { t: 'room'; room: unknown; players: unknown }
  | { t: 'start' } & Record<string, unknown>
  | { t: 'p'; id: unknown; d: unknown }
  | { t: 'e'; id: unknown; e: unknown }
  | { t: 'pong'; c: unknown; now: unknown }
  | { t: 'error'; code: unknown; msg: unknown };
