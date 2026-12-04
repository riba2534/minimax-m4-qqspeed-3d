/**
 * 联机大厅预览页（只在开发时用，不进生产构建）。
 *
 *   /dev/net.html                      大厅界面
 *   /dev/net.html?test=pose            另外显示「位姿测试」面板：收到开赛信息后自动按 20 Hz 发位姿，
 *                                      面板里列出收到的位姿和延迟。两个浏览器会话进同一个房间就能互测。
 *   /dev/net.html?test=pose&dual=1     同页再开一个客户端，自动走一遍 创建 → 加入 → 准备 → 开赛 → 互发位姿
 *   /dev/net.html?net=ws://127.0.0.1:9999/ws   换服务器地址（验证联机不可用时的表现）
 *   /dev/net.html?name=小明             改昵称
 *
 * 页面挂好、第一次连接有了结果之后把 window.__ready 设为 true，配合 scripts/shot.mjs 截图。
 * window.__net 里有两个客户端和统计，drop() 可以掐掉当前连接模拟断线；
 * window.__netLog 是事件日志，window.__netErrors 是未捕获的错误。
 */
import { CAR_SPECS } from '../src/cars';
import { createNetClient, newCid, sessionOf } from '../src/net';
import { createLobby } from '../src/net/lobby';
import type { NetClient, NetHandlers, NetPose, NetStart } from '../src/net/types';
import { TRACKS } from '../src/tracks';

const q = new URLSearchParams(location.search);
const testPose = q.get('test') === 'pose';
const me = { name: q.get('name') ?? '测试车手', carId: 'thunder', paint: '#2f8cff' };

// 记下客户端建过的每条连接，测试断线重连时用它把当前连接掐掉
const openSockets: WebSocket[] = [];
const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols);
    openSockets.push(this);
  }
};

const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(`error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${String(e.reason)}`));

const logs: string[] = [];
const clock = (): string => new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '.' + String(Date.now() % 1000).padStart(3, '0');
const short = (id: string): string => id.slice(0, 4);
function log(tag: string, text: string): void {
  logs.push(`${clock()} [${tag}] ${text}`);
  if (logs.length > 200) logs.shift();
  if (testPose) {
    logEl.textContent = logs.slice(-60).join('\n');
    logEl.scrollTop = logEl.scrollHeight;
  }
}

const lobbyEl = document.getElementById('lobby')!;
const statsEl = document.getElementById('stats')!;
const posesEl = document.getElementById('poses')!;
const logEl = document.getElementById('log')!;
const dualBtn = document.getElementById('dual') as HTMLButtonElement;
const toggleBtn = document.getElementById('toggle') as HTMLButtonElement;

// ---------------------------------------------------------------- 客户端

interface Stats {
  sent: number;
  recv: number;
  /** 同页两个客户端之间测到的单程延迟（毫秒） */
  lat: number[];
  start: NetStart | null;
}

interface Peer {
  tag: string;
  net: NetClient;
  stats: Stats;
  seq: number;
  timer: ReturnType<typeof setInterval> | 0;
}

/** 发出去的每一帧的发送时刻，同页收回来时用它算单程延迟。测试里拿位姿的 s 字段装序号 */
const sentAt = new Map<string, number>();

function makePose(seq: number): NetPose {
  const t = seq * 0.03;
  const vx = -Math.sin(t);
  const vz = Math.cos(t);
  return {
    x: 100 * Math.cos(t),
    y: 0,
    z: 100 * Math.sin(t),
    h: Math.atan2(vx, vz),
    va: Math.atan2(vx, vz),
    sp: 60,
    dr: seq % 40 < 8 ? 1 : 0,
    dd: seq % 40 < 8 ? 1 : 0,
    nt: 0,
    bs: 0,
    st: 0,
    sh: 0,
    fog: 0,
    s: seq,
    d: 0,
    lap: 0,
    fin: 0,
  };
}

function makePeer(tag: string): Peer {
  const peer: Peer = { tag, net: null as unknown as NetClient, stats: { sent: 0, recv: 0, lat: [], start: null }, seq: 0, timer: 0 };
  const handlers: NetHandlers = {
    onStatus: (s, d) => log(tag, `状态 ${s}${d ? `：${d}` : ''}`),
    onRooms: (rooms) => log(tag, `房间列表：${rooms.length} 个`),
    onRoom: (room, players) =>
      log(
        tag,
        room
          ? `房间「${room.name}」 ${room.phase} 房主=${short(room.hostId)} 玩家=[${players.map((p) => `${p.name}${p.isHost ? '*' : ''}${p.ready ? '✓' : ''}`).join(', ')}]`
          : '不在房间',
      ),
    onStart: (start) => {
      peer.stats.start = start;
      log(tag, `开赛 startAt=${start.startAt} 赛道=${start.trackId} 圈=${start.laps} 补AI=${start.fillAI} 名单=[${start.players.map((p) => p.name).join(', ')}]`);
      startSending(peer);
    },
    onPose: (id, pose) => {
      const st = peer.stats;
      st.recv++;
      const key = `${short(id)}:${pose.s}`;
      const t0 = sentAt.get(key);
      const lat = t0 === undefined ? -1 : performance.now() - t0;
      if (lat >= 0) {
        st.lat.push(lat);
        if (st.lat.length > 400) st.lat.shift();
        sentAt.delete(key);
      }
      recent.push(`${short(id)}→${tag} #${pose.s} ${pose.x.toFixed(1)}, ${pose.z.toFixed(1)} ${lat >= 0 ? `${lat.toFixed(1)}ms` : '—'}`);
      if (recent.length > 40) recent.shift();
    },
    onEvent: (id, ev) => log(tag, `事件 ${short(id)} ${JSON.stringify(ev)}`),
  };
  peer.net = createNetClient(handlers, { cid: newCid() });
  return peer;
}

let autoSend = true;

function startSending(peer: Peer): void {
  if (!testPose || !autoSend || peer.timer) return;
  peer.timer = setInterval(() => {
    const pose = makePose(peer.seq++);
    sentAt.set(`${short(sessionOf(peer.net)?.selfId ?? '')}:${pose.s}`, performance.now());
    if (sentAt.size > 2000) sentAt.clear();
    peer.net.sendPose(pose);
    peer.stats.sent++;
  }, 50);
}

function stopSending(peer: Peer): void {
  if (peer.timer) clearInterval(peer.timer);
  peer.timer = 0;
}

const recent: string[] = [];
const a = makePeer('A');
let b: Peer | null = null;

// ---------------------------------------------------------------- 大厅

const lobby = createLobby(lobbyEl, a.net, {
  tracks: TRACKS.map((t) => ({
    id: t.id,
    name: t.name,
    laps: t.laps,
    difficulty: t.difficulty,
    accent: `#${t.theme.wall.neon.toString(16).padStart(6, '0')}`,
  })),
  getSelection: () => ({ trackId: TRACKS[0]!.id, laps: TRACKS[0]!.laps }),
  getProfile: () => ({ ...me }),
  sound: (name) => log('音效', name),
  leave: () => log('大厅', '离开大厅'),
  saveName: (name) => {
    me.name = name;
  },
  carName: (id) => CAR_SPECS.find((c) => c.id === id)?.name ?? id,
});

// ---------------------------------------------------------------- 位姿测试面板

function waitFor(cond: () => boolean, what: string, timeout = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const timer = setInterval(() => {
      if (cond()) {
        clearInterval(timer);
        resolve();
      } else if (performance.now() - t0 > timeout) {
        clearInterval(timer);
        reject(new Error(`等「${what}」超时`));
      }
    }, 50);
  });
}

/** 同页开第二个客户端，自动走完 创建 → 加入 → 准备 → 开赛 */
async function dualTest(): Promise<void> {
  if (b) {
    stopSending(b);
    b.net.dispose();
    b = null;
    dualBtn.textContent = '同页双客户端';
    log('测试', '第二个客户端已关闭');
    return;
  }
  b = makePeer('B');
  b.net.setProfile({ name: '测试车手B', carId: 'bluebird', paint: '#ff5a3c' });
  await b.net.connect();
  const sa = sessionOf(a.net)!;
  const sb = sessionOf(b.net)!;
  if (!sa.room) {
    a.net.createRoom({ name: '位姿测试房间', trackId: TRACKS[0]!.id, mode: 'speed', laps: 2 });
    await waitFor(() => !!sa.room, 'A 建好房间');
  }
  b.net.joinRoom(sa.room!.id);
  await waitFor(() => !!sb.room, 'B 加入房间');
  if (sa.room!.hostId === sa.selfId) {
    b.net.setReady(true);
    await waitFor(() => sa.players.every((p) => p.ready), 'B 准备好');
    a.net.startRace(0);
  } else {
    a.net.setReady(true);
    await waitFor(() => sb.players.every((p) => p.ready), 'A 准备好');
    b.net.startRace(0);
  }
  dualBtn.textContent = '关闭第二个客户端';
  log('测试', '双客户端流程已启动');
}

function renderPanel(): void {
  const line = (p: Peer | null): string => {
    if (!p) return 'B：未启动';
    const s = p.stats;
    const avg = s.lat.length ? s.lat.reduce((x, y) => x + y, 0) / s.lat.length : -1;
    const rtt = sessionOf(p.net)?.rtt ?? -1;
    return `${p.tag}：已发 ${s.sent}  已收 ${s.recv}  单程 ${avg >= 0 ? `${avg.toFixed(1)}ms` : '—'}  RTT ${rtt >= 0 ? `${rtt}ms` : '—'}`;
  };
  statsEl.textContent = [line(a), line(b), `startAt：${a.stats.start?.startAt ?? '—'}`, `服务器时间：${Math.round(sessionOf(a.net)?.serverNow() ?? 0)}`].join('\n');
  posesEl.textContent = recent.slice(-24).reverse().join('\n');
  posesEl.scrollTop = 0;
}

if (testPose) {
  document.body.classList.add('has-panel');
  dualBtn.addEventListener('click', () => {
    dualTest().catch((e: unknown) => log('测试', `失败：${e instanceof Error ? e.message : String(e)}`));
  });
  toggleBtn.addEventListener('click', () => {
    autoSend = !autoSend;
    toggleBtn.textContent = autoSend ? '停止发送' : '开始发送';
    if (!autoSend) {
      stopSending(a);
      if (b) stopSending(b);
    } else {
      startSending(a);
      if (b) startSending(b);
    }
  });
  setInterval(renderPanel, 250);
  renderPanel();
  if (q.get('dual') === '1') void dualTest();
}

// ---------------------------------------------------------------- 调试出口

Object.assign(window, {
  __net: {
    a: a.net,
    get b() {
      return b?.net ?? null;
    },
    stats: () => ({ a: a.stats, b: b?.stats ?? null }),
    /** 掐掉最近一条连接，模拟网络抖动（客户端会自己重连） */
    drop: () => {
      const ws = openSockets.at(-1);
      ws?.close();
      return !!ws;
    },
    log: logs,
  },
  __netLog: logs,
  __netErrors: errors,
});

const readyTimer = setInterval(() => {
  if (a.net.status === 'open' || a.net.status === 'closed') {
    clearInterval(readyTimer);
    (window as unknown as { __ready: boolean }).__ready = true;
  }
}, 100);
setTimeout(() => {
  clearInterval(readyTimer);
  (window as unknown as { __ready: boolean }).__ready = true;
}, 9000);

// 页面卸载时把连接收掉
window.addEventListener('pagehide', () => {
  lobby.dispose();
  a.net.dispose();
  b?.net.dispose();
});
