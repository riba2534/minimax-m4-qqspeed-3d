/**
 * 联机客户端：连服务器、对时、房间操作、位姿和事件收发。
 *
 * 用法：
 *   const net = createNetClient({ onStatus, onRooms, onRoom, onStart, onPose, onEvent });
 *   await net.connect();                 // 永远 resolve，结果看 net.status
 *   net.listRooms(); net.createRoom({ name, trackId, mode: 'speed', laps });
 *   net.joinRoom(id); net.setReady(true); net.startRace(2);
 *   net.sendPose(pose);                  // 调用方按 20 Hz 调，内部限频到 22 Hz
 *   net.sendEvent({ type: 'boost', kind: 'mini' });
 *
 * 状态：
 *   idle       还没调 connect()
 *   connecting 正在连服务器，或房间连接断了正在重连
 *   open       联机服务可用（不在房间时：HTTP 探得到；在房间里：房间连接正常）
 *   closed     连不上，或房间连接重连几次都失败。单机不受影响
 *
 * 联机不可用时所有方法都安静地什么也不做，不抛异常。
 */
import { nowMs, ServerClock } from './clock';
import { resolveNetEndpoints } from './config';
import {
  cleanEvent,
  isNetEvent,
  isNetStart,
  isRecord,
  isRoomInfo,
  isRoomPlayer,
  LIMITS,
  packPose,
  toRoomInfo,
  unpackPose,
  type ServerMessage,
} from './protocol';
import type { NetClient, NetEvent, NetHandlers, NetPose, NetStart, RoomInfo, RoomPlayer } from './types';

export type * from './types';
export { resolveNetEndpoints, ONLINE_WS, LOCAL_WS } from './config';
export { LIMITS } from './protocol';

export type NetStatus = NetClient['status'];

export interface NetChat {
  seq: number;
  id: string;
  name: string;
  text: string;
}

export interface NetNotice {
  /** 每次递增，界面靠它判断是不是新提示 */
  seq: number;
  kind: 'info' | 'error';
  text: string;
}

/** 联机层的状态快照，大厅界面订阅它来重画 */
export interface NetState {
  status: NetStatus;
  /** 状态说明：断开原因、正在重连等 */
  detail: string;
  selfId: string;
  room: RoomInfo | null;
  players: RoomPlayer[];
  /** 最近一次开赛信息（含迟到者补发的） */
  start: NetStart | null;
  /** 最近一次列房间的结果 */
  rooms: RoomInfo[];
  /** rooms 每更新一次加 1 */
  roomsSeq: number;
  notice: NetNotice | null;
  chat: NetChat[];
  /** 往返延迟（毫秒），还没测到时为 -1 */
  rtt: number;
}

/** createNetClient 实际返回的对象：契约接口 + 联机层自己的扩展 */
export interface NetSession extends NetClient {
  readonly room: RoomInfo | null;
  readonly players: RoomPlayer[];
  readonly lastStart: NetStart | null;
  readonly rtt: number;
  /** 估算的服务器时间（毫秒），和 NetStart.startAt 是同一条时间轴 */
  serverNow(): number;
  /** 订阅状态变化（订阅时立刻回调一次）。返回取消订阅函数 */
  subscribe(listener: (state: NetState) => void): () => void;
}

const POSE_MIN_INTERVAL_MS = 45; // 位姿最快 22 Hz
const EVENT_BURST = 10;
const EVENT_REFILL_PER_S = 10;
const PING_INTERVAL_MS = 5000;
const SILENCE_TIMEOUT_MS = 25000;
const HEALTH_INTERVAL_MS = 20000;
const CONNECT_TIMEOUT_MS = 6000;
const MAX_RETRIES = 5;
const RETRY_BASE_MS = 600;
const ROOM_ID_RE = /^[a-z0-9]{4,24}$/;
const ROOM_ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

type Timer = ReturnType<typeof setTimeout>;

const sessions = new WeakMap<NetClient, NetSession>();

const CID_KEY = 'qqspeed-net-cid';
const CID_CHANNEL = 'qqspeed-net-cid';

/** 一个新的身份密钥：32 位十六进制。同一个页面里的多个客户端（预览页）各用一个 */
export function newCid(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface CidMessage {
  /** who：这个密钥还有谁在用；here：我还在用 */
  t: 'who' | 'here';
  cid: string;
  token: string;
}

let cidReady: Promise<string> | null = null;

/**
 * 本标签页的身份密钥：32 位十六进制，存在 sessionStorage 里，刷新页面不变。
 * 服务器用它算出公开 id（cid 本身不发给别的客户端），断线重连后还是同一个人。
 *
 * 复制标签页会把 sessionStorage 拷到新页面，两个页面用同一个密钥会互相把对方顶出房间。
 * 所以第一次要用密钥时，先在 BroadcastChannel 上问一句「这个密钥还有谁在用」（最多等 0.2 秒）：
 * 有别的页面应答就换一个新的。刷新时旧页面已经销毁，没有应答，沿用旧密钥。
 */
function claimCid(): Promise<string> {
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem(CID_KEY);
  } catch {
    // 读不到就当没有
  }
  const candidate = saved && /^[0-9a-f]{32}$/.test(saved) ? saved : newCid();
  const token = newCid();
  const finish = (id: string): string => {
    try {
      sessionStorage.setItem(CID_KEY, id);
    } catch {
      // 存不了（隐私模式等）就用内存里的
    }
    return id;
  };
  if (typeof BroadcastChannel !== 'function') return Promise.resolve(finish(candidate));
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(CID_CHANNEL);
  } catch {
    return Promise.resolve(finish(candidate));
  }
  return new Promise<string>((resolve) => {
    let mine: string | null = null; // 还没定下来之前不替别人应答
    let settled = false;
    const post = (t: CidMessage['t'], cid: string): void => channel.postMessage({ t, cid, token } satisfies CidMessage);
    const settle = (id: string): void => {
      if (settled) return;
      settled = true;
      mine = finish(id);
      resolve(mine);
    };
    channel.addEventListener('message', (e: MessageEvent) => {
      const m = e.data as Partial<CidMessage> | null;
      if (!m || typeof m.cid !== 'string' || m.token === token) return;
      if (m.t === 'who' && mine === m.cid) post('here', mine);
      else if (m.t === 'here' && m.cid === candidate) settle(newCid());
    });
    post('who', candidate);
    setTimeout(() => settle(candidate), 200);
  });
}

function cid(): Promise<string> {
  cidReady ??= claimCid();
  return cidReady;
}

/** 拿到客户端的扩展接口；不是 createNetClient 建的客户端返回 null */
export function sessionOf(net: NetClient): NetSession | null {
  return sessions.get(net) ?? null;
}

/** 估算的服务器时间（毫秒）。拿不到联机客户端时退回本机时间 */
export function serverNow(net?: NetClient): number {
  const session = net ? sessions.get(net) : undefined;
  return session ? session.serverNow() : Date.now();
}

/** 距离开赛还有多少毫秒（已经过了就是负数） */
export function msUntilStart(net: NetClient, startAt: number): number {
  return startAt - serverNow(net);
}

function trimTo(s: string, max: number): string {
  const chars = [...s.trim()];
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('');
}

function clampInt(v: number, lo: number, hi: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
}

function describeError(e: unknown): string {
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) return '连接超时';
  if (e instanceof TypeError) return '无法连接联机服务器';
  return e instanceof Error && e.message ? e.message : '无法连接联机服务器';
}

function newRoomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let id = '';
  for (const b of bytes) id += ROOM_ID_CHARS[b % ROOM_ID_CHARS.length];
  return id;
}

function guard(name: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.error(`[net] ${name} 回调出错`, e);
  }
}

export function createNetClient(handlers: NetHandlers, options: { cid?: string } = {}): NetClient {
  const ep = resolveNetEndpoints();
  // 同一个页面里的第二个客户端要换一个身份，否则服务器会把前一个当成重连顶掉
  const ownCid = options.cid ? Promise.resolve(options.cid) : cid();
  // /health 的样本优先；它一直不通时退而用 WebSocket 心跳的样本
  const healthClock = new ServerClock();
  const wsClock = new ServerClock();
  // 两路样本（/health 探测和 WebSocket 心跳）合在一起，挑往返延迟最小的那次来对时：
  // 弱网下单独一路可能一直很慢，合起来更容易碰到一次快的
  const clock = new ServerClock();
  const listeners = new Set<(state: NetState) => void>();

  let status: NetStatus = 'idle';
  let detail = '';
  let selfId = '';
  let room: RoomInfo | null = null;
  let players: RoomPlayer[] = [];
  let lastStart: NetStart | null = null;
  let rooms: RoomInfo[] = [];
  let roomsSeq = 0;
  let notice: NetNotice | null = null;
  let chat: NetChat[] = [];
  let rtt = -1;
  let seq = 0;

  let profile = { name: '车手', carId: '', paint: '' };
  /** 想进 / 想建的房间。断线重连后靠它回到原来的房间 */
  let intent: { id: string; create: { name: string; trackId: string; mode: 'speed'; laps: number } | null } | null = null;
  let socket: WebSocket | null = null;
  /** 已经收到过房间信息的连接；和 socket 不同说明正在重新加入 */
  let joinedSocket: WebSocket | null = null;
  let retries = 0;
  let healthFailures = 0;
  let disposed = false;

  let retryTimer: Timer | 0 = 0;
  let healthTimer: Timer | 0 = 0;
  let pingTimer: Timer | 0 = 0;
  let poseTimer: Timer | 0 = 0;
  let lastRecvAt = 0;
  let lastPoseAt = 0;
  let pendingPose: number[] | null = null;
  let eventTokens = EVENT_BURST;
  let eventStamp = nowMs();

  // ---- 状态通知

  function snapshot(): NetState {
    return { status, detail, selfId, room, players, start: lastStart, rooms, roomsSeq, notice, chat, rtt };
  }

  function emit(): void {
    if (listeners.size === 0) return;
    const state = snapshot();
    for (const fn of [...listeners]) guard('subscribe', () => fn(state));
  }

  function setStatus(next: Exclude<NetStatus, 'idle'>, text = ''): void {
    if (status === next && detail === text) return;
    status = next;
    detail = text;
    guard('onStatus', () => handlers.onStatus(next, text || undefined));
    emit();
  }

  function pushNotice(kind: NetNotice['kind'], text: string): void {
    notice = { seq: ++seq, kind, text };
    emit();
  }

  // ---- 对时与探活

  async function probeHealth(): Promise<number> {
    const t0 = nowMs();
    const res = await fetch(`${ep.http}/health`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
    const body: unknown = await res.json();
    const t1 = nowMs();
    if (!isRecord(body) || body.ok !== true || typeof body.now !== 'number') throw new Error('服务器响应异常');
    clock.add(t0, t1, body.now);
    return healthClock.add(t0, t1, body.now);
  }

  async function syncClock(tries: number): Promise<void> {
    let error: unknown;
    for (let i = 0; i < tries; i++) {
      try {
        await probeHealth();
        return;
      } catch (e) {
        error = e;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      }
    }
    throw error;
  }

  function startHealthLoop(): void {
    if (healthTimer) clearInterval(healthTimer);
    healthTimer = setInterval(() => {
      if (disposed || status !== 'open') return;
      void probeHealth().then(
        (probeRtt) => {
          healthFailures = 0;
          if (!socket) rtt = Math.round(probeRtt);
        },
        () => {
          // 连续两次探不到才认定服务器没了；房间连接自己有心跳，不在这里判断
          if (++healthFailures >= 2 && !socket && !disposed) {
            clearInterval(healthTimer);
            healthTimer = 0;
            setStatus('closed', '服务器无响应');
          }
        },
      );
    }, HEALTH_INTERVAL_MS);
  }

  function serverNowMs(): number {
    return clock.now();
  }

  // ---- 房间连接

  function send(obj: unknown): void {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(obj));
  }

  function stopHeartbeat(): void {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = 0;
  }

  function startHeartbeat(ws: WebSocket): void {
    stopHeartbeat();
    pingTimer = setInterval(() => {
      if (socket !== ws) return;
      // 后台标签页的定时器会被浏览器压到一分钟一次，这时别把连接当成断了
      if (document.visibilityState === 'visible' && nowMs() - lastRecvAt > SILENCE_TIMEOUT_MS) {
        ws.close(4000, 'timeout');
        return;
      }
      send({ t: 'ping', c: nowMs() });
    }, PING_INTERVAL_MS);
  }

  function closeSocket(): void {
    const ws = socket;
    socket = null;
    joinedSocket = null;
    stopHeartbeat();
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      ws.close(1000, 'leave');
    } catch {
      // 已经关了
    }
  }

  function openRoomSocket(): void {
    if (disposed || !intent || socket) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = 0;
    const roomId = intent.id;
    // 身份密钥第一次要等「有没有别的页面在用」的应答（最多 0.2 秒）；之后都是现成的
    void ownCid.then((id) => {
      if (disposed || !intent || intent.id !== roomId || socket) return;
      openSocket(roomId, id);
    });
  }

  function openSocket(roomId: string, id: string): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${ep.ws}${ep.ws.includes('?') ? '&' : '?'}room=${roomId}&cid=${id}`);
    } catch {
      handleDisconnect();
      return;
    }
    socket = ws;
    joinedSocket = null;
    let opened = false;
    const openTimer = setTimeout(() => {
      if (!opened) ws.close();
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      opened = true;
      clearTimeout(openTimer);
      if (socket !== ws || !intent) return;
      lastRecvAt = nowMs();
      send({ t: 'profile', ...profile });
      send(intent.create ? { t: 'create', ...intent.create } : { t: 'join', roomId: intent.id });
      startHeartbeat(ws);
    };
    ws.onmessage = (ev) => {
      if (socket !== ws || typeof ev.data !== 'string') return;
      lastRecvAt = nowMs();
      handle(ev.data);
    };
    ws.onclose = (ev) => {
      clearTimeout(openTimer);
      if (socket !== ws) return;
      socket = null;
      joinedSocket = null;
      stopHeartbeat();
      // 同一个身份在另一个页面连上了这个房间：这边别再抢回去
      if (ev.code === 1000 && ev.reason === 'replaced') onReplaced();
      else handleDisconnect();
    };
    ws.onerror = () => {
      // 浏览器只保证出错后会触发 close，统一在那里处理
    };
  }

  /** 房间连接断了：指数退避重连几次，都不行就交给界面退回单机 */
  function handleDisconnect(): void {
    if (disposed || !intent) return;
    retries++;
    if (retries <= MAX_RETRIES) {
      const wait = RETRY_BASE_MS * 2 ** (retries - 1);
      setStatus('connecting', `连接中断，${(wait / 1000).toFixed(1)} 秒后重连（${retries}/${MAX_RETRIES}）`);
      retryTimer = setTimeout(openRoomSocket, wait);
      return;
    }
    const wasInRoom = room !== null;
    room = null;
    players = [];
    lastStart = null;
    if (wasInRoom) guard('onRoom', () => handlers.onRoom(null, []));
    // intent 留着：界面点「重试」时 connect() 会重新进这个房间
    setStatus('closed', '与联机服务器断开连接');
  }

  /** 同一身份在另一个标签页连上了这个房间：安静地退出房间，不重连 */
  function onReplaced(): void {
    const wasInRoom = room !== null;
    intent = null;
    room = null;
    players = [];
    lastStart = null;
    if (wasInRoom) guard('onRoom', () => handlers.onRoom(null, []));
    setStatus('open', '已连接');
    pushNotice('error', '这个房间已经在另一个页面打开');
  }

  function handle(text: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    if (!isRecord(msg) || typeof msg.t !== 'string') return;
    switch (msg.t) {
      case 'welcome':
        if (typeof msg.id === 'string' && msg.id) {
          selfId = msg.id;
          emit();
        }
        break;
      case 'room': {
        if (!intent) return;
        if (!isRoomInfo(msg.room)) {
          room = null;
          players = [];
          lastStart = null;
          guard('onRoom', () => handlers.onRoom(null, []));
          emit();
          return;
        }
        room = toRoomInfo(msg.room);
        players = Array.isArray(msg.players) ? msg.players.filter(isRoomPlayer) : [];
        joinedSocket = socket;
        retries = 0;
        // 重连成功：状态从「正在重连」回到「已连接」
        if (status === 'connecting') setStatus('open', '已连接');
        guard('onRoom', () => handlers.onRoom(room, players));
        emit();
        break;
      }
      case 'start': {
        if (!intent || !isNetStart(msg)) return;
        const same = lastStart !== null && lastStart.roomId === msg.roomId && lastStart.startAt === msg.startAt;
        lastStart = {
          roomId: msg.roomId,
          trackId: msg.trackId,
          mode: msg.mode,
          laps: msg.laps,
          seed: msg.seed,
          fillAI: msg.fillAI,
          startAt: msg.startAt,
          elapsed: msg.elapsed,
          players: msg.players,
        };
        // 断线重连后服务器会把本局的开赛信息再发一遍：同一局只通知一次
        if (!same) guard('onStart', () => handlers.onStart(lastStart!));
        emit();
        break;
      }
      case 'p': {
        const pose = unpackPose(msg.d);
        if (pose && typeof msg.id === 'string') guard('onPose', () => handlers.onPose(msg.id as string, pose));
        break;
      }
      case 'e': {
        if (typeof msg.id !== 'string' || !isNetEvent(msg.e)) return;
        const ev = msg.e;
        if (ev.type === 'chat') {
          chat.push({ seq: ++seq, id: msg.id, name: players.find((p) => p.id === msg.id)?.name ?? '车手', text: ev.text });
          if (chat.length > 40) chat.shift();
          emit();
        }
        guard('onEvent', () => handlers.onEvent(msg.id as string, ev));
        break;
      }
      case 'pong':
        if (typeof msg.c === 'number' && typeof msg.now === 'number') {
          clock.add(msg.c, nowMs(), msg.now);
          rtt = Math.round(wsClock.add(msg.c, nowMs(), msg.now));
        }
        break;
      case 'error':
        onServerError(typeof msg.code === 'string' ? msg.code : '', typeof msg.msg === 'string' ? msg.msg : '操作失败');
        break;
      default:
        break;
    }
  }

  function onServerError(code: string, text: string): void {
    const joining = intent !== null && joinedSocket !== socket;
    if (joining && intent) {
      // 断线重连时房间还在 / 自己建的房间没了：换一种方式进去
      if (code === 'ROOM_EXISTS' && intent.create) {
        send({ t: 'join', roomId: intent.id });
        return;
      }
      if (code === 'NO_ROOM' && intent.create) {
        send({ t: 'create', ...intent.create });
        return;
      }
      // 真的进不去：回到房间列表
      intent = null;
      closeSocket();
      if (room) {
        room = null;
        players = [];
        lastStart = null;
        guard('onRoom', () => handlers.onRoom(null, []));
      }
    }
    pushNotice('error', text);
  }

  // ---- 对外方法

  function connect(): Promise<void> {
    if (disposed || status === 'open' || status === 'connecting') return Promise.resolve();
    if (typeof WebSocket === 'undefined') {
      setStatus('closed', '浏览器不支持 WebSocket');
      return Promise.resolve();
    }
    retries = 0;
    setStatus('connecting', '正在连接服务器');
    return (async () => {
      try {
        await syncClock(3);
        if (disposed) return;
        healthFailures = 0;
        setStatus('open', '已连接');
        startHealthLoop();
        if (intent) openRoomSocket();
      } catch (e) {
        if (!disposed) setStatus('closed', describeError(e));
      }
    })();
  }

  /** 想进房间：服务可用就直接连，否则先探一次服务器 */
  function ensureConnected(): void {
    if (status === 'open' || status === 'connecting') openRoomSocket();
    else void connect();
  }

  function listRooms(): void {
    if (disposed) return;
    void (async () => {
      try {
        const res = await fetch(`${ep.http}/rooms`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        // 被限流（刷得太勤）：保留上一次的列表
        if (res.status !== 429) {
          if (!res.ok) throw new Error(String(res.status));
          const body: unknown = await res.json();
          rooms = Array.isArray(body) ? body.filter(isRoomInfo).map(toRoomInfo) : [];
        }
      } catch {
        rooms = [];
      }
      if (disposed) return;
      roomsSeq++;
      guard('onRooms', () => handlers.onRooms(rooms));
      emit();
    })();
  }

  function leaveRoom(): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = 0;
    const wasInRoom = room !== null;
    intent = null;
    room = null;
    players = [];
    lastStart = null;
    closeSocket();
    if (wasInRoom) guard('onRoom', () => handlers.onRoom(null, []));
    emit();
  }

  function createRoom(opts: { name: string; trackId: string; mode: 'speed' | 'item'; laps: number }): void {
    if (disposed) return;
    leaveRoom();
    const name = trimTo(opts.name, LIMITS.roomName) || `${profile.name}的房间`;
    intent = {
      id: newRoomId(),
      create: { name, trackId: trimTo(opts.trackId, LIMITS.trackId), mode: 'speed', laps: clampInt(opts.laps, 1, LIMITS.laps) },
    };
    ensureConnected();
  }

  function joinRoom(roomId: string): void {
    if (disposed) return;
    if (!ROOM_ID_RE.test(roomId)) {
      pushNotice('error', '房间号无效');
      return;
    }
    leaveRoom();
    intent = { id: roomId, create: null };
    ensureConnected();
  }

  function setProfile(p: { name: string; carId: string; paint: string }): void {
    profile = {
      name: trimTo(p.name, LIMITS.nick) || '车手',
      carId: trimTo(p.carId, LIMITS.carId),
      paint: trimTo(p.paint, LIMITS.paint),
    };
    send({ t: 'profile', ...profile });
  }

  function setReady(ready: boolean): void {
    send({ t: 'ready', ready });
  }

  function startRace(fillAI: number): void {
    send({ t: 'start', fillAI: clampInt(fillAI, 0, LIMITS.maxPlayers) });
  }

  function flushPose(): void {
    poseTimer = 0;
    lastPoseAt = nowMs();
    const d = pendingPose;
    pendingPose = null;
    if (d) send({ t: 'p', d });
  }

  /** 调用方按 20 Hz 调；这里限频，间隔不够时留到间隔到了再发最新的一帧 */
  function sendPose(pose: NetPose): void {
    if (disposed || !intent) return;
    const d = packPose(pose);
    if (!d) return;
    pendingPose = d;
    const elapsed = nowMs() - lastPoseAt;
    if (elapsed >= POSE_MIN_INTERVAL_MS) {
      flushPose();
    } else if (!poseTimer) {
      poseTimer = setTimeout(flushPose, POSE_MIN_INTERVAL_MS - elapsed);
    }
  }

  function sendEvent(ev: NetEvent): void {
    if (disposed || !intent) return;
    const e = cleanEvent(ev);
    if (!e) return;
    const now = nowMs();
    eventTokens = Math.min(EVENT_BURST, eventTokens + ((now - eventStamp) / 1000) * EVENT_REFILL_PER_S);
    eventStamp = now;
    if (eventTokens < 1) return;
    eventTokens -= 1;
    send({ t: 'e', e });
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (healthTimer) clearInterval(healthTimer);
    if (poseTimer) clearTimeout(poseTimer);
    retryTimer = healthTimer = poseTimer = 0;
    intent = null;
    closeSocket();
    document.removeEventListener('visibilitychange', onVisibility);
    status = 'closed';
    detail = '已关闭';
    listeners.clear();
    sessions.delete(client);
  }

  /** 标签页切回前台：马上发一次心跳，别等定时器 */
  function onVisibility(): void {
    if (document.visibilityState !== 'visible' || !socket) return;
    lastRecvAt = nowMs();
    send({ t: 'ping', c: nowMs() });
  }
  document.addEventListener('visibilitychange', onVisibility);

  const client: NetSession = {
    get status() {
      return status;
    },
    get selfId() {
      return selfId;
    },
    get room() {
      return room;
    },
    get players() {
      return players;
    },
    get lastStart() {
      return lastStart;
    },
    get rtt() {
      return rtt;
    },
    connect,
    listRooms,
    createRoom,
    joinRoom,
    leaveRoom,
    setProfile,
    setReady,
    startRace,
    sendPose,
    sendEvent,
    dispose,
    serverNow: serverNowMs,
    subscribe(listener) {
      listeners.add(listener);
      guard('subscribe', () => listener(snapshot()));
      return () => listeners.delete(listener);
    },
  };
  sessions.set(client, client);
  return client;
}
