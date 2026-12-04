#!/usr/bin/env node
/**
 * 房间服务器协议冒烟测试。用 Node 22+ 自带的 WebSocket，不需要装依赖。
 *
 *   cd worker && node test.mjs                      # 先另开一个终端跑 wrangler dev --port 8787
 *   NET_URL=https://你的地址 node test.mjs           # 测别的地址
 */
import { randomBytes } from 'node:crypto';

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

/** 一个连到指定房间的测试客户端 */
class Client {
  static async open(room) {
    const c = new Client();
    c.ws = new WebSocket(`${WS}/ws?room=${room}`);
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

  /** 取一条还没用过的、满足条件的消息；等不到返回 null */
  next(type, pred = () => true, timeout = 4000) {
    const match = (m) => m.t === type && pred(m);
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

  /** 确认从现在起一段时间内没有满足条件的消息（之前收到的旧消息不算） */
  async none(type, pred = () => true, ms = 300) {
    const match = (m) => m.t === type && pred(m);
    for (const m of this.inbox) if (match(m)) m.used = true;
    const got = await this.next(type, pred, ms);
    return got === null;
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

const POSE = [1.5, 0.2, -3.25, 0.5, 0.4, 42.5, 1, -1, 0, 1, 0, 0, 0, 120.5, -2.25, 1, 0];

async function main() {
  // ---- 1. 健康检查
  const health = await (await fetch(`${BASE}/health`)).json();
  check(health.ok === true, '健康检查返回 ok');
  check(Math.abs(health.now - Date.now()) < 5000, '健康检查的服务器时间在本机时间附近');
  const serverNow = health.now;

  // ---- 2. 创建房间
  const room = roomId();
  const a = await Client.open(room);
  const welcome = await a.next('welcome');
  check(!!welcome && typeof welcome.id === 'string' && welcome.id.length >= 6, '连上后收到 welcome 和玩家 id');
  const aId = welcome?.id ?? '';
  a.send({ t: 'profile', name: '车手A', carId: 'thunder', paint: '#ff0000' });
  a.send({ t: 'create', name: '测试房间', trackId: 'sakura-avenue', mode: 'speed', laps: 3 });
  const created = await a.next('room');
  check(created?.room?.id === room && created.room.hostId === aId, '创建房间后自己是房主');
  check(created?.room?.trackId === 'sakura-avenue' && created.room.laps === 3 && created.room.mode === 'speed', '房间的赛道、圈数、模式正确');
  check(created?.room?.phase === 'lobby' && created.room.players === 1 && created.room.max === 6, '房间处于准备阶段，1/6 人');
  check(created?.players?.[0]?.isHost === true && created.players[0].ready === true, '房主默认算已准备');

  // ---- 3. 房间列表
  let list = await (await fetch(`${BASE}/rooms`)).json();
  check(Array.isArray(list) && list.some((r) => r.id === room && r.players === 1), '房间列表里有这个房间');

  // ---- 4. 加入、准备
  const b = await Client.open(room);
  const bId = (await b.next('welcome')).id;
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
  const before = (await (await fetch(`${BASE}/health`)).json()).now;
  a.send({ t: 'start', fillAI: 9 });
  const startA = await a.next('start');
  const startB = await b.next('start');
  check(!!startA && !!startB && startA.startAt === startB.startAt, '两边收到的 startAt 相同');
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
  check(!!poseAtB && poseAtB.id === aId && JSON.stringify(poseAtB.d) === JSON.stringify(POSE), 'A 的位姿原样转发给 B');
  b.send({ t: 'p', d: POSE.map((v, i) => v + i) });
  const poseAtA = await a.next('p');
  check(!!poseAtA && poseAtA.id === bId, 'B 的位姿转发给 A');
  check(await a.none('p', (m) => m.id === aId), '自己的位姿不会回给自己');
  b.send({ t: 'p', d: POSE });
  check((await a.next('p', (m) => m.id === bId)) !== null, '位姿转发不受开赛后准备状态影响');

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
  const big = await Client.open(room);
  await big.next('welcome');
  big.raw('x'.repeat(2000));
  const tooBig = await big.waitClose();
  check(!!tooBig && (tooBig.code === 1009 || tooBig.code === 1006), '超长报文被断开');

  // ---- 9. 比赛中途加入：观战
  const c = await Client.open(room);
  const cId = (await c.next('welcome')).id;
  c.send({ t: 'join', roomId: room });
  const cRoom = await c.next('room');
  const cStart = await c.next('start');
  check(cRoom?.room?.phase === 'racing' && cRoom.room.players === 3, '比赛中途加入的人看到房间在比赛中');
  check(!!cStart && cStart.startAt === startA.startAt, '迟到的人补发同一份开赛信息');
  check(!!cStart && !cStart.players.some((p) => p.id === cId), '迟到的人不在本局名单里');
  check((await b.next('room', (m) => m.players.length === 3)) !== null, '其他人看到迟到者进了房间');

  // ---- 10. 房间满员
  const extra = [];
  for (let i = 0; i < 3; i++) {
    const d = await Client.open(room);
    await d.next('welcome');
    d.send({ t: 'join', roomId: room });
    await d.next('room');
    extra.push(d);
  }
  const g = await Client.open(room);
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

  // ---- 12. 房主离开：移交
  await a.close();
  const gone = (m) => !m.players.some((p) => p.id === aId);
  const bAfter = await b.next('room', (m) => m.players.length === 4 && gone(m));
  check(bAfter?.room?.hostId === bId && bAfter.players.find((p) => p.id === bId)?.isHost === true, '房主 A 断开后房主移交给最早加入的 B');
  check(!!bAfter && !bAfter.players.some((p) => p.id === aId), '断开的人从名单里消失');
  const cAfter = await c.next('room', (m) => m.players.length === 4 && gone(m));
  check(cAfter?.room?.hostId === bId, '其他人也收到房主移交');

  // ---- 13. 完赛：所有人报完赛，本局结束
  c.send({ t: 'e', e: { type: 'finish', time: 121.5, rank: 1 } });
  check((await c.next('e', (m) => m.id === cId)) === null, '完赛事件不会回给自己');
  check((await b.next('e', (m) => m.e.type === 'finish' && m.id === cId)) !== null, '完赛事件转发给其他人');
  check(await b.none('room', (m) => m.room.phase === 'lobby', 400), '还有人没完赛时比赛不结束');
  for (const d of extra.slice(0, 2)) {
    await d.next('welcome');
    d.send({ t: 'e', e: { type: 'finish', time: 130, rank: 2 } });
  }
  b.send({ t: 'e', e: { type: 'finish', time: 125, rank: 3 } });
  const ended = await b.next('room', (m) => m.room.phase === 'lobby');
  check(ended !== null, '本局车手都完赛后房间回到准备阶段');
  check((await c.next('room', (m) => m.room.phase === 'lobby')) !== null, '其他人也收到比赛结束');

  // ---- 14. 再来一局
  for (const d of [c, ...extra.slice(0, 2)]) d.send({ t: 'ready', ready: true });
  await b.next('room', (m) => m.players.filter((p) => !p.isHost).every((p) => p.ready));
  b.send({ t: 'start', fillAI: 5 });
  const start2 = await b.next('start');
  check(!!start2 && start2.players.length === 4 && start2.fillAI === 2 && start2.startAt !== startA.startAt, '下一局：4 人 + 补 2 个 AI');
  check((await c.next('start'))?.startAt === start2?.startAt, '下一局所有人拿到同一个 startAt');

  // ---- 15. 离开
  c.send({ t: 'leave' });
  check((await b.next('room', (m) => m.players.length === 3 && !m.players.some((p) => p.id === cId))) !== null, '主动离开后从名单里消失');
  const left = await c.next('room', (m) => m.room === null);
  check(left !== null, '离开的人收到 room: null');
  await c.close();

  // ---- 16. 全员离开后房间消失
  await b.close();
  for (const d of extra.slice(0, 2)) await d.close();
  await sleep(300);
  list = await (await fetch(`${BASE}/rooms`)).json();
  check(!list.some((r) => r.id === room), '所有人都离开后房间从列表里消失');

  // ---- 17. 各种进不去的情况
  const ghost = await Client.open(roomId());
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
  const twin = await Client.open(ghostRoom.room.id);
  await twin.next('welcome');
  twin.send({ t: 'create', name: 'again', trackId: 'neon-city', laps: 2 });
  check((await twin.next('error'))?.code === 'ROOM_EXISTS', '同一个房间号不能建两次');
  await twin.close();
  await ghost.close();

  let bad = null;
  try {
    await Client.open('BAD ROOM');
  } catch (e) {
    bad = e;
  }
  check(bad !== null, '不合法的房间号连不上');
  check((await fetch(`${BASE}/ws`)).status === 426, '不升级 WebSocket 的 /ws 请求被拒绝');
  check((await fetch(`${BASE}/nope`)).status === 404, '未知路径返回 404');

  // ---- 18. 断线重连后顺序不乱
  const room2 = roomId();
  const h1 = await Client.open(room2);
  await h1.next('welcome');
  h1.send({ t: 'create', name: '顺序', trackId: 'neon-city', laps: 1 });
  await h1.next('room');
  const h2 = await Client.open(room2);
  const h2Id = (await h2.next('welcome')).id;
  h2.send({ t: 'join' });
  await h1.next('room', (m) => m.players.length === 2);
  await h2.close();
  await h1.next('room', (m) => m.players.length === 1);
  const h3 = await Client.open(room2);
  const h3Id = (await h3.next('welcome')).id;
  h3.send({ t: 'join' });
  const order = await h1.next('room', (m) => m.players.length === 2);
  check(order?.players[1]?.id === h3Id && h3Id !== h2Id, '重连的玩家排在原来那位后面');
  check(order?.room?.hostId === order?.players[0]?.id, '重连的玩家不会抢回房主');
  await h1.close();
  await h3.close();
  await sleep(300);
  list = await (await fetch(`${BASE}/rooms`)).json();
  check(list.every((r) => r.players > 0), '列表里没有空房间');
  check((await fetch(`${BASE}/health`)).ok, '服务器还活着');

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
