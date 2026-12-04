/**
 * QQ飞车 3D 联机房间服务器（Cloudflare Worker + Durable Object）。
 *
 * 结构：
 *   Worker        只做路由：/health、/rooms、/ws
 *   LobbyDO       单例，SQLite 里存房间号；列房间时逐个向房间要最新状态
 *   RoomDO        一个实例 = 一个房间。WebSocket 用休眠 API（acceptWebSocket），
 *                 内存状态丢了就从存储和连接附件里重建
 *
 * 报文是 JSON 文本帧，格式见 src/net/protocol.ts（客户端）里的同名常量。
 * 客户端连 `/ws?room=<房间号>`，连上之后发 create / join 报文。
 */

const PROTOCOL_VERSION = 1;
const MAX_PLAYERS = 6;
const MAX_ROOMS = 60;
const MAX_FRAME_BYTES = 1024;
const ROOM_ID_RE = /^[a-z0-9]{4,24}$/;
const ITEM_IDS = new Set(['missile', 'shield', 'oil', 'lightning', 'magnet', 'fog']);
const EVENT_TYPES = new Set(['boost', 'itemPickup', 'itemUse', 'itemHit', 'shieldBlock', 'finish', 'chat']);

/** 开赛提前量：留出加载赛道和倒计时的时间，所有客户端在 startAt 同时出发 */
const START_LEAD_MS = 5000;
/** 一局比赛最长多久后强制结束（有人挂机不报完赛时兜底） */
const RACE_TIMEOUT_MS = 15 * 60 * 1000;

// 限流：每条连接一个令牌桶。位姿 20 Hz + 事件 + 心跳都算在内。
const BUCKET_CAPACITY = 40;
const BUCKET_REFILL = 30; // 每秒
const MAX_VIOLATIONS = 20;
const CHAT_CAPACITY = 3;
const CHAT_REFILL = 1; // 每秒

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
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

function newSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
}

// ------------------------------------------------------------------ Worker

/** 每个 IP 的连接令牌桶（只在单个隔离实例内有效，够挡住无脑刷连接） */
const ipBuckets = new Map();

function allowConnect(ip, now) {
  let b = ipBuckets.get(ip);
  if (!b) {
    if (ipBuckets.size > 5000) ipBuckets.clear();
    b = { tokens: 40, ts: now };
    ipBuckets.set(ip, b);
  }
  b.tokens = Math.min(40, b.tokens + ((now - b.ts) / 1000) * 4);
  b.ts = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/health') {
      return json({ ok: true, now: Date.now(), v: PROTOCOL_VERSION });
    }

    if (url.pathname === '/rooms') {
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
      const res = await env.LOBBY.get(env.LOBBY.idFromName('lobby')).fetch('https://lobby/rooms');
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
      });
    }

    if (url.pathname === '/ws') {
      if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
        return json({ error: '需要 WebSocket 升级' }, 426);
      }
      const roomId = url.searchParams.get('room') ?? '';
      if (!ROOM_ID_RE.test(roomId)) return json({ error: '房间号不合法' }, 400);
      const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      if (!allowConnect(ip, Date.now())) return json({ error: '连接太频繁' }, 429);
      return env.ROOMS.get(env.ROOMS.idFromName(roomId)).fetch(request);
    }

    if (url.pathname === '/') return new Response('qqspeed-3d 联机服务器运行中');
    return json({ error: 'not found' }, 404);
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
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/register') return this.register(request);
    if (request.method === 'POST' && url.pathname === '/deregister') return this.deregister(request);
    if (url.pathname === '/rooms') return Response.json(await this.list());
    return new Response('not found', { status: 404 });
  }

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
    sql.exec('INSERT OR REPLACE INTO rooms (id, name, created) VALUES (?, ?, ?)', id, name, Date.now());
    // 超过上限就丢掉最老的（它们还能按房间号进，只是列表里看不到）
    sql.exec('DELETE FROM rooms WHERE id NOT IN (SELECT id FROM rooms ORDER BY created DESC LIMIT ?)', MAX_ROOMS);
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
    return new Response('ok');
  }

  async list() {
    const rows = this.ctx.storage.sql.exec('SELECT id FROM rooms ORDER BY created DESC LIMIT ?', MAX_ROOMS).toArray();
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
      if (room === null) this.ctx.storage.sql.exec('DELETE FROM rooms WHERE id = ?', rows[i].id);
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
 *   race: null | { seed: number, fillAI: number, startAt: number, roster: string[], finished: string[] }
 * }} RoomRecord
 *
 * 连接附件（serializeAttachment）：{ id, roomId, name, carId, paint, ready, joined, seq }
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
      if (p && p.joined) out.push({ ws, p });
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

  /** 本局比赛的开赛报文（NetStart） */
  startInfo() {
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
      players: race.roster.map((id) => {
        const found = this.members().find((m) => m.p.id === id);
        return {
          id,
          name: found?.p.name ?? '车手',
          carId: found?.p.carId ?? '',
          paint: found?.p.paint ?? '#ffffff',
          ready: true,
          isHost: id === r.hostId,
        };
      }),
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

  // ---- HTTP 入口

  async fetch(request) {
    const url = new URL(request.url);
    this.roomId = url.searchParams.get('room') ?? this.roomId;

    if (url.pathname === '/info') {
      await this.load();
      if (!this.room || this.members().length === 0) {
        await this.destroy();
        return new Response('no room', { status: 404 });
      }
      return Response.json(this.roomInfo());
    }

    if (url.pathname === '/ws') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const id = newId();
      server.serializeAttachment({
        id,
        roomId: this.roomId,
        name: '车手',
        carId: '',
        paint: '',
        ready: false,
        joined: false,
        seq: 0,
      });
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'welcome', id, now: Date.now(), v: PROTOCOL_VERSION }));
      // 硬上限：连着不加入的连接也占资源，超过就不让连了
      if (this.ctx.getWebSockets().length > MAX_PLAYERS * 2) server.close(1013, 'too many connections');
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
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
      await this.remove(ws);
    } catch (e) {
      console.error('处理断开出错', e);
    }
    try {
      ws.close(1000, 'bye');
    } catch {
      // 已经关了
    }
  }

  async webSocketError(ws, error) {
    try {
      await this.load();
      await this.remove(ws);
    } catch {
      // 出错的连接已经不可用
    }
  }

  async alarm() {
    await this.load();
    if (this.room?.phase === 'racing') await this.endRace();
  }

  // ---- 消息处理

  async onMessage(ws, message) {
    // 二进制帧和超长帧直接断开：正常客户端只发很短的 JSON
    if (typeof message !== 'string' || message.length > MAX_FRAME_BYTES) {
      ws.close(1009, 'message too large');
      return;
    }
    await this.load();
    const me = ws.deserializeAttachment();
    if (!me) {
      ws.close(1011, 'no session');
      return;
    }

    const now = Date.now();
    if (!this.allow(ws, now)) {
      ws.close(1008, 'rate limit');
      return;
    }

    let msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return; // 不是 JSON：丢掉
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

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
        await this.remove(ws);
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

  /** 令牌桶限流。返回 false 表示这条消息要被丢掉；违规太多直接断开 */
  allow(ws, now) {
    let st = this.limiters.get(ws);
    if (!st) {
      st = { tokens: BUCKET_CAPACITY, ts: now, bad: 0 };
      this.limiters.set(ws, st);
    }
    st.tokens = Math.min(BUCKET_CAPACITY, st.tokens + ((now - st.ts) / 1000) * BUCKET_REFILL);
    st.ts = now;
    if (st.tokens >= 1) {
      st.tokens -= 1;
      st.bad = Math.max(0, st.bad - 0.05);
      return true;
    }
    return ++st.bad <= MAX_VIOLATIONS;
  }

  async onCreate(ws, me, msg) {
    if (me.joined) return this.fail(ws, 'ALREADY_JOINED', '已经在房间里了');
    if (this.room) return this.fail(ws, 'ROOM_EXISTS', '房间号已被占用');
    const trackId = cleanText(msg.trackId, 32);
    if (!trackId) return this.fail(ws, 'BAD_REQUEST', '赛道无效');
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
    };
    this.join(ws, me);
    await this.save();
    this.broadcastRoom();
    try {
      await this.lobbyCall('/register', { id: this.room.id, name });
    } catch (e) {
      // 目录没登记上不影响比赛：房间还在，别人可以按房间号进，下次有人列房间时也能看到
      console.error('登记房间目录失败', e);
    }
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
    if (this.room.phase === 'racing') this.send(ws, { t: 'start', ...this.startInfo() });
  }

  /** 把连接登记成房间成员。房主永远算准备好 */
  join(ws, me) {
    me.joined = true;
    me.seq = ++this.room.seq;
    me.ready = false;
    ws.serializeAttachment(me);
  }

  /** 玩家离开（主动离开或断开）。房主走了交给最早进来的那位 */
  async remove(ws) {
    const me = ws.deserializeAttachment();
    if (!this.room || !me?.joined) return;
    me.joined = false;
    ws.serializeAttachment(me);
    const rest = this.members().filter((m) => m.ws !== ws);
    if (rest.length === 0) {
      await this.destroy();
      return;
    }
    const r = this.room;
    if (r.hostId === me.id) r.hostId = rest[0].p.id;
    if (r.race) {
      r.race.roster = r.race.roster.filter((id) => id !== me.id);
      r.race.finished = r.race.finished.filter((id) => id !== me.id);
    }
    await this.save();
    this.broadcastRoom();
    // 走的人如果是本局最后一个没完赛的，本局就此结束
    if (r.phase === 'racing' && r.race.roster.every((id) => r.race.finished.includes(id))) await this.endRace();
  }

  onProfile(ws, me, msg) {
    const name = cleanText(msg.name, 16);
    me.name = name || '车手';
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
      fillAI: Math.min(fillAI, MAX_PLAYERS - players.length),
      startAt,
      roster: players.map((p) => p.id),
      finished: [],
    };
    // 下一局要重新准备
    for (const { ws: other, p } of members) {
      if (p.id === me.id) continue;
      p.ready = false;
      other.serializeAttachment(p);
    }
    await this.save();
    await this.ctx.storage.setAlarm(startAt + RACE_TIMEOUT_MS);
    this.broadcast({ t: 'start', ...this.startInfo() });
    this.broadcastRoom();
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
    await this.ctx.storage.deleteAlarm();
    this.broadcastRoom();
  }

  onPose(ws, me, msg) {
    if (!this.room || !me.joined) return;
    const d = msg.d;
    // 只转发 17 个有限数字：别的内容一律丢掉
    if (!Array.isArray(d) || d.length !== 17) return;
    for (let i = 0; i < 17; i++) {
      if (typeof d[i] !== 'number' || !Number.isFinite(d[i])) return;
    }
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
        const time = Number(e.time);
        const rank = Number(e.rank);
        if (!Number.isFinite(time) || !Number.isFinite(rank)) return;
        out = { type: 'finish', time, rank };
        break;
      }
      case 'chat': {
        // 聊天单独限流：3 条起步，每秒补 1 条
        const st = this.limiters.get(ws);
        if (st) {
          st.chat = Math.min(CHAT_CAPACITY, (st.chat ?? CHAT_CAPACITY) + ((now - (st.chatTs ?? now)) / 1000) * CHAT_REFILL);
          st.chatTs = now;
          if (st.chat < 1) return;
          st.chat -= 1;
        }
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
    if (out.type === 'finish' && race && race.roster.includes(me.id) && !race.finished.includes(me.id)) {
      race.finished.push(me.id);
      await this.save();
      if (race.roster.every((id) => race.finished.includes(id))) await this.endRace();
    }
  }
}
