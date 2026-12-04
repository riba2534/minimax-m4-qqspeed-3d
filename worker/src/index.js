/**
 * QQ飞车 3D 联机房间服务器（Cloudflare Worker + Durable Object）。
 *
 * 结构：
 *   Worker        只做路由、Origin 检查和每 IP 限流：/health、/rooms、/ws
 *   LobbyDO       单例，SQLite 里存房间号；列房间时逐个向房间要最新状态
 *   RoomDO        一个实例 = 一个房间。WebSocket 用休眠 API（acceptWebSocket），
 *                 内存状态丢了就从存储和连接附件里重建
 *
 * 报文是 JSON 文本帧，格式见 src/net/protocol.ts（客户端）里的同名常量。
 * 客户端连 `/ws?room=<房间号>&cid=<本标签页的随机密钥>`，连上之后发 create / join 报文。
 */

const PROTOCOL_VERSION = 1;
const MAX_PLAYERS = 6;
const MAX_ROOMS = 60;
const MAX_IDLE = 6;
const MAX_FRAME_BYTES = 1024;
const ROOM_ID_RE = /^[a-z0-9]{4,24}$/;
const CID_RE = /^[0-9a-f]{32}$/;
const TRACK_IDS = new Set(['sakura-avenue', 'seaside-hairpin', 'neon-city', 'frostfire-canyon']);
const ITEM_IDS = new Set(['missile', 'shield', 'oil', 'lightning', 'magnet', 'fog']);
const EVENT_TYPES = new Set(['boost', 'itemPickup', 'itemUse', 'itemHit', 'shieldBlock', 'finish', 'chat']);
const CONTROL_TYPES = new Set(['create', 'join', 'leave', 'profile', 'ready', 'start']);

/** 开赛提前量：留出加载赛道和倒计时的时间，所有客户端在 startAt 同时出发 */
const START_LEAD_MS = 5000;
/** 一局比赛最长多久后强制结束（有人挂机不报完赛时兜底） */
const RACE_TIMEOUT_MS = 15 * 60 * 1000;
/** 玩家断线后保留身份的时间：这段时间内回来还是原来那个人（房主也还是房主） */
const OFFLINE_GRACE_MS = 30 * 1000;
/** 连上多久还没加入就关掉 */
const JOIN_TIMEOUT_MS = 10 * 1000;
/** 房间目录的列表缓存多久 */
const LIST_CACHE_MS = 1500;

// 限流：每条连接一个令牌桶。位姿 20 Hz + 事件 + 心跳都算在总桶里。
const BUCKET_CAPACITY = 40;
const BUCKET_REFILL = 30; // 每秒
const MAX_VIOLATIONS = 10;
/** 控制报文（建房 / 加入 / 离开 / 改资料 / 准备 / 开赛）单独一个小桶 */
const CONTROL_CAPACITY = 6;
const CONTROL_REFILL = 2; // 每秒
const CHAT_CAPACITY = 3;
const CHAT_REFILL = 1; // 每秒

// 位姿 17 个字段各自的范围：[x, y, z, h, va, sp, dr, dd, nt, bs, st, sh, fog, s, d, lap, fin]
const POSE_MIN = [-20000, -200, -20000, -10, -10, 0, -10, -10, -10, -10, -10, -10, -10, 0, -40, -1, -10];
const POSE_MAX = [20000, 3000, 20000, 10, 10, 150, 10, 10, 10, 10, 10, 10, 10, 19999.99, 40, 9, 10];
const POSE_LAP = 15;

/** 允许跨域访问的来源：正式站、Pages 预览地址、本机开发 */
const ALLOWED_ORIGINS = [
  /^https:\/\/minimaxm4-qqspeed\.riba2534\.cn$/,
  /^https:\/\/([a-z0-9-]+\.)*minimaxm4-qqspeed\.pages\.dev$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];

function originAllowed(origin) {
  return ALLOWED_ORIGINS.some((re) => re.test(origin.toLowerCase()));
}

/** CORS 只回显白名单里的 Origin；请求不带 Origin（Node 脚本、curl）时不需要这个头 */
function corsHeaders(origin) {
  const headers = { Vary: 'Origin' };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(body, status = 200, origin = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
  });
}

/** 去掉控制字符、压缩空白、按字符数截断 */
function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

function intIn(v, lo, hi, fallback) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : fallback;
}

function newId(len = 10) {
  return crypto.randomUUID().replace(/-/g, '').slice(0, len);
}

/**
 * 公开玩家 id：cid 的 SHA-256 前 16 位十六进制。cid 本身不广播，
 * 别人拿到公开 id 也推不出 cid。没有 cid 或格式不对时退回随机 id。
 */
async function publicId(cid) {
  if (typeof cid !== 'string' || !CID_RE.test(cid)) return newId();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(cid));
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function newSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
}

/** 位姿夹到合理范围。夹不出来（不是有限数、长度不对）返回 null，整包丢掉 */
function clampPose(d) {
  if (!Array.isArray(d) || d.length !== POSE_MIN.length) return null;
  const out = new Array(POSE_MIN.length);
  for (let i = 0; i < out.length; i++) {
    const v = d[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    out[i] = i === POSE_LAP ? Math.round(v) : v;
    if (out[i] < POSE_MIN[i]) out[i] = POSE_MIN[i];
    else if (out[i] > POSE_MAX[i]) out[i] = POSE_MAX[i];
  }
  return out;
}

// ------------------------------------------------------------------ 每 IP 限流

/** 每 IP 的令牌桶。只在单个隔离实例内有效，够挡住无脑刷请求 */
class Buckets {
  constructor(limit) {
    this.limit = limit;
    this.map = new Map();
  }

  take(key, now, capacity, refill) {
    let b = this.map.get(key);
    if (!b) {
      if (this.map.size >= this.limit) this.evict();
      b = { tokens: capacity, ts: now };
      this.map.set(key, b);
    }
    b.tokens = Math.min(capacity, b.tokens + ((now - b.ts) / 1000) * refill);
    b.ts = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** 满了就删掉最早建立的一批（Map 按插入顺序），不整体清空 */
  evict() {
    let n = Math.ceil(this.limit / 5);
    for (const key of this.map.keys()) {
      this.map.delete(key);
      if (--n <= 0) break;
    }
  }
}

const ipBuckets = new Buckets(5000);

// ------------------------------------------------------------------ Worker

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = origin !== null && originAllowed(origin);
    const echo = allowed ? origin : null;

    if (request.method === 'OPTIONS') {
      if (!allowed) return json({ error: 'forbidden' }, 403);
      return new Response(null, {
        status: 204,
        headers: { ...corsHeaders(origin), 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' },
      });
    }

    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const now = Date.now();

    if (url.pathname === '/health') {
      if (!ipBuckets.take(`h:${ip}`, now, 20, 2)) return json({ error: 'too many requests' }, 429, echo);
      return json({ ok: true, now, v: PROTOCOL_VERSION }, 200, echo);
    }

    if (url.pathname === '/rooms') {
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405, echo);
      // 同一个 IP 下开好几个标签页一起刷列表（每个标签页最多每 2 秒一次）不该被限流
      if (!ipBuckets.take(`r:${ip}`, now, 10, 3)) return json({ error: 'too many requests' }, 429, echo);
      const res = await env.LOBBY.get(env.LOBBY.idFromName('lobby')).fetch('https://lobby/rooms');
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(echo) },
      });
    }

    if (url.pathname === '/ws') {
      // 别的网站不能借访客的浏览器连上来
      if (origin !== null && !allowed) return json({ error: 'forbidden' }, 403);
      if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
        return json({ error: '需要 WebSocket 升级' }, 426);
      }
      const roomId = url.searchParams.get('room') ?? '';
      if (!ROOM_ID_RE.test(roomId)) return json({ error: '房间号不合法' }, 400);
      if (!ipBuckets.take(`w:${ip}`, now, 40, 4)) return json({ error: '连接太频繁' }, 429);
      return env.ROOMS.get(env.ROOMS.idFromName(roomId)).fetch(request);
    }

    if (url.pathname === '/') return new Response('qqspeed-3d 联机服务器运行中');
    return json({ error: 'not found' }, 404, echo);
  },
};

// ------------------------------------------------------------------ LobbyDO

/**
 * 房间目录。只存房间号和房名（SQLite），房间的真实状态在各自的 RoomDO 里：
 * 有人来列房间时逐个问一遍，房间已经不存在就删掉。这样列表永远是新的，
 * 目录自己休眠 / 被回收也不用担心和房间失联。
 */
export class LobbyDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL)');
    /** @type {{ at: number, rooms: object[] } | null} */
    this.cache = null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/register') return this.register(request);
    if (request.method === 'POST' && url.pathname === '/deregister') return this.deregister(request);
    if (url.pathname === '/rooms') return Response.json(await this.list());
    return new Response('not found', { status: 404 });
  }

  count() {
    return this.ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM rooms').toArray()[0].n;
  }

  /** 登记新房间。目录满了（已有 MAX_ROOMS 个）就拒绝，不淘汰任何房间 */
  async register(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response('bad json', { status: 400 });
    }
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!ROOM_ID_RE.test(id)) return new Response('bad id', { status: 400 });
    const name = cleanText(body?.name, 24) || '未命名房间';
    const sql = this.ctx.storage.sql;
    if (sql.exec('SELECT 1 FROM rooms WHERE id = ?', id).toArray().length === 0 && this.count() >= MAX_ROOMS) {
      // 可能是目录里攒了已经不存在的房间：先清一遍再数
      await this.prune();
      if (this.count() >= MAX_ROOMS) return new Response('full', { status: 409 });
    }
    sql.exec('INSERT OR REPLACE INTO rooms (id, name, created) VALUES (?, ?, ?)', id, name, Date.now());
    this.cache = null;
    return new Response('ok');
  }

  async deregister(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response('bad json', { status: 400 });
    }
    if (typeof body?.id === 'string') this.ctx.storage.sql.exec('DELETE FROM rooms WHERE id = ?', body.id);
    this.cache = null;
    return new Response('ok');
  }

  /** 房间列表。列表要向每个房间发一次请求，所以结果在内存里缓存一小会儿 */
  async list() {
    if (this.cache && Date.now() - this.cache.at < LIST_CACHE_MS) return this.cache.rooms;
    const rooms = await this.prune();
    this.cache = { at: Date.now(), rooms };
    return rooms;
  }

  /** 向每个房间要最新状态，顺手删掉已经不存在的；返回还活着的房间 */
  async prune() {
    this.cache = null;
    const sql = this.ctx.storage.sql;
    const rows = sql.exec('SELECT id FROM rooms ORDER BY created DESC LIMIT ?', MAX_ROOMS).toArray();
    const results = await Promise.all(
      rows.map(async (row) => {
        try {
          const res = await this.env.ROOMS.get(this.env.ROOMS.idFromName(row.id)).fetch(
            `https://room/info?room=${row.id}`,
            { signal: AbortSignal.timeout(3000) },
          );
          // 404 = 房间已经没了，删掉；其它失败（超时等）留着行，这次先不列
          if (res.status === 404) return null;
          if (!res.ok) return undefined;
          return await res.json();
        } catch {
          return undefined;
        }
      }),
    );
    const rooms = [];
    results.forEach((room, i) => {
      if (room === null) sql.exec('DELETE FROM rooms WHERE id = ?', rows[i].id);
      else if (room) rooms.push(room);
    });
    // 人多的排前面，其次是新的
    rooms.sort((a, b) => b.players - a.players || b.created - a.created);
    return rooms;
  }
}

// ------------------------------------------------------------------ RoomDO

/**
 * 房间记录（存在 DO 存储里）。
 * @typedef {{
 *   id: string, name: string, hostId: string, trackId: string, mode: 'speed', laps: number,
 *   phase: 'lobby' | 'racing', max: number, seq: number, createdAt: number,
 *   race: null | {
 *     seed: number, fillAI: number, startAt: number, hostId: string,
 *     roster: string[], players: { id: string, name: string, carId: string, paint: string }[], finished: string[]
 *   },
 *   offline: { [id: string]: { until: number, seq: number, ready: boolean } }
 * }} RoomRecord
 *
 * 连接附件（serializeAttachment）：
 *   { id, roomId, name, carId, paint, ready, joined, replaced, closed, seq, connectedAt }
 *   replaced：同一身份的新连接已经接管；closed：服务端已经把它关掉
 */

export class RoomDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    /** @type {RoomRecord | null} */
    this.room = null;
    this.roomId = '';
    this.loaded = false;
    this.loading = null;
    this.limiters = new WeakMap();
    /** 服务端主动关掉的连接：它们的关闭握手由运行时收尾，不用再补一次 close */
    this.closing = new WeakSet();
  }

  // ---- 状态重建与存取

  /** 休眠后内存会清空：房间记录从存储读，玩家从连接附件读 */
  load() {
    if (this.loaded) return Promise.resolve();
    if (!this.loading) {
      this.loading = (async () => {
        const stored = await this.ctx.storage.get('room');
        this.room = stored ?? null;
        this.loaded = true;
        this.loading = null;
        // 有房间记录却没有连接：所有连接都断了，清理掉
        if (this.room && this.members().length === 0) await this.destroy();
      })();
    }
    return this.loading;
  }

  save() {
    return this.ctx.storage.put('room', this.room);
  }

  /** 房间里的玩家连接，按加入顺序 */
  members() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment();
      if (p && p.joined && !p.replaced) out.push({ ws, p });
    }
    return out.sort((a, b) => a.p.seq - b.p.seq);
  }

  roomInfo() {
    const r = this.room;
    return {
      id: r.id,
      name: r.name,
      hostId: r.hostId,
      trackId: r.trackId,
      mode: r.mode,
      laps: r.laps,
      phase: r.phase,
      players: this.members().length,
      max: r.max,
      created: r.createdAt,
    };
  }

  roster() {
    const hostId = this.room.hostId;
    return this.members().map(({ p }) => ({
      id: p.id,
      name: p.name,
      carId: p.carId,
      paint: p.paint,
      ready: p.id === hostId || !!p.ready,
      isHost: p.id === hostId,
    }));
  }

  /** 本局比赛的开赛报文（NetStart）。名单用开赛时的快照，中途改昵称不影响它 */
  startInfo(elapsed = 0) {
    const r = this.room;
    const race = r.race;
    return {
      roomId: r.id,
      trackId: r.trackId,
      mode: r.mode,
      laps: r.laps,
      seed: race.seed,
      fillAI: race.fillAI,
      startAt: race.startAt,
      // 本局已经进行了多久（毫秒，服务器算的）。开赛广播是 0；中途加入、重连补发时带着已进行的时间，
      // 客户端不用靠自己对时来判断「来晚了多久」
      elapsed,
      players: race.players.map((p) => ({ ...p, ready: true, isHost: p.id === race.hostId })),
    };
  }

  send(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {
      // 连接已经断了，webSocketClose 会来收尾
    }
  }

  broadcast(obj, except) {
    const text = JSON.stringify(obj);
    for (const { ws } of this.members()) {
      if (ws === except) continue;
      try {
        ws.send(text);
      } catch {
        // 同上
      }
    }
  }

  broadcastRoom() {
    this.broadcast({ t: 'room', room: this.roomInfo(), players: this.roster() });
  }

  fail(ws, code, msg) {
    this.send(ws, { t: 'error', code, msg });
  }

  lobbyCall(path, body) {
    return this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby')).fetch(`https://lobby${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
  }

  /** 房间没人了：删记录、退目录 */
  async destroy() {
    const id = this.room?.id ?? this.roomId;
    this.room = null;
    await this.ctx.storage.deleteAll();
    if (id) {
      try {
        await this.lobbyCall('/deregister', { id });
      } catch (e) {
        console.error('退房间目录失败', e);
      }
    }
  }

  /**
   * 服务端主动关一条连接。关之前在附件里记一笔：连接从 getWebSockets() 里移除有延迟，
   * 记了之后就不会把它再当成未加入的连接或再关一次。
   */
  close(ws, code, reason) {
    this.closing.add(ws);
    const p = ws.deserializeAttachment();
    if (p && !p.closed) {
      p.closed = true;
      ws.serializeAttachment(p);
    }
    try {
      ws.close(code, reason);
    } catch {
      // 已经关了
    }
  }

  /** 房间里重名（忽略大小写）时自动加「 (2)」「 (3)」 */
  uniqueName(raw, selfId) {
    const base = cleanText(raw, 16) || '车手';
    const taken = new Set();
    for (const { p } of this.members()) if (p.id !== selfId) taken.add(p.name.toLowerCase());
    if (!taken.has(base.toLowerCase())) return base;
    const chars = [...base];
    for (let n = 2; n <= 99; n++) {
      const suffix = ` (${n})`;
      const candidate = chars.slice(0, Math.max(1, 16 - [...suffix].length)).join('') + suffix;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return base;
  }

  // ---- 闹钟：离线保留、未加入超时、比赛超时共用一个，取最近的时间点

  async scheduleAlarm() {
    let next = null;
    const consider = (t) => {
      if (t !== null && (next === null || t < next)) next = t;
    };
    const r = this.room;
    if (r) {
      for (const id in r.offline) consider(r.offline[id].until);
      if (r.phase === 'racing' && r.race) consider(r.race.startAt + RACE_TIMEOUT_MS);
    }
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment();
      if (p && !p.joined && !p.replaced && !p.closed) consider(p.connectedAt + JOIN_TIMEOUT_MS);
    }
    const current = await this.ctx.storage.getAlarm();
    if (next === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
    } else if (current === null || next < current) {
      await this.ctx.storage.setAlarm(next);
    }
  }

  async alarm() {
    try {
      await this.load();
      const now = Date.now();
      const r = this.room;
      if (r) {
        if (r.phase === 'racing' && r.race && now >= r.race.startAt + RACE_TIMEOUT_MS) await this.endRace();
        await this.expireOffline(now);
      }
      for (const ws of this.ctx.getWebSockets()) {
        const p = ws.deserializeAttachment();
        if (p && !p.joined && !p.replaced && !p.closed && now >= p.connectedAt + JOIN_TIMEOUT_MS) {
          this.close(ws, 1000, 'join timeout');
        }
      }
      await this.scheduleAlarm();
    } catch (e) {
      console.error('闹钟处理出错', e);
    }
  }

  /** 断线后一直没收回来的人：正式移出本局名单；房主这时才移交 */
  async expireOffline(now) {
    const r = this.room;
    if (!r) return;
    const expired = Object.keys(r.offline).filter((id) => r.offline[id].until <= now);
    if (expired.length === 0) return;
    const rest = this.members();
    for (const id of expired) {
      this.forget(id);
      if (r.hostId === id && rest.length > 0) r.hostId = rest[0].p.id;
    }
    await this.save();
    this.broadcastRoom();
    await this.checkRaceEnd();
  }

  /** 彻底忘掉一个玩家：离线记录、本局名单、完赛登记 */
  forget(id) {
    const r = this.room;
    delete r.offline[id];
    if (r.race) {
      r.race.roster = r.race.roster.filter((x) => x !== id);
      r.race.finished = r.race.finished.filter((x) => x !== id);
    }
  }

  async checkRaceEnd() {
    const r = this.room;
    if (r && r.phase === 'racing' && r.race.roster.every((id) => r.race.finished.includes(id))) await this.endRace();
  }

  // ---- HTTP 入口

  async fetch(request) {
    const url = new URL(request.url);
    this.roomId = url.searchParams.get('room') ?? this.roomId;
    await this.load();

    if (url.pathname === '/info') {
      if (!this.room || this.members().length === 0) {
        await this.destroy();
        return new Response('no room', { status: 404 });
      }
      return Response.json(this.roomInfo());
    }

    if (url.pathname === '/ws') {
      const id = await publicId(url.searchParams.get('cid'));
      const now = Date.now();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      // 同一个身份已有连接（多半是网络抖动后的重连）：旧连接作废，身份由新连接接管
      let prev = null;
      for (const ws of this.ctx.getWebSockets()) {
        const p = ws.deserializeAttachment();
        if (!p || p.id !== id || p.replaced) continue;
        prev ??= p;
        p.replaced = true;
        ws.serializeAttachment(p);
        this.close(ws, 1000, 'replaced');
      }
      // 新连接沿用旧连接的资料和位置；joined 仍为 false，要等它发 join / create
      server.serializeAttachment({
        id,
        roomId: this.roomId,
        name: prev?.name ?? '车手',
        carId: prev?.carId ?? '',
        paint: prev?.paint ?? '',
        ready: prev?.ready ?? false,
        joined: false,
        replaced: false,
        closed: false,
        seq: prev?.seq ?? 0,
        connectedAt: now,
      });
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'welcome', id, now, v: PROTOCOL_VERSION }));
      this.evictIdle();
      await this.scheduleAlarm();
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  /** 未加入的连接最多 MAX_IDLE 条，超出时关掉最老的那条 */
  evictIdle() {
    const idle = [];
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment();
      if (p && !p.joined && !p.replaced && !p.closed) idle.push({ ws, at: p.connectedAt });
    }
    idle.sort((a, b) => a.at - b.at);
    while (idle.length > MAX_IDLE) {
      const oldest = idle.shift();
      this.close(oldest.ws, 1013, 'too many idle connections');
    }
  }

  // ---- WebSocket 事件

  async webSocketMessage(ws, message) {
    try {
      await this.onMessage(ws, message);
    } catch (e) {
      console.error('处理消息出错', e);
    }
  }

  async webSocketClose(ws, code, reason, wasClean) {
    try {
      await this.load();
      await this.remove(ws, false);
    } catch (e) {
      console.error('处理断开出错', e);
    }
    if (this.closing.has(ws)) return;
    try {
      ws.close(1000, 'bye');
    } catch {
      // 已经关了
    }
  }

  async webSocketError(ws, error) {
    try {
      await this.load();
      await this.remove(ws, false);
    } catch {
      // 出错的连接已经不可用
    }
  }

  // ---- 消息处理

  async onMessage(ws, message) {
    // 二进制帧和超长帧直接断开：正常客户端只发很短的 JSON
    if (typeof message !== 'string' || message.length > MAX_FRAME_BYTES) {
      this.close(ws, 1009, 'message too large');
      return;
    }
    await this.load();
    const me = ws.deserializeAttachment();
    if (!me) {
      ws.close(1011, 'no session');
      return;
    }
    if (me.replaced) return;

    const now = Date.now();
    const verdict = this.allow(ws, now);
    if (verdict !== 'ok') {
      // 超速的报文直接丢掉；累计违规太多就断开
      if (verdict === 'kick') this.close(ws, 1008, 'rate limit');
      return;
    }

    let msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return; // 不是 JSON：丢掉
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (CONTROL_TYPES.has(msg.t) && !this.allowControl(ws, now)) return;

    switch (msg.t) {
      case 'ping':
        this.send(ws, { t: 'pong', c: msg.c, now });
        break;
      case 'create':
        await this.onCreate(ws, me, msg);
        break;
      case 'join':
        await this.onJoin(ws, me, msg);
        break;
      case 'leave':
        await this.remove(ws, true);
        this.send(ws, { t: 'room', room: null, players: [] });
        break;
      case 'profile':
        this.onProfile(ws, me, msg);
        if (me.joined) this.broadcastRoom();
        break;
      case 'ready':
        this.onReady(ws, me, msg);
        break;
      case 'start':
        await this.onStart(ws, me, msg);
        break;
      case 'p':
        this.onPose(ws, me, msg);
        break;
      case 'e':
        await this.onEvent(ws, me, msg, now);
        break;
      default:
        break; // 不认识的类型：丢掉
    }
  }

  limiter(ws, now) {
    let st = this.limiters.get(ws);
    if (!st) {
      st = {
        tokens: BUCKET_CAPACITY,
        ts: now,
        bad: 0,
        control: CONTROL_CAPACITY,
        ctlTs: now,
        chat: CHAT_CAPACITY,
        chatTs: now,
      };
      this.limiters.set(ws, st);
    }
    return st;
  }

  /** 总桶。返回 'ok' | 'drop'（丢掉这条）| 'kick'（丢掉并断开） */
  allow(ws, now) {
    const st = this.limiter(ws, now);
    st.tokens = Math.min(BUCKET_CAPACITY, st.tokens + ((now - st.ts) / 1000) * BUCKET_REFILL);
    st.ts = now;
    if (st.tokens >= 1) {
      st.tokens -= 1;
      return 'ok';
    }
    return ++st.bad >= MAX_VIOLATIONS ? 'kick' : 'drop';
  }

  /** 控制报文的小桶：超速直接丢掉 */
  allowControl(ws, now) {
    const st = this.limiter(ws, now);
    st.control = Math.min(CONTROL_CAPACITY, st.control + ((now - st.ctlTs) / 1000) * CONTROL_REFILL);
    st.ctlTs = now;
    if (st.control < 1) return false;
    st.control -= 1;
    return true;
  }

  async onCreate(ws, me, msg) {
    if (me.joined) return this.fail(ws, 'ALREADY_JOINED', '已经在房间里了');
    if (this.room) return this.fail(ws, 'ROOM_EXISTS', '房间号已被占用');
    const trackId = cleanText(msg.trackId, 32);
    if (!TRACK_IDS.has(trackId)) return this.fail(ws, 'BAD_REQUEST', '赛道无效');
    if (msg.mode !== undefined && msg.mode !== 'speed') return this.fail(ws, 'BAD_REQUEST', '联机只支持竞速模式');
    const laps = intIn(msg.laps, 1, 9, -1);
    if (laps < 0) return this.fail(ws, 'BAD_REQUEST', '圈数要在 1 到 9 之间');

    const name = cleanText(msg.name, 24) || `${me.name}的房间`;
    this.room = {
      id: me.roomId,
      name,
      hostId: me.id,
      trackId,
      mode: 'speed',
      laps,
      phase: 'lobby',
      max: MAX_PLAYERS,
      seq: 0,
      createdAt: Date.now(),
      race: null,
      offline: {},
    };
    this.join(ws, me);
    await this.save();

    let registered = true;
    try {
      const res = await this.lobbyCall('/register', { id: this.room.id, name });
      if (res.status === 409) registered = false;
    } catch (e) {
      // 目录没登记上不影响比赛：房间还在，别人可以按房间号进，下次有人列房间时也能看到
      console.error('登记房间目录失败', e);
    }
    if (!registered) {
      // 目录满了：把刚建的房间撤掉，不留一个列表里看不到的房间
      this.room = null;
      me.joined = false;
      ws.serializeAttachment(me);
      await this.ctx.storage.deleteAll();
      return this.fail(ws, 'ROOM_LIMIT', '房间数量已达上限，稍后再试');
    }
    this.broadcastRoom();
    await this.scheduleAlarm();
  }

  async onJoin(ws, me, msg) {
    if (me.joined) return this.fail(ws, 'ALREADY_JOINED', '已经在房间里了');
    if (!this.room) return this.fail(ws, 'NO_ROOM', '房间不存在或已解散');
    if (msg.roomId !== undefined && msg.roomId !== this.room.id) return this.fail(ws, 'BAD_REQUEST', '房间号不一致');
    if (this.members().length >= this.room.max) return this.fail(ws, 'ROOM_FULL', '房间已满');

    this.join(ws, me);
    await this.save();
    this.broadcastRoom();
    // 比赛中途进来的：补发本局开赛信息（startAt 已经过去），他观战到下一局
    if (this.room.phase === 'racing') this.send(ws, { t: 'start', ...this.startInfo(Math.max(0, Date.now() - this.room.race.startAt)) });
    await this.scheduleAlarm();
  }

  /** 把连接登记成房间成员。断线后 30 秒内回来的，沿用原来的位置和准备状态 */
  join(ws, me) {
    const r = this.room;
    const back = r.offline[me.id];
    me.joined = true;
    me.seq = back ? back.seq : me.seq || ++r.seq;
    me.ready = back ? back.ready : me.ready;
    if (back) delete r.offline[me.id];
    me.name = this.uniqueName(me.name, me.id);
    ws.serializeAttachment(me);
  }

  /**
   * 玩家离开。left = true 是主动离开，马上移除；
   * 否则是断开：先留着身份 30 秒（房主也先不移交），到期由闹钟处理。
   */
  async remove(ws, left) {
    const me = ws.deserializeAttachment();
    if (!this.room || !me?.joined || me.replaced) return;
    const r = this.room;
    const rest = this.members().filter((m) => m.ws !== ws);
    me.joined = false;
    ws.serializeAttachment(me);
    if (rest.length === 0) {
      await this.destroy();
      return;
    }
    if (left) {
      this.forget(me.id);
      if (r.hostId === me.id) r.hostId = rest[0].p.id;
    } else {
      r.offline[me.id] = { until: Date.now() + OFFLINE_GRACE_MS, seq: me.seq, ready: me.ready };
    }
    await this.save();
    this.broadcastRoom();
    await this.checkRaceEnd();
    await this.scheduleAlarm();
  }

  onProfile(ws, me, msg) {
    me.name = this.uniqueName(msg.name, me.id);
    me.carId = cleanText(msg.carId, 24);
    me.paint = cleanText(msg.paint, 16);
    ws.serializeAttachment(me);
  }

  onReady(ws, me, msg) {
    if (!this.room || !me.joined) return;
    if (me.id === this.room.hostId) return; // 房主不用准备
    me.ready = msg.ready === true;
    ws.serializeAttachment(me);
    this.broadcastRoom();
  }

  async onStart(ws, me, msg) {
    const r = this.room;
    if (!r || !me.joined) return;
    if (r.hostId !== me.id) return this.fail(ws, 'NOT_HOST', '只有房主可以开赛');
    if (r.phase === 'racing') return this.fail(ws, 'RACING', '比赛进行中');
    const members = this.members();
    if (members.some((m) => m.p.id !== me.id && !m.p.ready)) return this.fail(ws, 'NOT_READY', '还有车手没准备好');

    const players = this.roster();
    // 补 AI：0 到「6 人减去在场人数」之间
    const asked = Math.round(Number(msg.fillAI));
    const fillAI = Math.min(MAX_PLAYERS - players.length, Number.isFinite(asked) ? Math.max(0, asked) : 0);
    const startAt = Date.now() + START_LEAD_MS;
    r.phase = 'racing';
    r.race = {
      seed: newSeed(),
      fillAI,
      startAt,
      hostId: me.id,
      roster: players.map((p) => p.id),
      players: players.map(({ id, name, carId, paint }) => ({ id, name, carId, paint })),
      finished: [],
    };
    // 下一局要重新准备
    for (const { ws: other, p } of members) {
      if (p.id === me.id) continue;
      p.ready = false;
      other.serializeAttachment(p);
    }
    await this.save();
    this.broadcast({ t: 'start', ...this.startInfo() });
    this.broadcastRoom();
    await this.scheduleAlarm();
  }

  /** 本局结束：回到准备阶段 */
  async endRace() {
    const r = this.room;
    if (!r || r.phase !== 'racing') return;
    r.phase = 'lobby';
    r.race = null;
    for (const { ws, p } of this.members()) {
      p.ready = false;
      ws.serializeAttachment(p);
    }
    await this.save();
    this.broadcastRoom();
    await this.scheduleAlarm();
  }

  onPose(ws, me, msg) {
    if (!this.room || !me.joined) return;
    const d = clampPose(msg.d);
    if (!d) return;
    const text = `{"t":"p","id":"${me.id}","d":[${d.join(',')}]}`;
    for (const { ws: other } of this.members()) {
      if (other === ws) continue;
      try {
        other.send(text);
      } catch {
        // 同上
      }
    }
  }

  async onEvent(ws, me, msg, now) {
    if (!this.room || !me.joined) return;
    const e = msg.e;
    if (!e || typeof e !== 'object' || !EVENT_TYPES.has(e.type)) return;

    let out;
    switch (e.type) {
      case 'boost':
        out = { type: 'boost', kind: cleanText(e.kind, 16) };
        break;
      case 'itemPickup':
      case 'itemUse':
        if (!ITEM_IDS.has(e.item)) return;
        out = { type: e.type, item: e.item };
        break;
      case 'itemHit':
        if (!ITEM_IDS.has(e.item)) return;
        out = { type: 'itemHit', item: e.item, by: cleanText(e.by, 24) };
        break;
      case 'shieldBlock':
        out = { type: 'shieldBlock' };
        break;
      case 'finish': {
        // 只有本局名单里的车手、比赛进行中才能报完赛；成绩不能比比赛已进行的时间还短
        const race = this.room.race;
        if (!race || !race.roster.includes(me.id)) return;
        const time = e.time;
        if (typeof time !== 'number' || !Number.isFinite(time) || time < 5) return;
        // 客户端的对时在弱网下会差几秒，自己的计时可能比服务器快，放宽到 10 秒
        if (time > (now - race.startAt) / 1000 + 10) return;
        if (typeof e.rank !== 'number' || !Number.isFinite(e.rank)) return;
        out = { type: 'finish', time, rank: Math.min(MAX_PLAYERS, Math.max(1, Math.round(e.rank))) };
        break;
      }
      case 'chat': {
        // 聊天单独限流：3 条起步，每秒补 1 条
        const st = this.limiter(ws, now);
        st.chat = Math.min(CHAT_CAPACITY, st.chat + ((now - st.chatTs) / 1000) * CHAT_REFILL);
        st.chatTs = now;
        if (st.chat < 1) return;
        st.chat -= 1;
        const text = cleanText(e.text, 80);
        if (!text) return;
        out = { type: 'chat', text };
        break;
      }
      default:
        return;
    }

    this.broadcast({ t: 'e', id: me.id, e: out }, ws);

    // 完赛登记：还在场的本局车手都报了完赛，这一局就结束
    const race = this.room.race;
    if (out.type === 'finish' && race && !race.finished.includes(me.id)) {
      race.finished.push(me.id);
      await this.save();
      await this.checkRaceEnd();
    }
  }
}
