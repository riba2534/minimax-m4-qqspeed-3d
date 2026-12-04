#!/usr/bin/env node
/**
 * 房间服务器协议冒烟测试。用 Node 22+ 自带的 WebSocket，不需要装依赖。
 *
 *   cd worker && node test.mjs                      # 先另开一个终端跑 wrangler dev --port 8787
 *   NET_URL=https://你的地址 node test.mjs           # 测别的地址
 *
 * 整套跑完约一分半钟：要等房主掉线的 30 秒保留期、未加入连接的 10 秒超时、完赛成绩的 5 秒下限。
 */
import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import net from 'node:net';

const BASE = (process.env.NET_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WS = BASE.replace(/^http/, 'ws');

let passed = 0;
const failed = [];

function check(ok, name) {
  if (ok) passed++;
  else {
    failed.push(name);
    console.error(`  ✗ ${name}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const roomId = () => 't' + randomBytes(6).toString('hex');
const newCid = () => randomBytes(16).toString('hex');
/** 服务器给某个 cid 算出的公开 id */
const publicIdOf = (cid) => createHash('sha256').update(cid).digest('hex').slice(0, 16);

// 服务器对每个 IP 的连接和请求都有限流，测试自己留出余量，别撞上去
let wsTokens = 36;
let wsStamp = Date.now();
async function wsSlot() {
  const refill = () => {
    const now = Date.now();
    wsTokens = Math.min(36, wsTokens + (now - wsStamp) / 280);
    wsStamp = now;
  };
  refill();
  if (wsTokens < 1) {
    await sleep((1 - wsTokens) * 280 + 30);
    refill();
  }
  wsTokens -= 1;
}

/** GET 一个 JSON 接口；被限流（429）就等一会儿再试 */
async function getJson(path, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(BASE + path);
    if (res.status !== 429) return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
    await sleep(1100);
  }
  throw new Error(`${path} 一直被限流`);
}

async function listRooms() {
  return (await getJson('/rooms')).body;
}

/** 列表在服务器上有 1.5 秒缓存：等到满足条件为止（别人刚列过房间时，第一次可能拿到旧的） */
async function listUntil(pred, tries = 8) {
  let list = [];
  for (let i = 0; i < tries; i++) {
    list = await listRooms();
    if (pred(list)) return list;
    await sleep(600);
  }
  return list;
}

/** 不带 Origin 的 Node WebSocket 连不上被拒的地址，这里手工发一次升级请求，只看状态码 */
function upgradeStatus(path, headers = {}) {
  const u = new URL(BASE);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: u.hostname,
        port: u.port || 80,
        path,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
          'Sec-WebSocket-Version': '13',
          ...headers,
        },
      },
      (res) => {
        resolve(res.statusCode);
        res.destroy();
      },
    );
    req.on('upgrade', (res, socket) => {
      resolve(res.statusCode);
      socket.destroy();
    });
    req.on('error', reject);
    req.end();
  });
}

/** 一个连到指定房间的测试客户端 */
class Client {
  static async open(room, cid) {
    // 同一个 IP 的连接数有限流，撞上就等一下再连
    let lastError = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        return await Client.openOnce(room, cid);
      } catch (e) {
        lastError = e;
        await sleep(500);
      }
    }
    throw lastError;
  }

  static async openOnce(room, cid) {
    await wsSlot();
    const c = new Client();
    c.ws = new WebSocket(`${WS}/ws?room=${room}${cid ? `&cid=${cid}` : ''}`);
    c.inbox = [];
    c.waiters = [];
    c.closeInfo = null;
    c.ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      c.inbox.push(msg);
      c.pump();
    });
    c.ws.addEventListener('close', (e) => {
      c.closeInfo = { code: e.code, reason: e.reason };
      c.pump();
    });
    await new Promise((resolve, reject) => {
      c.ws.addEventListener('open', resolve, { once: true });
      c.ws.addEventListener('error', () => reject(new Error(`连不上 ${WS}/ws?room=${room}`)), { once: true });
    });
    return c;
  }

  pump() {
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      const w = this.waiters[i];
      const idx = this.inbox.findIndex((m) => !m.used && w.match(m));
      if (idx >= 0) {
        this.inbox[idx].used = true;
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(this.inbox[idx]);
      } else if (this.closeInfo && w.onClose) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(this.closeInfo);
      }
    }
  }

  /** 取一条还没用过的、满足条件的消息；等不到（或连接断了）返回 null。type 传 null 表示不限类型 */
  next(type, pred = () => true, timeout = 4000) {
    const match = (m) => (type === null || m.t === type) && pred(m);
    const idx = this.inbox.findIndex((m) => !m.used && match(m));
    if (idx >= 0) {
      this.inbox[idx].used = true;
      return Promise.resolve(this.inbox[idx]);
    }
    return new Promise((resolve) => {
      const w = { match, resolve, onClose: true, timer: 0 };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        resolve(null);
      }, timeout);
      this.waiters.push(w);
    });
  }

  /** 取一条类型在 types 里的消息 */
  nextAny(types, timeout = 4000) {
    return this.next(null, (m) => types.includes(m.t), timeout);
  }

  /** 确认从现在起一段时间内没有满足条件的消息（之前收到的旧消息不算） */
  async none(type, pred = () => true, ms = 300) {
    const match = (m) => m.t === type && pred(m);
    for (const m of this.inbox) if (match(m)) m.used = true;
    const got = await this.next(type, pred, ms);
    return got === null;
  }

  /** 从现在起一段时间内收到多少条满足条件的消息 */
  async count(type, pred = () => true, ms = 400) {
    const match = (m) => m.t === type && pred(m);
    for (const m of this.inbox) if (match(m)) m.used = true;
    let n = 0;
    const end = Date.now() + ms;
    for (;;) {
      const left = end - Date.now();
      if (left <= 0) return n;
      const m = await this.next(type, pred, left);
      if (!m) return n;
      n++;
    }
  }

  waitClose(timeout = 4000) {
    if (this.closeInfo) return Promise.resolve(this.closeInfo);
    return new Promise((resolve) => {
      const w = { match: () => false, resolve, onClose: true, timer: 0 };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        resolve(null);
      }, timeout);
      this.waiters.push(w);
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  raw(text) {
    this.ws.send(text);
  }

  close() {
    this.ws.close();
    return this.waitClose();
  }
}

/**
 * 原始 TCP 的 WebSocket 客户端，只用来确认服务端确实发了关闭帧。
 * 服务端主动关连接时，Node 自带的 WebSocket 要等服务端把 TCP 也关掉才报 close，
 * 本地开发服务器不一定关，所以这一步直接读帧。
 */
class RawClient {
  static async open(room) {
    await wsSlot();
    const u = new URL(BASE);
    return new Promise((resolve, reject) => {
      const c = new RawClient();
      c.closeFrame = null;
      c.socket = net.connect(Number(u.port) || 80, u.hostname, () => {
        c.socket.write(
          `GET /ws?room=${room}&cid=${newCid()} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      let buf = Buffer.alloc(0);
      let handshook = false;
      c.socket.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (!handshook) {
          const i = buf.indexOf('\r\n\r\n');
          if (i < 0) return;
          handshook = true;
          buf = buf.subarray(i + 4);
          resolve(c);
        }
        while (buf.length >= 2) {
          const op = buf[0] & 0x0f;
          let len = buf[1] & 0x7f;
          let off = 2;
          if (len === 126) {
            if (buf.length < 4) break;
            len = buf.readUInt16BE(2);
            off = 4;
          }
          if (buf.length < off + len) break;
          const payload = buf.subarray(off, off + len);
          buf = buf.subarray(off + len);
          if (op === 0x8) {
            c.closeFrame = payload.length >= 2 ? { code: payload.readUInt16BE(0), reason: payload.subarray(2).toString() } : { code: 1005, reason: '' };
          }
        }
      });
      c.socket.on('error', reject);
    });
  }

  /** 等服务端的关闭帧，等不到返回 null */
  async waitCloseFrame(timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (this.closeFrame) return this.closeFrame;
      await sleep(50);
    }
    return null;
  }

  end() {
    this.socket.destroy();
  }
}

const POSE = [1.5, 0.2, -3.25, 0.5, 0.4, 42.5, 1, -1, 0, 1, 0, 0, 0, 120.5, -2.25, 1, 0];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  // ---- 1. 健康检查
  const health = (await getJson('/health')).body;
  check(health.ok === true, '健康检查返回 ok');
  check(Math.abs(health.now - Date.now()) < 5000, '健康检查的服务器时间在本机时间附近');

  // ---- 2. 创建房间
  const room = roomId();
  const cidA = newCid();
  const a = await Client.open(room, cidA);
  const welcome = await a.next('welcome');
  check(!!welcome && typeof welcome.id === 'string' && welcome.id.length >= 6, '连上后收到 welcome 和玩家 id');
  const aId = welcome?.id ?? '';
  check(aId === publicIdOf(cidA), '公开 id 是 cid 的 SHA-256 前 16 位');
  a.send({ t: 'profile', name: '车手A', carId: 'thunder', paint: '#ff0000' });
  a.send({ t: 'create', name: '测试房间', trackId: 'not-a-track', mode: 'speed', laps: 3 });
  check((await a.next('error'))?.code === 'BAD_REQUEST', '赛道不在白名单里不能建房');
  a.send({ t: 'create', name: '测试房间', trackId: 'sakura-avenue', mode: 'speed', laps: 3 });
  const created = await a.next('room');
  check(created?.room?.id === room && created.room.hostId === aId, '创建房间后自己是房主');
  check(created?.room?.trackId === 'sakura-avenue' && created.room.laps === 3 && created.room.mode === 'speed', '房间的赛道、圈数、模式正确');
  check(created?.room?.phase === 'lobby' && created.room.players === 1 && created.room.max === 6, '房间处于准备阶段，1/6 人');
  check(created?.players?.[0]?.isHost === true && created.players[0].ready === true, '房主默认算已准备');
  check(created?.players?.[0]?.name === '车手A', '建房前的昵称带进了房间');

  // ---- 3. 房间列表
  let list = await listUntil((l) => l.some((r) => r.id === room && r.players === 1));
  check(Array.isArray(list) && list.some((r) => r.id === room && r.players === 1), '房间列表里有这个房间');

  // ---- 4. 加入、准备
  const cidB = newCid();
  const b = await Client.open(room, cidB);
  const bId = (await b.next('welcome')).id;
  check(bId === publicIdOf(cidB) && bId !== aId, '不同 cid 得到不同的公开 id');
  b.send({ t: 'profile', name: '车手B', carId: 'bluebird', paint: '#00ff00' });
  b.send({ t: 'join', roomId: room });
  const bJoined = await b.next('room');
  const aSawB = await a.next('room', (m) => m.players.length === 2);
  check(bJoined?.room?.players === 2 && aSawB?.players.length === 2, 'B 加入后两边都看到 2 人');
  check(aSawB?.players.find((p) => p.id === bId)?.ready === false && aSawB.players.find((p) => p.id === aId)?.isHost === true, 'B 还没准备，A 仍是房主');
  check(aSawB?.players.find((p) => p.id === bId)?.name === '车手B', '玩家昵称同步给了别人');

  a.send({ t: 'start', fillAI: 2 });
  const notReady = await a.next('error');
  check(notReady?.code === 'NOT_READY', '有人没准备时房主不能开赛');
  b.send({ t: 'start', fillAI: 2 });
  check((await b.next('error'))?.code === 'NOT_HOST', '不是房主不能开赛');
  b.send({ t: 'ready', ready: true });
  check((await a.next('room', (m) => m.players.find((p) => p.id === bId)?.ready === true)) !== null, 'B 准备后房主看到已准备');

  // ---- 5. 开赛
  const before = (await getJson('/health')).body.now;
  a.send({ t: 'start', fillAI: 9 });
  const startA = await a.next('start');
  const startB = await b.next('start');
  check(!!startA && !!startB && startA.startAt === startB.startAt, '两边收到的 startAt 相同');
  check(!!startA && startA.elapsed === 0, '开赛广播里本局已进行时间为 0');
  check(!!startA && startA.startAt - before >= 4000 && startA.startAt - before <= 6000, 'startAt 在服务器时间 5 秒之后');
  check(!!startA && startA.trackId === 'sakura-avenue' && startA.laps === 3 && startA.mode === 'speed', '开赛信息带赛道、圈数、模式');
  check(!!startA && startA.fillAI === 4, '补 AI 的数量被限制在 6 人以内（2 人 + 4）');
  check(!!startA && Number.isInteger(startA.seed) && startA.seed >= 0, '开赛信息带随机种子');
  check(!!startA && startA.players.length === 2 && startA.players.some((p) => p.id === aId) && startA.players.some((p) => p.id === bId), '开赛名单是房间里的 2 人');
  const afterStart = await a.next('room', (m) => m.room.phase === 'racing');
  check(afterStart !== null, '开赛后房间状态变成比赛中');
  check(afterStart?.players.find((p) => p.id === bId)?.ready === false, '开赛后大家的准备状态清零');
  a.send({ t: 'start', fillAI: 0 });
  check((await a.next('error'))?.code === 'RACING', '比赛中不能重复开赛');

  // ---- 6. 位姿转发
  a.send({ t: 'p', d: POSE });
  const poseAtB = await b.next('p');
  check(!!poseAtB && poseAtB.id === aId && same(poseAtB.d, POSE), 'A 的位姿原样转发给 B');
  b.send({ t: 'p', d: POSE.map((v, i) => v + i) });
  const poseAtA = await a.next('p');
  check(!!poseAtA && poseAtA.id === bId, 'B 的位姿转发给 A');
  check(await a.none('p', (m) => m.id === aId), '自己的位姿不会回给自己');
  b.send({ t: 'p', d: POSE });
  check((await a.next('p', (m) => m.id === bId)) !== null, '位姿转发不受开赛后准备状态影响');
  a.send({ t: 'p', d: [99999, -999, 1e9, 99, -99, 999, 5, -7, 2, 2, 99, 2, 2, 25000, 99, 3.6, 2] });
  const clamped = await b.next('p', (m) => m.id === aId);
  check(!!clamped && same(clamped.d, [20000, -200, 20000, 10, -10, 150, 5, -7, 2, 2, 10, 2, 2, 19999.99, 40, 4, 2]), '越界的位姿被夹到合理范围后转发');
  a.send({ t: 'p', d: [null, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  check(await b.none('p', (m) => m.id === aId, 300), '夹不出来的位姿整包丢掉');

  // ---- 7. 事件转发
  b.send({ t: 'e', e: { type: 'chat', text: '  大家好  ' } });
  const chat = await a.next('e');
  check(!!chat && chat.id === bId && chat.e.type === 'chat' && chat.e.text === '大家好', '聊天事件转发给其他人并去掉首尾空白');
  check(await b.none('e'), '自己的事件不会回给自己');
  b.send({ t: 'e', e: { type: 'boost', kind: 'duanwei' } });
  check((await a.next('e', (m) => m.e.type === 'boost' && m.e.kind === 'duanwei')) !== null, '加速事件转发');
  b.send({ t: 'e', e: { type: 'hack', cmd: 'rm -rf' } });
  b.send({ t: 'e', e: { type: 'itemUse', item: 'nuke' } });
  b.send({ t: 'e', e: 'hello' });
  check(await a.none('e', () => true, 400), '不在白名单里的事件被丢掉');
  b.send({ t: 'ping', c: 12345 });
  const pong = await b.next('pong');
  check(pong?.c === 12345 && typeof pong.now === 'number', '心跳原样带回时间戳');

  // ---- 8. 非法消息
  for (const junk of ['', 'not json', '[]', 'null', '42', '"str"', '{"t":123}', '{"t":"nope"}', '{"t":"p","d":[1,2]}', '{"t":"p","d":"x"}', '{"t":"p","d":[' + '"1",'.repeat(16) + '"1"]}', '{"t":"ready","ready":"yes"}', '{"t":"start"}', '{"t":"join","roomId":"other"}']) {
    a.raw(junk);
  }
  check((await a.next('pong')) === null && a.closeInfo === null, '一堆非法消息之后连接还在');
  a.send({ t: 'p', d: POSE });
  check((await b.next('p', (m) => m.id === aId)) !== null, '非法消息之后位姿照常转发');
  // 超长报文用单独的连接试：服务端在收到一半时就断开，客户端可能只看到 1006
  const big = await Client.open(room, newCid());
  await big.next('welcome');
  big.raw('x'.repeat(2000));
  const tooBig = await big.waitClose();
  check(!!tooBig && (tooBig.code === 1009 || tooBig.code === 1006), '超长报文被断开');

  // ---- 9. 比赛中途加入：观战
  const c = await Client.open(room, newCid());
  const cId = (await c.next('welcome')).id;
  c.send({ t: 'join', roomId: room });
  const cRoom = await c.next('room');
  const cStart = await c.next('start');
  check(cRoom?.room?.phase === 'racing' && cRoom.room.players === 3, '比赛中途加入的人看到房间在比赛中');
  check(!!cStart && cStart.startAt === startA.startAt, '迟到的人补发同一份开赛信息');
  check(!!cStart && cStart.elapsed > 0 && cStart.elapsed < 60000, '补发的开赛信息带着本局已进行的时间');
  check(!!cStart && !cStart.players.some((p) => p.id === cId) && cStart.players.length === 2, '迟到的人不在本局名单里');
  check((await b.next('room', (m) => m.players.length === 3)) !== null, '其他人看到迟到者进了房间');
  c.send({ t: 'e', e: { type: 'finish', time: 9, rank: 1 } });
  check(await b.none('e', (m) => m.id === cId, 300), '观战的人报完赛不算数');

  // ---- 10. 房间满员
  const extra = [];
  for (let i = 0; i < 3; i++) {
    const d = await Client.open(room, newCid());
    await d.next('welcome');
    d.send({ t: 'join', roomId: room });
    await d.next('room');
    extra.push(d);
  }
  const g = await Client.open(room, newCid());
  g.send({ t: 'join', roomId: room });
  const gErr = await g.next('error');
  check(gErr?.code === 'ROOM_FULL', '第 7 个人被房间人数上限挡住');
  await g.close();
  check((await b.next('room', (m) => m.players.length === 6)) !== null, '房间里一共 6 人');

  // ---- 11. 刷屏
  const f = extra[2];
  for (let i = 0; i < 400; i++) f.send({ t: 'p', d: POSE });
  const kicked = await f.waitClose();
  check(kicked?.code === 1008, '刷屏的连接被限流断开（1008）');
  b.send({ t: 'p', d: POSE });
  check((await a.next('p', (m) => m.id === bId)) !== null, '刷屏之后房间照常工作');

  // ---- 12. 控制报文限流
  // E 刚加入时已经用掉两条（改资料、加入），小桶里还剩 4 条：连发 12 条准备，只有 4 条左右被处理
  const e = extra[1];
  const eId = e.inbox.find((m) => m.t === 'welcome').id;
  for (let i = 0; i < 12; i++) e.send({ t: 'ready', ready: i % 2 === 0 });
  const handled = await b.count('room', (m) => m.players.some((p) => p.id === eId), 500);
  check(handled >= 3 && handled <= 5, `控制报文超速被丢掉（12 条只处理了 ${handled} 条）`);
  check(e.closeInfo === null, '控制报文超速不会断开连接');

  // ---- 13. 断线重连：身份不变、房主不变
  await a.close();
  const gone = (m) => !m.players.some((p) => p.id === aId);
  const bAfter = await b.next('room', (m) => m.players.length === 4 && gone(m));
  check(!!bAfter && bAfter.room.hostId === aId, '房主 A 断开：名单里暂时没有他，房主还是他');
  check(!!bAfter && bAfter.players.find((p) => p.id === bId)?.isHost === false, '房主不在时别人不是房主');
  b.send({ t: 'start', fillAI: 0 });
  check((await b.next('error'))?.code === 'NOT_HOST', '房主不在时别人不能开赛');

  const a2 = await Client.open(room, cidA);
  check((await a2.next('welcome')).id === aId, '同 cid 重连后公开 id 不变');
  a2.send({ t: 'join', roomId: room });
  const a2Room = await a2.next('room');
  const a2Start = await a2.next('start');
  check(a2Room?.players.length === 5 && a2Room.players[0]?.id === aId && a2Room.players[0].isHost === true, '重连后还在房间里、还是房主、位置没变');
  check(!!a2Start && a2Start.startAt === startA.startAt && a2Start.players.some((p) => p.id === aId), '重连后补发的开赛信息里有他');
  check((await b.next('room', (m) => m.players.length === 5 && m.players[0]?.id === aId && m.room.hostId === aId)) !== null, '别人看到同一个人回来了');
  b.send({ t: 'start', fillAI: 0 });
  check((await b.next('error'))?.code === 'NOT_HOST', '房主回来后别人还是不能开赛');

  // 旧连接还没被服务器发现就重连：新连接把旧连接顶掉
  const a3 = await Client.open(room, cidA);
  const replaced = await a2.waitClose();
  check(replaced?.code === 1000 && replaced.reason === 'replaced', '同身份的新连接把旧连接顶掉（1000 replaced）');
  check((await a3.next('welcome')).id === aId, '被顶替后新连接的 id 还是原来那个');
  a3.send({ t: 'join', roomId: room });
  const a3Room = await a3.next('room');
  check(a3Room?.players.length === 5 && a3Room.players[0]?.id === aId && a3Room.players[0].isHost === true, '顶替后房主和名单都没变');
  check(await b.none('room', (m) => gone(m), 400), '顶替不会让别人以为他掉线了');

  // ---- 14. 房主掉线超过 30 秒才移交
  await a3.close();
  check((await b.next('room', (m) => m.players.length === 4 && gone(m) && m.room.hostId === aId)) !== null, '房主再次断开，房主仍是他');
  const t0 = Date.now();
  const migrated = await b.next('room', (m) => m.room.hostId === bId, 36000);
  const waited = Date.now() - t0;
  check(migrated !== null && migrated.players.find((p) => p.id === bId)?.isHost === true, '30 秒后房主移交给最早加入的 B');
  check(migrated !== null && waited >= 28000 && waited <= 33000, `移交发生在断开后 30 秒左右（实际 ${(waited / 1000).toFixed(1)} 秒）`);
  check(!!migrated && !migrated.players.some((p) => p.id === aId), '断开的人从名单里消失');

  // ---- 15. 完赛：校验通过才登记
  const d = extra[0];
  const dId = d.inbox.find((m) => m.t === 'welcome').id;
  const now = (await getJson('/health')).body.now;
  const elapsed = (now - startA.startAt) / 1000;
  for (const bad of [{ time: 3, rank: 1 }, { time: elapsed + 50, rank: 1 }, { time: '9', rank: 1 }, { time: 9, rank: 'x' }, { time: NaN, rank: 1 }, { time: 9 }]) {
    b.send({ t: 'e', e: { type: 'finish', ...bad } });
  }
  check(await b.none('e', (m) => m.e.type === 'finish', 400), '不合法的完赛成绩被丢掉');
  // A 掉线超过 30 秒，已经从本局名单里移除；B 是名单里最后一个人
  b.send({ t: 'e', e: { type: 'finish', time: elapsed, rank: 1 } });
  const ended = await b.next('room', (m) => m.room.phase === 'lobby');
  check(ended !== null, '本局车手都完赛后房间回到准备阶段');
  check((await c.next('room', (m) => m.room.phase === 'lobby')) !== null, '其他人也收到比赛结束');
  b.send({ t: 'e', e: { type: 'finish', time: elapsed + 1, rank: 1 } });
  check(await c.none('e', (m) => m.e.type === 'finish', 300), '比赛结束后再报完赛不算数');

  // ---- 16. 再来一局：名次夹取，全员完赛才结束
  for (const x of [c, d, e]) x.send({ t: 'ready', ready: true });
  await b.next('room', (m) => m.players.filter((p) => !p.isHost).every((p) => p.ready));
  b.send({ t: 'start', fillAI: 5 });
  const start2 = await b.next('start');
  check(!!start2 && start2.players.length === 4 && start2.fillAI === 2 && start2.startAt !== startA.startAt, '下一局：4 人 + 补 2 个 AI');
  check((await c.next('start'))?.startAt === start2?.startAt, '下一局所有人拿到同一个 startAt');
  // 完赛成绩不能短于 5 秒：等到比赛真正开始 5 秒之后
  await sleep(Math.max(0, start2.startAt + 5300 - Date.now()));
  const now2 = (await getJson('/health')).body.now;
  const elapsed2 = (now2 - start2.startAt) / 1000;
  check(elapsed2 >= 5, '比赛已进行超过 5 秒');
  b.send({ t: 'e', e: { type: 'finish', time: 4.9, rank: 1 } });
  check(await c.none('e', (m) => m.e.type === 'finish', 300), '还没跑满 5 秒的成绩不算数');
  d.send({ t: 'e', e: { type: 'finish', time: elapsed2, rank: 0 } });
  const dFinish = await b.next('e', (m) => m.e.type === 'finish' && m.id === dId);
  check(!!dFinish && dFinish.e.time === elapsed2 && dFinish.e.rank === 1, '合法的完赛转发给其他人，名次夹到 1..6');
  check(await d.none('e', (m) => m.id === dId), '完赛事件不会回给自己');
  check(await b.none('room', (m) => m.room.phase === 'lobby', 400), '还有人没完赛时比赛不结束');
  e.send({ t: 'e', e: { type: 'finish', time: elapsed2 + 1, rank: 2.6 } });
  check((await b.next('e', (m) => m.e.type === 'finish' && m.e.rank === 3)) !== null, '名次取整');
  c.send({ t: 'e', e: { type: 'finish', time: elapsed2 + 1.5, rank: 99 } });
  check((await b.next('e', (m) => m.e.type === 'finish' && m.e.rank === 6)) !== null, '名次上限是 6');
  b.send({ t: 'e', e: { type: 'finish', time: elapsed2 + 1.8, rank: 2 } });
  check((await b.next('room', (m) => m.room.phase === 'lobby')) !== null, '4 个人都完赛后本局结束');

  // ---- 17. 离开
  c.send({ t: 'leave' });
  check((await b.next('room', (m) => m.players.length === 3 && !m.players.some((p) => p.id === cId))) !== null, '主动离开后从名单里消失');
  const left = await c.next('room', (m) => m.room === null);
  check(left !== null, '离开的人收到 room: null');
  await c.close();

  // ---- 18. 全员离开后房间消失
  await b.close();
  await d.close();
  await e.close();
  await sleep(1700);
  list = await listRooms();
  check(!list.some((r) => r.id === room), '所有人都离开后房间从列表里消失');

  // ---- 19. 各种进不去的情况
  const ghost = await Client.open(roomId(), newCid());
  ghost.send({ t: 'join' });
  check((await ghost.next('error'))?.code === 'NO_ROOM', '加入不存在的房间被拒绝');
  ghost.send({ t: 'create', name: 'x', trackId: 'neon-city', laps: 99 });
  check((await ghost.next('error'))?.code === 'BAD_REQUEST', '圈数不合法被拒绝');
  ghost.send({ t: 'create', name: 'x', trackId: 'neon-city', mode: 'item', laps: 2 });
  check((await ghost.next('error'))?.code === 'BAD_REQUEST', '道具模式被拒绝');
  ghost.send({ t: 'create', name: '名字'.repeat(40), trackId: 'neon-city', laps: 2 });
  const ghostRoom = await ghost.next('room');
  check(!!ghostRoom && [...ghostRoom.room.name].length <= 24, '房间名被截到 24 个字符以内');
  ghost.send({ t: 'profile', name: '昵称'.repeat(40), carId: 'x'.repeat(40), paint: 'y'.repeat(40) });
  ghost.send({ t: 'ready', ready: true });
  const ghostPlayers = await ghost.next('room');
  const ghostMe = ghostPlayers?.players[0];
  check(!!ghostMe && [...ghostMe.name].length <= 16 && ghostMe.carId.length <= 24 && ghostMe.paint.length <= 16, '昵称、车、涂装都被截断');
  check((await ghost.next('error')) === null, '房主准备不报错');
  const twin = await Client.open(ghostRoom.room.id, newCid());
  await twin.next('welcome');
  twin.send({ t: 'create', name: 'again', trackId: 'neon-city', laps: 2 });
  check((await twin.next('error'))?.code === 'ROOM_EXISTS', '同一个房间号不能建两次');
  await twin.close();
  await ghost.close();

  let bad = null;
  try {
    await Client.open('BAD ROOM', newCid());
  } catch (e2) {
    bad = e2;
  }
  check(bad !== null, '不合法的房间号连不上');
  check((await fetch(`${BASE}/ws`)).status === 426, '不升级 WebSocket 的 /ws 请求被拒绝');
  check((await fetch(`${BASE}/nope`)).status === 404, '未知路径返回 404');

  // ---- 20. 昵称去重
  const dup = roomId();
  const x = await Client.open(dup, newCid());
  await x.next('welcome');
  x.send({ t: 'profile', name: '车手' });
  x.send({ t: 'create', name: '重名', trackId: 'neon-city', laps: 1 });
  await x.next('room');
  const y = await Client.open(dup, newCid());
  const yId = (await y.next('welcome')).id;
  y.send({ t: 'profile', name: 'CAR' });
  y.send({ t: 'join' });
  check((await y.next('room'))?.players.find((p) => p.id === yId)?.name === 'CAR', '名字不重时原样保留');
  x.send({ t: 'profile', name: 'car' });
  const dupRoom = await y.next('room', (m) => m.players.find((p) => p.isHost)?.name === 'car (2)');
  check(dupRoom?.players.find((p) => !p.isHost)?.name === 'CAR', '重名（忽略大小写）时加「 (2)」');
  y.send({ t: 'profile', name: 'car (2)' });
  const dupRoom2 = await x.next('room', (m) => m.players.find((p) => p.id === yId)?.name !== 'CAR');
  check(dupRoom2?.players.find((p) => p.id === yId)?.name === 'car (2) (2)', '加完后缀还重就再加一个');
  await x.close();
  await y.close();

  // ---- 21. 未加入的连接：数量上限和超时
  const idleRoom = roomId();
  const idle = [];
  for (let i = 0; i < 7; i++) idle.push(await RawClient.open(idleRoom));
  const evicted = await idle[0].waitCloseFrame(3000);
  check(evicted?.code === 1013, '未加入的连接超过 6 条时最老的一条被关掉');
  check((await idle[6].waitCloseFrame(1000)) === null, '最新的那条留着');
  const tIdle = Date.now();
  const timedOut = await idle[6].waitCloseFrame(13000);
  const idleWait = Date.now() - tIdle;
  check(timedOut?.code === 1000 && timedOut.reason === 'join timeout', '10 秒没加入的连接被关掉');
  check(idleWait >= 8000 && idleWait <= 12500, `超时发生在连上后 10 秒左右（实际 ${(idleWait / 1000).toFixed(1)} 秒）`);
  for (const i of idle) i.end();

  // ---- 22. Origin 白名单
  await wsSlot();
  check((await upgradeStatus('/ws?room=origin1', { Origin: 'https://evil.example' })) === 403, 'Origin 不在白名单的 /ws 升级被拒（403）');
  await wsSlot();
  check((await upgradeStatus('/ws?room=origin1', { Origin: 'https://minimaxm4-qqspeed.riba2534.cn.evil.example' })) === 403, '长得像白名单的域名不算');
  await wsSlot();
  check((await upgradeStatus('/ws?room=origin1', { Origin: 'https://localhost:5189' })) === 403, 'https 的 localhost 不在白名单');
  await wsSlot();
  check((await upgradeStatus('/ws?room=origin1')) === 101, '不带 Origin 的请求放行');
  for (const origin of ['https://minimaxm4-qqspeed.riba2534.cn', 'https://minimaxm4-qqspeed.pages.dev', 'https://abc123.minimaxm4-qqspeed.pages.dev', 'http://localhost:5189', 'http://127.0.0.1:5189']) {
    await wsSlot();
    check((await upgradeStatus('/ws?room=origin1', { Origin: origin })) === 101, `Origin ${origin} 放行`);
  }
  const cors = async (path, origin) => {
    const res = await fetch(BASE + path, { headers: origin ? { Origin: origin } : {} });
    return res.headers.get('access-control-allow-origin');
  };
  check((await cors('/health', 'https://minimaxm4-qqspeed.riba2534.cn')) === 'https://minimaxm4-qqspeed.riba2534.cn', 'CORS 回显白名单里的 Origin');
  check((await cors('/rooms', 'http://localhost:5189')) === 'http://localhost:5189', '/rooms 的 CORS 也只回显白名单');
  check((await cors('/health', 'https://evil.example')) === null, 'CORS 不回显白名单以外的 Origin');
  check((await cors('/health', null)) === null, '不带 Origin 时没有 CORS 头');
  const pre = await fetch(`${BASE}/health`, { method: 'OPTIONS', headers: { Origin: 'https://minimaxm4-qqspeed.pages.dev' } });
  check(pre.status === 204 && pre.headers.get('access-control-allow-origin') === 'https://minimaxm4-qqspeed.pages.dev', '白名单 Origin 的预检通过');
  check((await fetch(`${BASE}/health`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })).status === 403, '其它 Origin 的预检被拒');

  // ---- 23. 房间总数上限（目录里可能已经有别人建的房间，所以一直建到被拒绝为止）
  const others = new Set((await listRooms()).map((r) => r.id));
  const many = [];
  let refused = null;
  for (let i = 0; i < 70 && !refused; i++) {
    const m = await Client.open(roomId(), newCid());
    m.send({ t: 'create', name: `房间${i}`, trackId: 'neon-city', laps: 2 });
    const got = await m.nextAny(['room', 'error']);
    const mine = got?.room?.id;
    if (got?.t === 'room' && mine) {
      m.roomId = mine;
      many.push(m);
    } else {
      refused = got;
      await m.close();
    }
  }
  check(many.length > 0 && many.length + others.size <= 60, `先把自己的房间建到目录满为止（建了 ${many.length} 个）`);
  check(refused?.code === 'ROOM_LIMIT' && refused.msg === '房间数量已达上限，稍后再试', '目录满 60 个房间后拒绝新建，并告诉房主原因');
  await sleep(1700);
  list = await listRooms();
  check(list.length === 60, `目录里正好 60 个房间（实际 ${list.length} 个）`);
  check(many.every((m) => list.some((r) => r.id === m.roomId)), '没有房间被挤掉');
  for (const m of many) await m.close();
  await sleep(1700);
  list = await listRooms();
  check(list.every((r) => !many.some((m) => m.roomId === r.id)), '自己建的房间全部关掉后从目录消失');

  // ---- 24. 接口限流
  await sleep(5500);
  const roomHits = [];
  for (let i = 0; i < 16; i++) roomHits.push((await fetch(`${BASE}/rooms`)).status);
  // 桶容量 10、每秒补 3 条：前 10 条都放行，后面 6 条里至少有一条被限流（线上有网络延迟，不去卡第几条）
  check(roomHits.slice(0, 10).every((s) => s === 200) && roomHits.slice(10).includes(429), '/rooms 突发 16 条，前 10 条放行，之后被限流');
  const healthHits = [];
  for (let i = 0; i < 21; i++) healthHits.push((await fetch(`${BASE}/health`)).status);
  check(healthHits.slice(0, 20).every((s) => s === 200) && healthHits[20] === 429, '/health 突发 20 条，第 21 条被限流');

  // ---- 25. 断线重连后顺序不乱
  await sleep(2500);
  const room2 = roomId();
  const cidH2 = newCid();
  const h1 = await Client.open(room2, newCid());
  await h1.next('welcome');
  h1.send({ t: 'create', name: '顺序', trackId: 'neon-city', laps: 1 });
  await h1.next('room');
  const h2 = await Client.open(room2, cidH2);
  const h2Id = (await h2.next('welcome')).id;
  h2.send({ t: 'join' });
  await h1.next('room', (m) => m.players.length === 2);
  await h2.close();
  await h1.next('room', (m) => m.players.length === 1);
  const h3 = await Client.open(room2, cidH2);
  const h3Id = (await h3.next('welcome')).id;
  h3.send({ t: 'join' });
  const order = await h1.next('room', (m) => m.players.length === 2);
  check(h3Id === h2Id, '重连后 id 不变');
  check(order?.players[1]?.id === h2Id, '重连的玩家排在原来那位后面');
  check(order?.room?.hostId === order?.players[0]?.id, '重连的玩家不会抢回房主');
  await h1.close();
  await h3.close();
  await sleep(1700);
  list = await listRooms();
  check(list.every((r) => r.players > 0), '列表里没有空房间');
  check((await getJson('/health')).status === 200, '服务器还活着');

  console.log(`\n${passed} 项通过，${failed.length} 项失败`);
  if (failed.length) {
    console.error('失败：\n  ' + failed.join('\n  '));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('测试中断：', e);
  process.exit(1);
});
