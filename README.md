<p align="center">
  <img src="public/favicon.svg" alt="QQ飞车 3D Logo" width="96" />
</p>

<h1 align="center">QQ飞车 3D</h1>

<p align="center">
  <strong>浏览器里的 3D 漂移竞速：漂移集气、小喷、氮气、道具赛、联机房间</strong>
  <br />
  玩法按 QQ 飞车的核心手感来做。画面、车辆、赛道、音效和音乐全部由代码生成，没有用任何外部素材。
</p>

<p align="center">
  <strong>这是一个测试仓库，由一句提示词生成，用来测试 MiniMax M4 的性能表现。</strong>
</p>

<p align="center">
  <a href="https://minimaxm4-qqspeed.riba2534.cn"><img src="https://img.shields.io/badge/在线试玩-minimaxm4--qqspeed.riba2534.cn-27d7ff?style=for-the-badge" alt="在线试玩" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22+" /></a>
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <a href="https://threejs.org/"><img src="https://img.shields.io/badge/Three.js-r187-000000?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js r187" /></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 8" /></a>
  <a href="https://developers.cloudflare.com/pages/"><img src="https://img.shields.io/badge/Cloudflare-Pages%20%2B%20Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Pages + Workers" /></a>
  <a href="https://github.com/riba2534/minimax-m4-qqspeed-3d/stargazers"><img src="https://img.shields.io/github/stars/riba2534/minimax-m4-qqspeed-3d?style=for-the-badge&color=f5a623" alt="GitHub Stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0F766E?style=for-the-badge" alt="MIT License" /></a>
</p>

<p align="center">
  <a href="#qq飞车-3d-是什么">介绍</a> ·
  <a href="#功能总览">功能</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#操作">操作</a> ·
  <a href="#联机怎么玩">联机</a> ·
  <a href="#工作原理">工作原理</a> ·
  <a href="#自己部署">部署</a> ·
  <a href="#开发与测试">开发</a> ·
  <a href="#常见问题">常见问题</a>
</p>

<p align="center">
  <img src="docs/images/hero.jpg" alt="霓虹都市的比赛画面：追尾视角，赛车在霓虹街道上行驶，HUD 显示名次、圈数、计时、小地图和时速表" width="880" />
</p>

---

## QQ飞车 3D 是什么

QQ 飞车好玩的地方在一套循环：漂移过弯时集气，松开漂移接一个小喷提速，气满了放氮气。它对出弯时机要求得很具体：漂移够久才有小喷，两次漂移间隔不到半秒能接段位喷，飞坡落地和擦到护栏的瞬间也各有对应的喷法。

这个项目把这套手感搬进了浏览器，用 Three.js 渲染，用 TypeScript 写模拟和界面：

1. **单机**：四条赛道、六辆车、竞速和道具两种模式、四档 AI 难度，你和五个 AI 同场。
2. **联机**：建房、加入、准备、同时开赛，最多六个人，可以由 AI 补位；中途加入的人先观战。
3. **全程序化素材**：车模、赛道、贴图、音效、音乐都由代码在运行时生成，游戏不加载任何图片、模型或音频文件。

非官方项目，和腾讯无关，没有使用原版的任何素材；赛道、车辆和名字都是原创的。

**这个仓库的主要目的不是做一款赛车游戏，而是测试 MiniMax M4 的性能表现。** 整个仓库由一句提示词生成，游戏是这次测试的题目。

### 和 QQ 飞车相比

| | QQ 飞车（端游） | QQ飞车 3D |
|---|---|---|
| 漂移集气、小喷、段位喷、双喷、落地喷、撞墙喷、超级起步 | 有 | 有 |
| 氮气瓶 | 有 | 有 |
| 道具赛 | 多种道具 | 六种：追踪弹、护盾、油渍、闪电、磁铁、迷雾 |
| 联机 | 房间、频道、车队 | 房间，最多 6 人，AI 补位，中途加入观战 |
| 赛道 | 数十条 | 四条原创赛道 |
| 车辆 | 数十辆，有商城和改装 | 六辆原创车，五项数值各不相同 |
| 账号、商城、社交 | 有 | 没有 |
| 平台 | Windows 客户端 | 浏览器，键盘、手柄、触屏都能玩 |

## 功能总览

| 功能 | 说明 |
|---|---|
| **赛道** | 落樱大道（2.0 km）、碧海发卡（2.3 km）、霓虹都市（2.8 km）、霜火峡谷（3.1 km）。每条有独立的主题场景：樱花与河、落日海岸、霓虹夜景与高架、极光冰洞与熔岩峡谷 |
| **车辆** | 青鸟（C）、雷鸣（B）、玄铁（B）、流萤（A）、夜枭（A）、天枢（S）。极速、加速、操控、氮气、漂移五项数值各不相同，每辆六种车漆 |
| **技巧** | 漂移集气、小喷、段位喷、双喷、落地喷、撞墙喷、超级起步、氮气瓶 |
| **模式** | 竞速、道具。道具赛有追踪弹、护盾、油渍、闪电、磁铁、迷雾 |
| **AI** | 新手、普通、高手、大师四档；联机时由房主决定补几个 AI |
| **联机** | 建房、加入、准备、同时开赛；中途加入观战；断线 30 秒内重连还是同一个人 |
| **操作** | 键盘、手柄、手机横屏触屏按键 |
| **画质** | 低、中、高三档；帧率持续偏低时自动降一档 |
| **声音** | 引擎声、音效、菜单和赛道音乐都由 WebAudio 实时合成 |
| **素材** | 全部由代码生成，仓库里的图片只有 README 用的截图 |

### 界面预览

<p align="center">
  <img src="docs/images/menu.jpg" alt="主菜单：模式、难度、圈数、赛道选择、车辆数据和 3D 展台" width="49%" />
  <img src="docs/images/garage.jpg" alt="车库：车辆 3D 展台、五项数值和车漆选择" width="49%" />
  <br />
  <sub>主菜单和车库</sub>
</p>

<p align="center">
  <img src="docs/images/sakura-avenue.jpg" alt="落樱大道：樱花树下的赛道" width="49%" />
  <img src="docs/images/seaside-hairpin.jpg" alt="碧海发卡：落日下的海岸公路" width="49%" />
  <br />
  <img src="docs/images/neon-city.jpg" alt="霓虹都市：夜间的霓虹街道和高架" width="49%" />
  <img src="docs/images/frostfire-canyon.jpg" alt="霜火峡谷：极光下的冰洞和熔岩" width="49%" />
  <br />
  <sub>四条赛道：落樱大道、碧海发卡、霓虹都市、霜火峡谷</sub>
</p>

<p align="center">
  <img src="docs/images/lobby.jpg" alt="联机大厅：房间列表和房间成员" width="49%" />
  <img src="docs/images/spectate.jpg" alt="观战：左上角显示跟车对象，隐藏时速表和按键" width="49%" />
  <br />
  <sub>联机大厅和观战</sub>
</p>

<p align="center">
  <img src="docs/images/results.jpg" alt="成绩界面：名次、用时和最快圈" width="49%" />
  <img src="docs/images/mobile.jpg" alt="手机横屏：触屏按键" width="49%" />
  <br />
  <sub>成绩界面和手机横屏</sub>
</p>

## 快速开始

需要 Node 22 以上和 pnpm。

```bash
pnpm install
pnpm dev
```

打开 <http://localhost:5173>，选赛道和车，点「开始比赛」。

联机要另起一个联机服务器：

```bash
cd worker
pnpm exec wrangler dev --port 8787
```

页面在 `localhost` 上会自动连本机的 `8787` 端口，不用改配置。

## 操作

| 按键 | 作用 |
|---|---|
| ↑ ↓ ← → 或 W S A D | 驾驶 |
| Shift | 漂移 |
| 空格 / Ctrl / N | 氮气（道具模式下空格是使用道具） |
| R | 复位 |
| Esc / P | 暂停 |

手柄：左摇杆转向，A / RT 油门，B / LT 刹车，RB / X 漂移，LB / Y 氮气，十字键上使用道具，Start 暂停。手机横屏有触屏按键。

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

## 联机怎么玩

1. 点主菜单的「联机对战」进大厅。
2. 在右边填房间名、选赛道和圈数，点「创建房间」。创建后把房间号或列表里的房间发给朋友。
3. 其他人进大厅，在房间列表里点「加入」。
4. 准备好的人点「准备」，房主可以调补几个 AI。
5. 房主点「开赛」，所有人按同一个服务器时刻出发。

联机时不能暂停：暂停会让自己的车冻在赛道上，别人照样在跑。要离开就点右上角的「退出」，连点两下确认。

## 工作原理

**模拟和渲染分开。** `src/sim/` 是纯模拟：车辆物理、漂移与喷、道具、比赛规则和 AI，固定 120 Hz 步进，不依赖渲染，所以单元测试可以直接跑整场比赛。`src/render/` 和 `src/app/` 负责把模拟结果画出来。

**服务器不模拟车辆。** 联机服务器是 Cloudflare Worker 加 Durable Object：一个 `RoomDO` 实例对应一个房间，管名单、准备状态和开赛时刻；`LobbyDO` 是房间目录。客户端每 20 Hz 上报自己的位姿，服务器转发给同房间的其他人；AI 由各客户端用同一个随机种子自己跑。服务器把所有人的开赛时刻对齐到同一个时间戳，并在所有人都完赛后结束这一局。

**玩家身份由本标签页的随机密钥决定。** 密钥存在 sessionStorage 里，服务器用它的 SHA-256 前 16 位当公开 id。断线重连后还是同一个人；复制标签页时新页面会换一个新密钥，两个页面可以同处一室。

## 自己部署

前端是静态站，发布到 Cloudflare Pages：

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

部署到自己的域名时要改两处：

- `src/net/config.ts` 里的 `ONLINE_WS`：你的 Worker 域名。
- `worker/src/index.js` 里的 `ALLOWED_ORIGINS`：允许跨域访问的页面来源。

## 开发与测试

```bash
pnpm install
pnpm dev                         # 开发服务器
pnpm build                       # 类型检查 + 生产构建，产物在 dist/
pnpm test                        # 模拟层单元测试
pnpm run track:check <赛道 id>   # 赛道几何检查
pnpm run sim:bot <赛道 id>       # 脚本车手跑完整场
```

联机服务器的协议测试要另起一个 `wrangler dev --port 8787`，再在 `worker/` 下跑 `node test.mjs`。

调试参数：`?demo=1` 让脚本车手代打，`?autostart=1` 跳过菜单直接开赛，`?net=<地址>` 换联机服务器，`?quality=low|medium|high` 强制画质。

```
src/
├── sim/        # 纯模拟：车辆物理、漂移与喷、道具、比赛规则、AI
├── render/     # 渲染：赛道网格、天空、车辆表现、相机、特效、后期
├── tracks/     # 四条赛道的数据和场景
├── cars/       # 六辆车的参数和程序化车模
├── audio/      # WebAudio 合成的引擎声、音效和音乐
├── ui/         # 菜单、车库、HUD、触屏按键、联机大厅
├── net/        # 联机客户端
└── app/        # 应用入口，把以上各层接起来
worker/         # 联机服务器（Cloudflare Worker + Durable Object）
scripts/        # 冒烟测试、截图、赛道检查、脚本车手、README 截图
```

README 里的截图用 `scripts/readme-shots.mjs` 生成，用法见文件头。

## 常见问题

**需要联网吗？** 单机不用。联机要连联机服务器；在线试玩地址的联机服务器已经部署好。

**为什么联机不能暂停？** 联机时每辆车由自己的客户端模拟，暂停只冻住自己这一台。右上角的「退出」可以离开比赛。

**断线了会怎样？** 客户端会自动重连五次（约 18 秒）。服务器在 30 秒内保留你的身份，回来后还是同一个人、还在比赛名单里；重连不上就提示「比赛已转为本机进行」，比赛接着跑。

**中途加入会怎样？** 比赛已经开始时加入的人先观战，镜头跟着第一名，这一局结束后回房间准备下一局。

**手机能玩吗？** 能，横屏有触屏按键。触屏设备默认从低画质起步。

**为什么仓库里没有美术和音频资源？** 游戏运行时不需要它们：车模、赛道、贴图由代码生成，音效和音乐由 WebAudio 实时合成。这样仓库很小，改一处代码就能改到画面和声音。

**可以改成自己的游戏吗？** 可以，代码是 MIT 许可。QQ 飞车是腾讯的注册商标，本项目和腾讯无关。

## 已知限制

- 联机时每辆车的位置由各自客户端上报，碰撞只在本地生效，两边看到的碰擦可能不同。
- 音效和音乐只做过数据层面的检查（电平、时长、无削波），没有人耳确认。
- 霜火峡谷和霓虹都市的脚本车手会频繁蹭墙，AI 在这两条赛道上的表现不如另外两条。

## License

[MIT License](LICENSE) © 2026-present [riba2534](https://github.com/riba2534)
