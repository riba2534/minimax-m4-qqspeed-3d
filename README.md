# QQ飞车 3D · 极速漂移

浏览器里的 3D 漂移竞速游戏。玩法按 QQ 飞车的核心手感来做：漂移集气、小喷、段位喷、双喷、落地喷、撞墙喷、超级起步、氮气瓶，道具赛和多人房间都有。画面、车辆、赛道、音效和音乐全部由代码生成，没有用任何外部素材。

- 线上地址：https://minimaxm4-qqspeed.riba2534.cn
- 备用地址：https://minimaxm4-qqspeed.pages.dev
- 联机服务器：https://minimaxm4-qqspeed-ws.riba2534.cn

## 操作

| 按键 | 作用 |
|---|---|
| ↑ ↓ ← → 或 W S A D | 驾驶 |
| Shift | 漂移 |
| 空格 / Ctrl / N | 氮气（道具模式下空格是使用道具） |
| R | 复位 |
| Esc / P | 暂停 |

手柄：左摇杆转向，A / RT 油门，B / LT 刹车，RB / X 漂移，LB / Y 氮气，十字键上使用道具，Start 暂停。

手机横屏有触屏按键。

### 技巧

| 技巧 | 做法 |
|---|---|
| 漂移集气 | 按住 Shift 加方向过弯，车身甩得越开集气越快 |
| 小喷 | 漂移够久后松开漂移，立刻按一下 ↑ |
| 段位喷 | 两次漂移间隔不到半秒，第二次松开后接 ↑ |
| 双喷 | 连成一串后再漂一次、接 ↑ |
| 落地喷 | 飞坡落地的一瞬间按 ↑ |
| 撞墙喷 | 擦到护栏后立刻按 ↑ |
| 超级起步 | 倒计时结束、出发前后半秒内按一下 ↑ |

## 内容

- 模式：竞速、道具
- 难度：新手、普通、高手、大师
- 赛道：落樱大道、碧海发卡、霓虹都市、霜火峡谷
- 车辆：青鸟（C）、雷鸣（B）、玄铁（B）、流萤（A）、夜枭（A）、天枢（S），各有默认车漆和可选车漆
- 道具：追踪弹、护盾、油渍、闪电、磁铁、迷雾
- 联机：建房、加入、准备、同时开赛；房间号即房间名，不设密码

## 开发

需要 Node 22 以上和 pnpm。

```bash
pnpm install
pnpm dev                         # 开发服务器
pnpm build                       # 类型检查 + 生产构建，产物在 dist/
pnpm test                        # 模拟层单元测试
pnpm run track:check <赛道 id>   # 赛道几何检查
pnpm run sim:bot <赛道 id>       # 脚本车手跑完整场
```

调试参数：`?demo=1` 让脚本车手代打，`?autostart=1` 跳过菜单直接开赛，`?net=<地址>` 换联机服务器，`?quality=low|medium|high` 强制画质（同时关掉掉帧时的自动降档）。

联机服务器在 `worker/` 下，本地调试：

```bash
cd worker
pnpm exec wrangler dev --port 8787
node test.mjs                    # 协议冒烟测试，另开一个终端
```

## 结构

| 路径 | 作用 |
|---|---|
| `src/sim/` | 纯模拟：车辆物理、漂移与喷、道具、比赛规则、AI。固定 120 Hz 步进，不依赖渲染 |
| `src/render/` | 渲染：赛道网格、天空、车辆表现、相机、特效、后期 |
| `src/tracks/` | 四条赛道的数据和场景 |
| `src/cars/` | 六辆车的参数和程序化车模 |
| `src/audio/` | WebAudio 合成的引擎声、音效和音乐 |
| `src/ui/` | 菜单、车库、HUD、触屏按键、联机大厅 |
| `src/net/` | 联机客户端 |
| `src/app/` | 应用入口，把以上各层接起来 |
| `worker/` | 联机服务器（Cloudflare Worker + Durable Object） |

## 部署

前端是静态站，发布到 Cloudflare Pages（项目 `minimaxm4-qqspeed`）：

```bash
pnpm build
CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… CI=true \
  pnpm exec wrangler pages deploy --branch main --commit-dirty=true
```

联机服务器单独发布：

```bash
cd worker
CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… CI=true pnpm exec wrangler deploy
```

## 已知限制

- 联机时每辆车的位置由各自客户端上报，碰撞只在本地生效，两边看到的碰擦可能不同。
- 联机中途断线重连会变成观战，要等下一场。
- 音效和音乐只做过数据层面的检查（电平、时长、无削波），没有人耳确认。
- 霜火峡谷和霓虹都市的脚本车手会频繁蹭墙，AI 对这两条赛道的表现不如另外两条。
