/**
 * 联机大厅界面：连接状态、房间列表、创建 / 加入房间、房间内准备和开赛。
 * 原生 DOM + CSS，样式都挂在 .nl- 开头的类名下，不和 src/ui 的样式互相影响。
 *
 * 用法：
 *   const lobby = createLobby(container, net, {
 *     tracks: ctx.tracks,                                   // TrackInfo[] 直接可用
 *     getSelection: () => ({ trackId: ctx.selections.trackId, laps: ctx.selections.laps }),
 *     getProfile: () => ({ name: ctx.settings.name, carId: ctx.selections.carId, paint: ctx.selections.paint }),
 *     sound: (name) => audio.sfx(...),
 *     leave: () => app.toMenu(),
 *     saveName: (name) => { ctx.settings.name = name; },    // 可选
 *     carName: (id) => getCarSpec(id).name,                 // 可选
 *   });
 *   lobby.dispose();
 */
import { sessionOf, type NetChat, type NetState } from './index';
import { LIMITS } from './protocol';
import type { NetClient, RoomInfo, RoomPlayer } from './types';

/** 大厅里可选的赛道（src/ui/types.ts 的 TrackInfo 满足它） */
export interface LobbyTrack {
  id: string;
  name: string;
  laps: number;
  difficulty?: number;
  /** 主题强调色 #rrggbb，用于赛道色块 */
  accent?: string;
}

export type LobbySound = 'click' | 'back' | 'hover' | 'start' | 'error';

export interface LobbyActions {
  /** 可选赛道 */
  tracks: readonly LobbyTrack[] | (() => readonly LobbyTrack[]);
  /** 当前选择的赛道和圈数：创建房间时的默认值 */
  getSelection(): { trackId: string; laps: number };
  /** 玩家的昵称 / 车 / 涂装：进大厅和进房间前都会读一次 */
  getProfile(): { name: string; carId: string; paint: string };
  /** 界面音效 */
  sound(name: LobbySound): void;
  /** 离开大厅回主菜单（玩单机） */
  leave(): void;
  /** 玩家在大厅改了昵称（可选） */
  saveName?(name: string): void;
  /** 车 id → 显示名（可选） */
  carName?(carId: string): string;
}

const STYLE_ID = 'net-lobby-style';
/** 房间列表两次刷新之间至少隔这么久 */
const REFRESH_MIN_MS = 2000;

const CSS = `
.nl-root{--a:#19e3ff;--b:#ff3d81;--g:#ffc531;--ok:#3dff9a;--bad:#ff4d5e;--panel:rgba(12,18,36,.9);--line:rgba(110,150,255,.24);--text:#eaf2ff;--dim:#8ea2c8;
  position:absolute;inset:0;overflow:auto;color:var(--text);font:15px/1.5 "PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
  background:radial-gradient(120% 90% at 12% 0%,rgba(25,227,255,.17),transparent 55%),radial-gradient(90% 80% at 100% 100%,rgba(255,61,129,.17),transparent 55%),
    repeating-linear-gradient(115deg,rgba(255,255,255,.018) 0 2px,transparent 2px 22px),linear-gradient(160deg,#060a15,#0a1022 60%,#090c19)}
.nl-root *{box-sizing:border-box}
.nl-root [hidden]{display:none!important}
.nl-root button,.nl-root input,.nl-root select{font:inherit;color:inherit}
.nl-head{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:20px 28px 14px}
.nl-title{display:flex;align-items:baseline;gap:10px;font-size:30px;font-weight:900;font-style:italic;letter-spacing:.08em;text-shadow:0 0 18px rgba(25,227,255,.45)}
.nl-title small{font-size:12px;font-weight:800;letter-spacing:.32em;color:var(--a);opacity:.85}
.nl-status{display:flex;align-items:center;gap:8px;padding:5px 14px 5px 10px;font-size:13px;font-weight:700;background:rgba(255,255,255,.05);
  clip-path:polygon(8px 0,100% 0,calc(100% - 8px) 100%,0 100%)}
.nl-dot{width:9px;height:9px;border-radius:50%;background:var(--dim);box-shadow:0 0 8px currentColor}
.nl-status[data-s=open] .nl-dot{background:var(--ok);color:var(--ok)}
.nl-status[data-s=connecting] .nl-dot,.nl-status[data-s=idle] .nl-dot{background:var(--g);color:var(--g);animation:nl-blink .9s ease-in-out infinite}
.nl-status[data-s=closed] .nl-dot{background:var(--bad);color:var(--bad)}
.nl-status[data-s=closed]{color:#ffb3bb}
.nl-rtt{color:var(--dim);font-weight:600;font-variant-numeric:tabular-nums}
.nl-grow{flex:1}
.nl-nick{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--dim);font-weight:700}
.nl-nick input{width:132px}
.nl-in{height:36px;padding:0 12px;border:0;border-bottom:2px solid var(--line);background:rgba(255,255,255,.06);color:var(--text);outline:0;transition:border-color .15s,background .15s}
.nl-in:focus{border-bottom-color:var(--a);background:rgba(25,227,255,.1)}
.nl-in::placeholder{color:#5f7198}
select.nl-in{cursor:pointer;appearance:none;-webkit-appearance:none;padding-right:30px;background-image:linear-gradient(45deg,transparent 50%,var(--a) 50%),linear-gradient(135deg,var(--a) 50%,transparent 50%);
  background-position:calc(100% - 16px) 15px,calc(100% - 11px) 15px;background-size:5px 5px;background-repeat:no-repeat}
select.nl-in option{background:#0b1226;color:var(--text)}
.nl-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:92px;height:38px;padding:0 22px;border:0;cursor:pointer;
  color:#03131c;font-weight:900;font-style:italic;letter-spacing:.08em;background:linear-gradient(100deg,var(--a),#8af4ff);
  clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%);transition:transform .12s ease,filter .12s ease,opacity .12s ease;white-space:nowrap}
.nl-btn:hover{filter:brightness(1.15);transform:translateX(2px)}
.nl-btn:active{transform:scale(.96)}
.nl-btn:focus-visible,.nl-step button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.nl-btn[disabled]{opacity:.38;cursor:not-allowed;filter:grayscale(.6)}
.nl-btn.hot{background:linear-gradient(100deg,var(--g),#ff8a3d)}
.nl-btn.ghost{color:var(--text);background:rgba(255,255,255,.08)}
.nl-btn.ghost:hover{background:rgba(25,227,255,.2)}
.nl-btn.small{height:30px;min-width:64px;padding:0 16px;font-size:13px}
.nl-main{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:20px;padding:0 28px 28px;align-items:start}
.nl-panel{position:relative;background:var(--panel);clip-path:polygon(0 0,calc(100% - 20px) 0,100% 20px,100% 100%,20px 100%,0 calc(100% - 20px))}
.nl-panel::before{content:"";position:absolute;left:0;top:0;width:5px;height:100%;background:linear-gradient(var(--a),var(--b))}
.nl-panel-head{display:flex;align-items:center;gap:12px;padding:14px 18px 12px 22px;border-bottom:1px solid var(--line)}
.nl-panel-title{font-size:18px;font-weight:900;font-style:italic;letter-spacing:.1em}
.nl-panel-title::after{content:"";display:inline-block;width:26px;height:3px;margin-left:10px;vertical-align:middle;background:var(--a);transform:skewX(-30deg)}
.nl-count{color:var(--dim);font-size:13px;font-weight:700}
.nl-list{display:flex;flex-direction:column;gap:8px;padding:14px 16px 18px 20px;max-height:min(56vh,520px);overflow:auto}
.nl-item{display:grid;grid-template-columns:6px minmax(0,1fr) auto;align-items:center;gap:12px;padding:10px 12px;background:rgba(255,255,255,.045);transition:background .15s,transform .15s}
.nl-item:hover{background:rgba(25,227,255,.1);transform:translateX(3px)}
.nl-item .nl-chip{width:6px;height:100%;min-height:38px;background:var(--dim);transform:skewX(-12deg)}
.nl-item-name{font-weight:800;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nl-item-meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--dim);font-size:12.5px;font-weight:600}
.nl-item-side{display:flex;align-items:center;gap:12px}
.nl-tag{display:inline-block;padding:1px 10px;font-size:12px;font-weight:800;font-style:italic;letter-spacing:.08em;background:rgba(255,255,255,.08);
  clip-path:polygon(6px 0,100% 0,calc(100% - 6px) 100%,0 100%)}
.nl-tag[data-k=ok]{background:rgba(61,255,154,.18);color:var(--ok)}
.nl-tag[data-k=race]{background:rgba(255,197,49,.2);color:var(--g)}
.nl-tag[data-k=full]{background:rgba(255,77,94,.2);color:#ff9aa5}
.nl-tag[data-k=host]{background:linear-gradient(100deg,var(--g),#ff8a3d);color:#231400}
.nl-num{font-weight:900;font-style:italic;font-size:18px;font-variant-numeric:tabular-nums}
.nl-num small{color:var(--dim);font-size:12px;font-weight:700}
.nl-empty,.nl-down{padding:44px 20px;text-align:center;color:var(--dim);font-weight:600}
.nl-empty b,.nl-down b{display:block;margin-bottom:6px;color:var(--text);font-size:17px;font-style:italic;font-weight:900}
.nl-down .nl-btn{margin-top:14px}
.nl-form{display:grid;gap:14px;padding:16px 20px 20px 24px}
.nl-field{display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;gap:12px}
.nl-field>span{color:var(--dim);font-size:13px;font-weight:800;letter-spacing:.1em}
.nl-field .nl-in{width:100%}
.nl-step{display:inline-flex;align-items:center;gap:4px}
.nl-step button{width:34px;height:34px;border:0;cursor:pointer;font-weight:900;font-size:18px;background:rgba(255,255,255,.08);transition:background .12s}
.nl-step button:hover{background:rgba(25,227,255,.25)}
.nl-step output{min-width:44px;text-align:center;font-weight:900;font-style:italic;font-size:20px;font-variant-numeric:tabular-nums}
.nl-hint{color:var(--dim);font-size:12.5px;font-weight:600}
.nl-form .nl-btn{justify-self:end;min-width:132px;height:42px}
.nl-room{padding:16px 20px 20px 24px;display:grid;gap:14px}
.nl-room-head{display:flex;align-items:flex-start;gap:12px}
.nl-room-name{font-size:22px;font-weight:900;font-style:italic;letter-spacing:.06em;overflow:hidden;text-overflow:ellipsis}
.nl-room-meta{color:var(--dim);font-size:13px;font-weight:700;margin-top:2px}
.nl-phase{padding:8px 14px;font-size:13.5px;font-weight:700;background:rgba(25,227,255,.09);border-left:3px solid var(--a)}
.nl-phase[data-k=race]{background:rgba(255,197,49,.1);border-left-color:var(--g)}
.nl-slots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.nl-slot{display:grid;grid-template-columns:10px minmax(0,1fr) auto;align-items:center;gap:10px;min-height:52px;padding:6px 10px;background:rgba(255,255,255,.045)}
.nl-slot[data-me=true]{background:rgba(25,227,255,.1);box-shadow:inset 0 0 0 1px rgba(25,227,255,.45)}
.nl-slot[data-empty=true]{opacity:.5}
.nl-slot .nl-chip{width:10px;height:30px;background:#3a4666;transform:skewX(-12deg)}
.nl-slot-name{font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nl-slot-car{color:var(--dim);font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nl-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.nl-actions .nl-grow{flex:1}
.nl-fill{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:800;color:var(--dim)}
.nl-chat{display:grid;gap:8px;border-top:1px solid var(--line);padding-top:12px}
.nl-chat-log{height:112px;overflow:auto;display:flex;flex-direction:column;gap:3px;font-size:13px}
.nl-chat-log p{margin:0;overflow-wrap:anywhere}
.nl-chat-log b{color:var(--a);margin-right:6px}
.nl-chat-log p[data-sys=true]{color:var(--dim)}
.nl-chat-form{display:flex;gap:8px}
.nl-chat-form .nl-in{flex:1;height:34px}
.nl-toast{position:absolute;left:50%;top:74px;z-index:5;max-width:min(86%,520px);padding:9px 22px;font-weight:800;color:#fff;background:rgba(20,28,54,.96);
  border-left:4px solid var(--a);transform:translate(-50%,-16px);opacity:0;pointer-events:none;transition:opacity .2s ease,transform .2s ease}
.nl-toast[data-show=true]{opacity:1;transform:translate(-50%,0)}
.nl-toast[data-kind=error]{border-left-color:var(--bad);color:#ffd0d5}
.nl-spin{display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,.25);border-top-color:var(--g);border-radius:50%;animation:nl-spin .7s linear infinite}
@keyframes nl-spin{to{transform:rotate(360deg)}}
@keyframes nl-blink{50%{opacity:.3}}
@media (max-width:860px){.nl-main{grid-template-columns:minmax(0,1fr);padding:0 14px 20px}.nl-head{padding:14px 14px 10px;gap:10px}.nl-title{font-size:24px}.nl-list{max-height:36vh}.nl-slots{grid-template-columns:minmax(0,1fr)}}
@media (max-width:520px){.nl-nick input{width:104px}.nl-btn{min-width:76px;padding:0 14px}.nl-field{grid-template-columns:minmax(0,1fr);gap:4px}}
@media (prefers-reduced-motion:reduce){.nl-root *{animation:none!important;transition:none!important}}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function paintOf(paint: string): string {
  return /^#[0-9a-f]{6}$/i.test(paint) ? paint : '#5b6a8f';
}

export function createLobby(container: HTMLElement, net: NetClient, actions: LobbyActions): { dispose(): void } {
  ensureStyle();
  const session = sessionOf(net);
  const tracks = typeof actions.tracks === 'function' ? actions.tracks() : actions.tracks;
  const sound = (name: LobbySound): void => {
    try {
      actions.sound(name);
    } catch {
      // 音效出错不影响界面
    }
  };
  const profile = (): { name: string; carId: string; paint: string } => {
    try {
      return actions.getProfile();
    } catch {
      return { name: '车手', carId: '', paint: '' };
    }
  };
  const trackName = (id: string): string => tracks.find((t) => t.id === id)?.name ?? id;
  const carName = (id: string): string => {
    if (!id) return '未选车';
    try {
      return actions.carName?.(id) ?? id;
    } catch {
      return id;
    }
  };

  let state: NetState = {
    status: net.status,
    detail: '',
    selfId: net.selfId,
    room: null,
    players: [],
    start: null,
    rooms: [],
    roomsSeq: 0,
    notice: null,
    chat: [],
    rtt: -1,
  };
  let lastNoticeSeq = 0;
  let renderedChat = 0;
  let refreshing = false;
  let lastRefreshAt = -Infinity;
  let refreshTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let fillAI = 0;
  let fillTouched = false;
  let toastTimer: ReturnType<typeof setTimeout> | 0 = 0;

  // ---- 骨架

  const root = h('div', 'nl-root');
  const head = h('header', 'nl-head');
  const title = h('div', 'nl-title');
  title.append(h('span', '', '联机大厅'), h('small', '', 'ONLINE'));
  const statusBox = h('div', 'nl-status');
  const statusDot = h('span', 'nl-dot');
  const statusText = h('span', '', '');
  const rttText = h('span', 'nl-rtt', '');
  statusBox.append(statusDot, statusText, rttText);
  const grow = h('div', 'nl-grow');
  const nickLabel = h('label', 'nl-nick');
  const nickInput = h('input', 'nl-in');
  nickInput.type = 'text';
  nickInput.maxLength = LIMITS.nick;
  nickInput.placeholder = '昵称';
  nickInput.setAttribute('aria-label', '昵称');
  nickLabel.append(h('span', '', '昵称'), nickInput);
  const backBtn = h('button', 'nl-btn ghost', '返回单机');
  backBtn.dataset.act = 'leave';
  head.append(title, statusBox, grow, nickLabel, backBtn);

  const toast = h('div', 'nl-toast');
  toast.setAttribute('role', 'status');

  const main = h('main', 'nl-main');
  const listPanel = h('section', 'nl-panel');
  const listHead = h('div', 'nl-panel-head');
  const listTitle = h('div', 'nl-panel-title', '房间列表');
  const listCount = h('span', 'nl-count', '');
  const listGrow = h('span', 'nl-grow');
  const refreshBtn = h('button', 'nl-btn ghost small', '刷新');
  refreshBtn.dataset.act = 'refresh';
  listHead.append(listTitle, listCount, listGrow, refreshBtn);
  const listBox = h('div', 'nl-list');
  listBox.setAttribute('aria-live', 'polite');
  listPanel.append(listHead, listBox);

  const side = h('section', 'nl-panel');
  main.append(listPanel, side);
  root.append(head, toast, main);

  // 创建房间表单
  const createBox = h('div', 'nl-form');
  const createHead = h('div', 'nl-panel-head');
  createHead.style.margin = '0 -20px 0 -24px';
  createHead.append(h('div', 'nl-panel-title', '创建房间'));
  const nameField = h('label', 'nl-field');
  const nameInput = h('input', 'nl-in');
  nameInput.type = 'text';
  nameInput.maxLength = LIMITS.roomName;
  nameInput.placeholder = '房间名';
  nameField.append(h('span', '', '房间名'), nameInput);
  const trackField = h('label', 'nl-field');
  const trackSelect = h('select', 'nl-in');
  for (const t of tracks) {
    const opt = h('option', '', `${t.name}${t.difficulty ? ` · 难度 ${t.difficulty}` : ''}`);
    opt.value = t.id;
    trackSelect.append(opt);
  }
  trackField.append(h('span', '', '赛道'), trackSelect);
  const lapsField = h('div', 'nl-field');
  const lapsStep = h('div', 'nl-step');
  const lapsDown = h('button', '', '−');
  lapsDown.type = 'button';
  lapsDown.dataset.act = 'laps-';
  lapsDown.setAttribute('aria-label', '减少圈数');
  const lapsOut = h('output', '', '3');
  const lapsUp = h('button', '', '+');
  lapsUp.type = 'button';
  lapsUp.dataset.act = 'laps+';
  lapsUp.setAttribute('aria-label', '增加圈数');
  lapsStep.append(lapsDown, lapsOut, lapsUp);
  lapsField.append(h('span', '', '圈数'), lapsStep);
  const createHint = h('div', 'nl-hint', '联机只支持竞速模式。创建后把房间号或列表里的房间发给朋友，对方在大厅里加入即可。');
  const createBtn = h('button', 'nl-btn', '创建房间');
  createBtn.dataset.act = 'create';
  createBox.append(createHead, nameField, trackField, lapsField, createHint, createBtn);

  // 连不上时的提示
  const downBox = h('div', 'nl-down');
  const downTitle = h('b', '', '联机服务器连不上');
  const downText = h('div', '', '可能是网络问题。不影响单机游玩。');
  const downBtns = h('div', 'nl-actions');
  downBtns.style.justifyContent = 'center';
  const retryBtn = h('button', 'nl-btn', '重试');
  retryBtn.dataset.act = 'retry';
  const downLeave = h('button', 'nl-btn ghost', '返回单机');
  downLeave.dataset.act = 'leave';
  downBtns.append(retryBtn, downLeave);
  downBox.append(downTitle, downText, downBtns);

  // 房间内
  const roomBox = h('div', 'nl-room');
  const roomHead = h('div', 'nl-room-head');
  const roomHeadText = h('div', 'nl-grow');
  const roomName = h('div', 'nl-room-name', '');
  const roomMeta = h('div', 'nl-room-meta', '');
  roomHeadText.append(roomName, roomMeta);
  const leaveBtn = h('button', 'nl-btn ghost small', '离开房间');
  leaveBtn.dataset.act = 'leave-room';
  roomHead.append(roomHeadText, leaveBtn);
  const phaseBox = h('div', 'nl-phase', '');
  const slots = h('div', 'nl-slots');
  const actionsRow = h('div', 'nl-actions');
  const readyBtn = h('button', 'nl-btn', '准备');
  readyBtn.dataset.act = 'ready';
  const fillBox = h('div', 'nl-fill');
  const fillDown = h('button', '', '−');
  fillDown.type = 'button';
  fillDown.dataset.act = 'fill-';
  fillDown.setAttribute('aria-label', '减少 AI 数量');
  const fillOut = h('output', '', '0');
  const fillUp = h('button', '', '+');
  fillUp.type = 'button';
  fillUp.dataset.act = 'fill+';
  fillUp.setAttribute('aria-label', '增加 AI 数量');
  const fillStep = h('div', 'nl-step');
  fillStep.append(fillDown, fillOut, fillUp);
  fillBox.append(h('span', '', '补 AI'), fillStep);
  const actionsGrow = h('span', 'nl-grow');
  const startBtn = h('button', 'nl-btn hot', '开赛');
  startBtn.dataset.act = 'start';
  actionsRow.append(readyBtn, fillBox, actionsGrow, startBtn);
  const chatBox = h('div', 'nl-chat');
  const chatLog = h('div', 'nl-chat-log');
  chatLog.setAttribute('aria-live', 'polite');
  const chatForm = h('form', 'nl-chat-form');
  const chatInput = h('input', 'nl-in');
  chatInput.type = 'text';
  chatInput.maxLength = LIMITS.chat;
  chatInput.placeholder = '说点什么…';
  chatInput.setAttribute('aria-label', '聊天内容');
  const chatSend = h('button', 'nl-btn ghost small', '发送');
  chatSend.type = 'submit';
  chatForm.append(chatInput, chatSend);
  chatBox.append(chatLog, chatForm);
  roomBox.append(roomHead, phaseBox, slots, actionsRow, chatBox);

  side.append(createBox, downBox, roomBox);
  container.append(root);

  // ---- 渲染

  const me = (): RoomPlayer | undefined => state.players.find((p) => p.id === state.selfId);
  const isHost = (): boolean => !!state.room && state.room.hostId === state.selfId;
  const fillMax = (): number => Math.max(0, LIMITS.maxPlayers - state.players.length);

  function renderStatus(): void {
    const s = state.status;
    statusBox.dataset.s = s;
    const text =
      s === 'open' ? '已连接' : s === 'closed' ? state.detail || '联机服务器连不上' : state.detail || '正在连接服务器…';
    statusText.textContent = text;
    rttText.textContent = s === 'open' && state.rtt >= 0 ? `延迟 ${state.rtt} ms` : '';
    backBtn.textContent = s === 'closed' ? '返回单机' : '离开大厅';
    refreshBtn.disabled = s !== 'open' || refreshing;
  }

  function renderList(): void {
    const down = state.status === 'closed';
    listCount.textContent = down ? '' : `${state.rooms.length} 个房间`;
    listBox.replaceChildren();
    if (down) {
      const box = h('div', 'nl-down');
      box.append(h('b', '', '连不上联机服务器'), h('div', '', state.detail || '稍后再试，或返回单机。'));
      listBox.append(box);
      return;
    }
    if (state.status !== 'open') {
      const box = h('div', 'nl-empty');
      const spin = h('span', 'nl-spin');
      const line = h('div', '', ' 正在获取房间列表…');
      box.append(spin, line);
      listBox.append(box);
      return;
    }
    if (state.rooms.length === 0) {
      const box = h('div', 'nl-empty');
      box.append(h('b', '', '还没有房间'), h('div', '', refreshing ? '正在刷新…' : '在右边创建一个房间，别人就能加入。'));
      listBox.append(box);
      return;
    }
    for (const room of state.rooms) {
      listBox.append(roomRow(room));
    }
  }

  function roomRow(room: RoomInfo): HTMLElement {
    const row = h('div', 'nl-item');
    const chip = h('span', 'nl-chip');
    chip.style.background = tracks.find((t) => t.id === room.trackId)?.accent ?? 'var(--a)';
    const mid = h('div', '');
    const name = h('div', 'nl-item-name', room.name);
    const meta = h('div', 'nl-item-meta');
    meta.append(h('span', '', trackName(room.trackId)), h('span', '', `${room.laps} 圈`), h('span', '', '竞速'));
    mid.append(name, meta);
    const sideBox = h('div', 'nl-item-side');
    const full = room.players >= room.max;
    const tag = h('span', 'nl-tag', full ? '已满' : room.phase === 'racing' ? '比赛中' : '准备中');
    tag.dataset.k = full ? 'full' : room.phase === 'racing' ? 'race' : 'ok';
    const num = h('span', 'nl-num', String(room.players));
    num.append(h('small', '', `/${room.max}`));
    const join = h('button', 'nl-btn small', full ? '已满' : room.phase === 'racing' ? '观战' : '加入');
    join.dataset.act = 'join';
    join.dataset.room = room.id;
    join.disabled = full;
    sideBox.append(tag, num, join);
    row.append(chip, mid, sideBox);
    return row;
  }

  function renderSide(): void {
    const inRoom = state.room !== null;
    createBox.hidden = inRoom || state.status === 'closed';
    downBox.hidden = inRoom || state.status !== 'closed';
    roomBox.hidden = !inRoom;
    if (inRoom) renderRoom();
  }

  function renderRoom(): void {
    const room = state.room;
    if (!room) return;
    const racing = room.phase === 'racing';
    const mine = me();
    const host = isHost();
    const start = state.start?.roomId === room.id ? state.start : null;
    const inRace = !!start && start.players.some((p) => p.id === state.selfId);

    roomName.textContent = room.name;
    roomMeta.textContent = `${trackName(room.trackId)} · ${room.laps} 圈 · 竞速 · ${state.players.length}/${room.max} 人`;

    // 阶段提示
    phaseBox.dataset.k = racing ? 'race' : 'lobby';
    if (!racing) phaseBox.textContent = host ? '你是房主。等车手准备好后开赛。' : '准备好了就点「准备」，等房主开赛。';
    else if (!inRace) phaseBox.textContent = '比赛进行中。你在观战，下一局自动上场。';
    else phaseBox.textContent = host ? '比赛进行中。本局结束后可以再开一局。' : '比赛进行中。本局结束后回到这里准备下一局。';

    // 玩家格
    slots.replaceChildren();
    const roster = new Set(start?.players.map((p) => p.id) ?? []);
    const aiCount = racing && start ? start.fillAI : 0;
    for (let i = 0; i < LIMITS.maxPlayers; i++) {
      const p = state.players[i];
      const slot = h('div', 'nl-slot');
      const chip = h('span', 'nl-chip');
      const text = h('div', '');
      if (p) {
        slot.dataset.me = String(p.id === state.selfId);
        chip.style.background = paintOf(p.paint);
        const name = h('div', 'nl-slot-name', p.name + (p.id === state.selfId ? '（我）' : ''));
        const car = h('div', 'nl-slot-car', carName(p.carId));
        text.append(name, car);
        const tag = h('span', 'nl-tag');
        if (racing) {
          const onTrack = roster.has(p.id);
          tag.textContent = onTrack ? '比赛中' : '观战';
          tag.dataset.k = onTrack ? 'race' : '';
        } else if (p.isHost) {
          tag.textContent = '房主';
          tag.dataset.k = 'host';
        } else if (p.ready) {
          tag.textContent = '已准备';
          tag.dataset.k = 'ok';
        } else {
          tag.textContent = '未准备';
        }
        slot.append(chip, text, tag);
      } else {
        slot.dataset.empty = 'true';
        const ai = i < state.players.length + aiCount;
        text.append(h('div', 'nl-slot-name', ai ? 'AI 车手' : '空位'));
        text.append(h('div', 'nl-slot-car', ai ? '电脑补位' : '等待加入'));
        slot.append(chip, text, h('span', 'nl-tag', ai ? 'AI' : ''));
      }
      slots.append(slot);
    }

    // 操作
    readyBtn.hidden = host;
    readyBtn.textContent = mine?.ready ? '取消准备' : '准备';
    readyBtn.disabled = racing;
    fillBox.hidden = !host;
    startBtn.hidden = !host;
    if (host) {
      const max = fillMax();
      if (!fillTouched) fillAI = max;
      fillAI = Math.min(max, Math.max(0, fillAI));
      fillOut.textContent = String(fillAI);
      fillDown.disabled = fillAI <= 0;
      fillUp.disabled = fillAI >= max;
      const others = state.players.filter((p) => !p.isHost);
      const readyCount = others.filter((p) => p.ready).length;
      const allReady = others.every((p) => p.ready);
      startBtn.disabled = racing || !allReady;
      startBtn.textContent = racing ? '比赛中' : allReady ? '开赛' : `等待准备 ${readyCount}/${others.length}`;
    }
  }

  function renderChat(): void {
    const key = state.chat.length ? state.chat[state.chat.length - 1]!.seq : 0;
    if (key === renderedChat) return;
    renderedChat = key;
    const atBottom = chatLog.scrollTop + chatLog.clientHeight >= chatLog.scrollHeight - 8;
    chatLog.replaceChildren();
    if (state.chat.length === 0) {
      const p = h('p', '', '还没有人说话。');
      p.dataset.sys = 'true';
      chatLog.append(p);
    }
    for (const c of state.chat) chatLog.append(chatLine(c));
    if (atBottom) chatLog.scrollTop = chatLog.scrollHeight;
  }

  function chatLine(c: NetChat): HTMLElement {
    const p = h('p', '');
    p.append(h('b', '', c.id === state.selfId ? '我' : c.name), document.createTextNode(c.text));
    return p;
  }

  function renderNotice(): void {
    const n = state.notice;
    if (!n || n.seq === lastNoticeSeq) return;
    lastNoticeSeq = n.seq;
    toast.textContent = n.text;
    toast.dataset.kind = n.kind;
    toast.dataset.show = 'true';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.dataset.show = 'false';
    }, 3600);
  }

  function render(): void {
    renderStatus();
    renderList();
    renderSide();
    renderChat();
    renderNotice();
  }

  // ---- 操作

  /** 刷房间列表。最多每 2 秒一次；冷却期里又有人要刷就合并成冷却结束后的一次 */
  function refresh(): void {
    if (state.status !== 'open') return;
    const wait = lastRefreshAt + REFRESH_MIN_MS - performance.now();
    if (wait > 0) {
      if (!refreshTimer) {
        refreshTimer = setTimeout(() => {
          refreshTimer = 0;
          refresh();
        }, wait);
      }
      return;
    }
    lastRefreshAt = performance.now();
    refreshing = true;
    renderStatus();
    net.listRooms();
  }

  function applyProfile(): void {
    const p = profile();
    const name = nickInput.value.trim() || p.name;
    net.setProfile({ name, carId: p.carId, paint: p.paint });
  }

  function createRoom(): void {
    if (!trackSelect.value) return;
    applyProfile();
    net.createRoom({ name: nameInput.value, trackId: trackSelect.value, mode: 'speed', laps: Number(lapsOut.textContent) || 3 });
  }

  function onClick(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!target || !root.contains(target) || (target as HTMLButtonElement).disabled) return;
    switch (target.dataset.act) {
      case 'leave':
        sound('back');
        actions.leave();
        break;
      case 'refresh':
        sound('click');
        refresh();
        break;
      case 'retry':
        sound('click');
        void net.connect();
        break;
      case 'create':
        sound('click');
        createRoom();
        break;
      case 'join':
        sound('click');
        applyProfile();
        net.joinRoom(target.dataset.room ?? '');
        break;
      case 'leave-room':
        sound('back');
        net.leaveRoom();
        break;
      case 'ready':
        sound('click');
        net.setReady(!me()?.ready);
        break;
      case 'start':
        if (startBtn.disabled) {
          sound('error');
          break;
        }
        sound('start');
        net.startRace(fillAI);
        break;
      case 'laps-':
      case 'laps+': {
        sound('click');
        const cur = Number(lapsOut.textContent) || 3;
        const next = Math.min(LIMITS.laps, Math.max(1, cur + (target.dataset.act === 'laps+' ? 1 : -1)));
        lapsOut.textContent = String(next);
        break;
      }
      case 'fill-':
      case 'fill+':
        sound('click');
        fillTouched = true;
        fillAI = Math.min(fillMax(), Math.max(0, fillAI + (target.dataset.act === 'fill+' ? 1 : -1)));
        renderRoom();
        break;
      default:
        break;
    }
  }

  let hovered: HTMLElement | null = null;
  function onOver(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement).closest<HTMLElement>('.nl-btn');
    if (target === hovered || !target || (target as HTMLButtonElement).disabled) return;
    hovered = target;
    sound('hover');
  }

  function onNickChange(): void {
    const name = nickInput.value.trim();
    try {
      actions.saveName?.(name);
    } catch {
      // 存不上不影响联机
    }
    applyProfile();
  }

  function onChatSubmit(ev: Event): void {
    ev.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    net.sendEvent({ type: 'chat', text });
    chatInput.value = '';
  }

  function onState(next: NetState): void {
    const prev = state;
    state = next;
    if (next.roomsSeq !== prev.roomsSeq) refreshing = false;
    const leftRoom = prev.room !== null && next.room === null;
    const enteredRoom = prev.room === null && next.room !== null;
    if (next.selfId !== prev.selfId || next.status !== prev.status) applyProfile();
    // 进房间时名字没填的话用默认昵称
    if (next.room && !nickInput.value) nickInput.value = profile().name;
    render();
    // 连上服务器、进出房间、房间里人数或阶段变了：列表可能是旧的，刷一次
    const cameOnline = prev.status !== 'open' && next.status === 'open';
    const roomChanged =
      next.room !== null && (next.room.phase !== prev.room?.phase || next.room.players !== prev.room?.players);
    if ((cameOnline || leftRoom || enteredRoom || roomChanged) && next.status === 'open') refresh();
  }

  // ---- 启动

  const selection = (() => {
    try {
      return actions.getSelection();
    } catch {
      return { trackId: '', laps: 3 };
    }
  })();
  if (tracks.some((t) => t.id === selection.trackId)) trackSelect.value = selection.trackId;
  const defaultTrack = tracks.find((t) => t.id === trackSelect.value) ?? tracks[0];
  lapsOut.textContent = String(Math.min(LIMITS.laps, Math.max(1, selection.laps || defaultTrack?.laps || 3)));
  nickInput.value = profile().name;
  nameInput.value = '';
  createBtn.disabled = tracks.length === 0;

  root.addEventListener('click', onClick);
  root.addEventListener('mouseover', onOver);
  nickInput.addEventListener('change', onNickChange);
  chatForm.addEventListener('submit', onChatSubmit);

  const unsubscribe = session ? session.subscribe(onState) : null;
  // 不是 createNetClient 建的客户端：没有状态可订阅，只能定时看一眼连接状态
  const poll = session ? 0 : setInterval(() => (state = { ...state, status: net.status, selfId: net.selfId }), 400);
  const autoRefresh = setInterval(() => {
    if (state.status === 'open' && document.visibilityState === 'visible') refresh();
  }, 5000);

  render();
  void net.connect();
  applyProfile();

  return {
    dispose(): void {
      unsubscribe?.();
      if (poll) clearInterval(poll);
      clearInterval(autoRefresh);
      if (toastTimer) clearTimeout(toastTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
      root.removeEventListener('click', onClick);
      root.removeEventListener('mouseover', onOver);
      nickInput.removeEventListener('change', onNickChange);
      chatForm.removeEventListener('submit', onChatSubmit);
      root.remove();
    },
  };
}
