# 联机房间服务器

Cloudflare Worker + Durable Object。客户端契约见 `src/net/types.ts`，报文格式见 `src/net/protocol.ts` 顶部注释。

## 本地

```bash
pnpm exec wrangler dev --port 8787        # 在本目录（worker/）下跑
node test.mjs                             # 协议冒烟测试，另开一个终端
```

`test.mjs` 用 Node 22+ 自带的 WebSocket，没有额外依赖。测别的地址：`NET_URL=https://… node test.mjs`。

## 部署（由负责人执行）

```bash
pnpm exec wrangler deploy                 # 在本目录（worker/）下跑
```

部署后在 Cloudflare 控制台给这个 Worker 绑定自定义域名 `minimaxm4-qqspeed-ws.riba2534.cn`。
没有绑定域名时，Worker 只会出现在 `*.workers.dev` 上，页面的 `src/net/config.ts` 里配的线上地址连不上。

## 结构

| 路径 | 作用 |
|---|---|
| `src/index.js` | Worker 路由（`/health`、`/rooms`、`/ws`）、`LobbyDO` 房间目录、`RoomDO` 房间 |
| `wrangler.toml` | Worker 配置和 Durable Object 绑定 |
| `test.mjs` | 协议冒烟测试 |

- 一个 `RoomDO` 实例 = 一个房间。客户端连 `/ws?room=<房间号>&cid=<本标签页的密钥>`，连上后发 `create` / `join` 报文。
  公开玩家 id 由 cid 算出：同一个 cid 断线重连后还是同一个人。
- 玩家断线后保留身份 30 秒（房主也先不移交）；未加入的连接最多 6 条，10 秒不加入就关掉。
- `LobbyDO` 是单例，SQLite 里只存房间号；列房间时逐个向房间要最新状态，房间没了就删掉。
- WebSocket 用休眠 API：没有消息时实例不占内存，状态从存储和连接附件里重建。
