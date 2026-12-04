/**
 * 联机服务器地址。
 *   线上：wss://minimaxm4-qqspeed-ws.riba2534.cn/ws
 *   本地：页面在 localhost / 127.0.0.1 时用 ws://127.0.0.1:8787/ws（wrangler dev）
 *   覆盖：网址加 ?net=<地址>，例如 ?net=ws://127.0.0.1:9999/ws 或 ?net=127.0.0.1:9999
 */

export const ONLINE_WS = 'wss://minimaxm4-qqspeed-ws.riba2534.cn/ws';
export const LOCAL_WS = 'ws://127.0.0.1:8787/ws';

export interface NetEndpoints {
  /** WebSocket 根地址（不含 ?room=） */
  ws: string;
  /** 同一个服务器的 HTTP 根地址：/health 对时、/rooms 列房间 */
  http: string;
  /** 用的是本地开发服务器 */
  local: boolean;
}

/** WebSocket 地址换成同一个服务器的 HTTP 源（不带路径）：/health 和 /rooms 都在根上 */
function httpOf(ws: string): string {
  const u = new URL(ws);
  return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
}

function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost');
}

function defaults(hostname: string): NetEndpoints {
  const local = isLocalHost(hostname);
  const ws = local ? LOCAL_WS : ONLINE_WS;
  return { ws, http: httpOf(ws), local };
}

/** 把 ?net= 写成的东西整理成 WebSocket 地址；写坏了就退回默认地址 */
function fromOverride(raw: string, protocol: string): NetEndpoints | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `${protocol === 'https:' ? 'wss' : 'ws'}://${s}`;
  s = s.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
  if (u.pathname === '' || u.pathname === '/') u.pathname = '/ws';
  u.hash = '';
  const ws = u.toString();
  return { ws, http: httpOf(ws), local: false };
}

export function resolveNetEndpoints(
  search: string = typeof location === 'undefined' ? '' : location.search,
  hostname: string = typeof location === 'undefined' ? '' : location.hostname,
  protocol: string = typeof location === 'undefined' ? 'http:' : location.protocol,
): NetEndpoints {
  const override = new URLSearchParams(search).get('net');
  return (override ? fromOverride(override, protocol) : null) ?? defaults(hostname);
}
