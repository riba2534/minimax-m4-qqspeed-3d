/**
 * 比赛 HUD 与触屏按键的样式。
 * 约定：HUD 根节点 pointer-events: none，只有按钮接收事件；
 * 每帧会变的元素（时速针、名牌、集气条）只改 transform / opacity。
 */
export const HUD_CSS = `
.qq-hud {
  position: absolute;
  inset: 0;
  display: none;
  pointer-events: none;
  --g: calc(var(--u) * 1.3);
  --t: clamp(60px, 19cqh, 104px);
  --tm: clamp(10px, 3.2cqh, 30px);
  --shadow: 0 calc(var(--u) * 1) calc(var(--u) * 3) rgba(0, 0, 0, 0.85), 0 0 calc(var(--u) * 10) rgba(0, 0, 0, 0.55);
}
.qq-hud.qq-on { display: block; }
.qq-hud.qq-touch { --g: calc(var(--u) * 0.9); }

/* ---------------------------------------------------------------- 全屏效果层 */
.qq-fx { position: absolute; inset: 0; opacity: 0; transition: opacity 0.22s var(--ease-out); }
.qq-fx-stun { background: radial-gradient(ellipse at 50% 56%, transparent 28%, rgba(128, 64, 255, 0.55) 100%); }
.qq-fx-wrong { background: radial-gradient(ellipse at 50% 50%, transparent 42%, rgba(255, 30, 64, 0.6) 100%); }
.qq-fx-nitro { background: radial-gradient(ellipse at 50% 56%, transparent 52%, rgba(255, 150, 40, 0.4) 100%); }
.qq-fx-boost { background: radial-gradient(ellipse at 50% 56%, transparent 60%, rgba(var(--cyan-rgb), 0.3) 100%); }
.qq-fx-flash { background: radial-gradient(ellipse at 50% 50%, rgba(255, 255, 255, 0.2), rgba(255, 120, 180, 0.75)); transition: none; }
/* 迷雾：盖住 3D 画面、露出 HUD 控件。中间留一点通透，漂移时还能看到自己的车 */
.qq-fx-fog {
  overflow: hidden;
  transition: opacity 0.45s var(--ease-out);
  background: radial-gradient(ellipse at 50% 56%, rgba(214, 222, 234, 0.5) 0%, rgba(200, 210, 224, 0.82) 55%, rgba(182, 193, 210, 0.95) 100%);
  -webkit-backdrop-filter: blur(calc(var(--u) * 7));
  backdrop-filter: blur(calc(var(--u) * 7));
}
.qq-fx-fog::before, .qq-fx-fog::after {
  content: '';
  position: absolute;
  top: -10%;
  bottom: -10%;
  left: -40%;
  right: -40%;
  background:
    radial-gradient(ellipse 26% 40% at 18% 38%, rgba(246, 249, 253, 0.85), transparent 100%),
    radial-gradient(ellipse 30% 34% at 58% 64%, rgba(236, 241, 248, 0.8), transparent 100%),
    radial-gradient(ellipse 24% 30% at 84% 30%, rgba(246, 249, 253, 0.75), transparent 100%);
  animation: qq-fog 5.5s var(--ease-in-out) infinite alternate;
  will-change: transform;
}
.qq-fx-fog::after {
  background:
    radial-gradient(ellipse 30% 30% at 30% 70%, rgba(240, 244, 250, 0.75), transparent 100%),
    radial-gradient(ellipse 28% 38% at 72% 42%, rgba(246, 249, 253, 0.8), transparent 100%);
  animation-duration: 8s;
  animation-direction: alternate-reverse;
}
@keyframes qq-fog { from { transform: translateX(-7%); } to { transform: translateX(7%); } }
/* 电击：屏幕边缘的电光闪烁 + 两侧的闪电 */
.qq-fx-shock { background: radial-gradient(ellipse at 50% 50%, transparent 46%, rgba(110, 200, 255, 0.5) 80%, rgba(255, 240, 120, 0.8) 100%); }
.qq-hud.qq-shocked .qq-fx-shock { animation: qq-zap 0.28s steps(1, end) infinite; }
@keyframes qq-zap { 0% { opacity: 1; } 25% { opacity: 0.3; } 50% { opacity: 0.85; } 75% { opacity: 0.12; } 100% { opacity: 1; } }
.qq-zap { position: absolute; top: 26%; width: calc(var(--u) * 92); height: calc(var(--u) * 92); opacity: 0; }
.qq-zap-l { left: 13%; top: 32%; }
.qq-zap-r { right: 8%; top: 28%; }
.qq-hud.qq-shocked .qq-zap { animation: qq-zap-bolt 0.5s steps(1, end) infinite; }
.qq-hud.qq-shocked .qq-zap-r { animation-delay: -0.23s; }
@keyframes qq-zap-bolt {
  0% { opacity: 1; transform: scale(1) rotate(-8deg); }
  30% { opacity: 0; }
  55% { opacity: 0.9; transform: scale(1.18) rotate(6deg); }
  80% { opacity: 0; }
  100% { opacity: 1; transform: scale(1) rotate(-8deg); }
}
.qq-hud.qq-stunned .qq-fx-stun,
.qq-hud.qq-wrongway .qq-fx-wrong,
.qq-hud.qq-fogged .qq-fx-fog,
.qq-hud.qq-nitro-on .qq-fx-nitro,
.qq-hud.qq-boost-on .qq-fx-boost { opacity: 1; }
.qq-hud.qq-nitro-on .qq-fx-nitro { animation: qq-pulse 0.5s var(--ease-in-out) infinite alternate; }
@keyframes qq-pulse { from { opacity: 0.55; } to { opacity: 1; } }

/* 眩晕时绕着车转的星星：外层压扁成椭圆轨道，星星自己反向旋转并拉回原形，全程 2D 变换 */
.qq-stars { position: absolute; left: 50%; top: 56%; width: 0; height: 0; opacity: 0; transition: opacity 0.18s; transform: scaleY(0.36); }
.qq-hud.qq-stunned .qq-stars { opacity: 1; }
.qq-stars i { position: absolute; left: calc(var(--u) * -16); top: calc(var(--u) * -16); width: calc(var(--u) * 32); height: calc(var(--u) * 32); color: #ffe066; animation: qq-orbit 0.95s linear infinite; animation-delay: calc(var(--i) * -0.3167s); }
.qq-stars i > b { display: block; width: 100%; height: 100%; animation: qq-orbit-undo 0.95s linear infinite; animation-delay: inherit; }
@keyframes qq-orbit { from { transform: rotate(0deg) translateX(calc(var(--u) * 124)); } to { transform: rotate(360deg) translateX(calc(var(--u) * 124)); } }
@keyframes qq-orbit-undo { from { transform: rotate(0deg) scaleY(2.7778); } to { transform: rotate(-360deg) scaleY(2.7778); } }

/* ---------------------------------------------------------------- 其它车头顶的名牌 */
.qq-tags { position: absolute; inset: 0; overflow: hidden; }
.qq-tag {
  position: absolute;
  left: 0;
  top: 0;
  isolation: isolate;
  display: flex;
  align-items: center;
  gap: 0.45em;
  padding: calc(var(--u) * 2) calc(var(--u) * 12) calc(var(--u) * 2) calc(var(--u) * 8);
  font-size: var(--fs-sm);
  font-weight: 800;
  white-space: nowrap;
  opacity: 0;
  will-change: transform, opacity;
}
.qq-tag::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: rgba(6, 10, 24, 0.74); border: 1px solid rgba(255, 255, 255, 0.2); }
.qq-tag::after { content: ''; position: absolute; left: 50%; bottom: calc(var(--u) * -6); margin-left: calc(var(--u) * -5); border: calc(var(--u) * 5) solid transparent; border-top-color: rgba(6, 10, 24, 0.74); border-bottom: 0; }
.qq-tag b { font-family: var(--num); font-style: italic; font-weight: 900; color: var(--c, #fff); }
.qq-tag i { width: 0.5em; height: 0.9em; transform: skewX(-14deg); background: var(--c, #fff); }

/* ---------------------------------------------------------------- 左上：名次 / 圈数 */
.qq-tl { position: absolute; left: calc(var(--u) * 26); top: calc(var(--u) * 20); display: flex; gap: calc(var(--u) * 14); }
.qq-hud-box { position: relative; isolation: isolate; padding: calc(var(--u) * 5) calc(var(--u) * 24) calc(var(--u) * 7) calc(var(--u) * 20); }
.qq-hud-box::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-10deg);
  background: linear-gradient(135deg, rgba(10, 18, 42, 0.84), rgba(6, 10, 24, 0.62));
  border: 1px solid rgba(150, 185, 255, 0.22);
  border-left: calc(var(--u) * 3) solid var(--cyan);
}
.qq-hud-label { display: block; font-size: var(--fs-xs); font-weight: 800; font-style: italic; letter-spacing: 0.3em; color: var(--dim); white-space: nowrap; }
.qq-rank-no, .qq-lap-no { display: flex; align-items: baseline; line-height: 1; white-space: nowrap; }
.qq-rank-no b, .qq-lap-no b { font-weight: 900; font-style: italic; transform-origin: 30% 60%; }
.qq-rank-no b { font-size: calc(var(--u) * 58); }
.qq-lap-no b { font-size: calc(var(--u) * 46); }
.qq-rank-no i, .qq-lap-no i { margin-left: 0.12em; font-size: calc(var(--u) * 22); font-weight: 800; font-style: italic; color: var(--dim); }
.qq-rank[data-rank="1"] b { color: #ffc233; text-shadow: 0 0 calc(var(--u) * 18) rgba(255, 194, 51, 0.65); }
.qq-rank[data-rank="2"] b { color: #d9e3f2; text-shadow: 0 0 calc(var(--u) * 16) rgba(217, 227, 242, 0.5); }
.qq-rank[data-rank="3"] b { color: #f0a066; text-shadow: 0 0 calc(var(--u) * 16) rgba(240, 160, 102, 0.55); }
.qq-rank.qq-pop b { animation: qq-num-pop 0.42s var(--ease-overshoot); }
@keyframes qq-num-pop { from { transform: scale(1.8); } to { transform: none; } }

/* ---------------------------------------------------------------- 小地图 */
.qq-map { position: absolute; left: calc(var(--u) * 26); top: calc(var(--u) * 114); width: calc(var(--u) * 176); height: calc(var(--u) * 176); }
.qq-map::before { content: ''; position: absolute; inset: 5% 3%; transform: skewX(-6deg); background: radial-gradient(closest-side, rgba(8, 14, 32, 0.72), rgba(8, 14, 32, 0.4)); border: 1px solid rgba(150, 185, 255, 0.16); }
.qq-map canvas { position: absolute; inset: 0; width: 100%; height: 100%; }

/* ---------------------------------------------------------------- 顶部中央：计时 */
.qq-timer { position: absolute; left: 50%; top: calc(var(--u) * 12); transform: translateX(-50%); isolation: isolate; display: flex; flex-direction: column; align-items: center; padding: calc(var(--u) * 4) calc(var(--u) * 44) calc(var(--u) * 8); }
.qq-timer::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(180deg, rgba(6, 10, 24, 0.78), rgba(6, 10, 24, 0.46)); border-bottom: calc(var(--u) * 2) solid var(--cyan); box-shadow: 0 0 calc(var(--u) * 22) rgba(var(--cyan-rgb), 0.25); }
.qq-time { font-size: calc(var(--u) * 46); font-weight: 900; font-style: italic; line-height: 1.05; letter-spacing: 0.02em; text-shadow: 0 calc(var(--u) * 2) 0 rgba(0, 0, 0, 0.6), 0 0 calc(var(--u) * 18) rgba(var(--cyan-rgb), 0.6); }
.qq-times { display: flex; gap: calc(var(--u) * 20); font-size: var(--fs-sm); font-weight: 700; color: var(--dim); white-space: nowrap; }
.qq-times b { margin-left: 0.35em; font-weight: 800; color: var(--text); }
.qq-wrong {
  display: none;
  align-items: center;
  gap: 0.5em;
  margin-top: calc(var(--u) * 10);
  padding: calc(var(--u) * 5) calc(var(--u) * 28);
  font-size: calc(var(--u) * 26);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.3em;
  color: #fff;
  white-space: nowrap;
  background: linear-gradient(100deg, #ff1e40, #ff6a3c);
  transform: skewX(-12deg);
  box-shadow: 0 0 calc(var(--u) * 26) rgba(255, 30, 64, 0.8);
}
.qq-wrong > * { transform: skewX(12deg); }
.qq-wrong .qq-ico { width: 1.1em; height: 1.1em; }
.qq-wrong.qq-on { display: flex; animation: qq-blink 0.5s steps(1, end) infinite; }
@keyframes qq-blink { 0% { opacity: 1; } 50% { opacity: 0.35; } 100% { opacity: 1; } }

/* ---------------------------------------------------------------- 右上：暂停 / 复位 / 帧率 */
.qq-tr { position: absolute; right: calc(var(--u) * 22); top: calc(var(--u) * 18); display: flex; align-items: flex-start; gap: calc(var(--u) * 10); }
.qq-pause-btn, .qq-reset-btn {
  pointer-events: auto;
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  width: calc(var(--u) * 48);
  height: calc(var(--u) * 42);
  color: #fff;
  transition: transform 0.12s var(--ease-out), color 0.15s;
}
.qq-pause-btn::before, .qq-reset-btn::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(180deg, rgba(42, 62, 112, 0.85), rgba(12, 20, 44, 0.8)); border: 1px solid rgba(150, 185, 255, 0.4); transition: border-color 0.15s; }
.qq-pause-btn:hover, .qq-reset-btn:hover { color: var(--cyan); }
.qq-pause-btn:hover::before, .qq-reset-btn:hover::before { border-color: var(--cyan); }
.qq-pause-btn:active, .qq-reset-btn:active { transform: scale(0.92); }
.qq-pause-btn .qq-ico, .qq-reset-btn .qq-ico { width: 52%; height: 52%; }
.qq-reset-btn { display: none; }
.qq-hud.qq-touch .qq-reset-btn { display: grid; }
/* 联机比赛不能暂停：右上角多一个「退出」，点两下才生效 */
.qq-quit-btn {
  display: none;
  pointer-events: auto;
  position: relative;
  isolation: isolate;
  place-items: center;
  height: calc(var(--u) * 42);
  padding: 0 calc(var(--u) * 16);
  color: #ffd0d6;
  font-size: var(--fs-sm);
  font-weight: 800;
  letter-spacing: 0.08em;
  white-space: nowrap;
  cursor: pointer;
  transition: transform 0.12s var(--ease-out), color 0.15s;
}
.qq-quit-btn::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(180deg, rgba(112, 42, 58, 0.85), rgba(44, 12, 24, 0.8)); border: 1px solid rgba(255, 150, 170, 0.45); transition: border-color 0.15s, background 0.15s; }
.qq-quit-btn:hover { color: #fff; }
.qq-quit-btn:hover::before { border-color: #ff8fa3; }
.qq-quit-btn:active { transform: scale(0.92); }
.qq-quit-btn.armed { color: #fff; }
.qq-quit-btn.armed::before { background: linear-gradient(180deg, rgba(255, 77, 94, 0.92), rgba(170, 24, 48, 0.88)); border-color: #ffd0d6; }
.qq-hud.qq-online .qq-quit-btn { display: grid; }
.qq-hud.qq-touch .qq-quit-btn { height: calc(var(--t) * 0.64); padding: 0 calc(var(--t) * 0.22); }
.qq-hud.qq-touch .qq-pause-btn, .qq-hud.qq-touch .qq-reset-btn { width: calc(var(--t) * 0.64); height: calc(var(--t) * 0.64); }
.qq-fps { display: none; position: absolute; right: 0; top: calc(100% + var(--u) * 6); font-size: var(--fs-xs); font-weight: 700; color: #b8ffcf; white-space: nowrap; text-shadow: var(--shadow); }
.qq-fps.qq-on { display: block; }

/* ---------------------------------------------------------------- 屏幕中央：倒计时 / 飘字 / 横幅 */
.qq-count {
  position: absolute;
  left: 50%;
  top: 40%;
  transform: translate(-50%, -50%);
  font-family: var(--num);
  font-size: calc(var(--u) * 230);
  font-weight: 900;
  font-style: italic;
  line-height: 1;
  color: #fff;
  text-shadow: 0 0 calc(var(--u) * 44) rgba(var(--cyan-rgb), 0.95), 0 calc(var(--u) * 6) 0 rgba(0, 0, 0, 0.5);
  opacity: 0;
  will-change: transform, opacity;
}
.qq-count.qq-go { font-family: var(--font); font-size: calc(var(--u) * 150); letter-spacing: 0.1em; color: #ffe066; text-shadow: 0 0 calc(var(--u) * 44) rgba(255, 160, 40, 0.95), 0 calc(var(--u) * 6) 0 rgba(0, 0, 0, 0.5); }
.qq-count.qq-run { animation: qq-count 0.95s var(--ease-out) both; }
@keyframes qq-count {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(2.5); }
  16% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  70% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(0.8); }
}
.qq-float {
  position: absolute;
  left: 50%;
  /* --row：叠在还没消失的飘字下面时往下让出的距离（设计稿像素），由 JS 按上面几条的高度算 */
  top: calc(33% + var(--row, 0) * var(--u));
  transform: translate(-50%, -50%);
  font-size: calc(var(--u) * 60);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.14em;
  line-height: 1;
  white-space: nowrap;
  color: var(--fc, #fff);
  text-shadow: 0 calc(var(--u) * 3) 0 rgba(0, 0, 0, 0.6), 0 0 calc(var(--u) * 28) var(--fg, rgba(var(--cyan-rgb), 0.95));
  opacity: 0;
  will-change: transform, opacity;
}
.qq-float.qq-sm { font-size: calc(var(--u) * 40); }
.qq-float.qq-lg { font-size: calc(var(--u) * 78); }
.qq-banner {
  position: absolute;
  left: 50%;
  top: calc(var(--u) * 124);
  isolation: isolate;
  display: flex;
  align-items: baseline;
  gap: 0.9em;
  padding: calc(var(--u) * 8) calc(var(--u) * 36);
  white-space: nowrap;
  opacity: 0;
  will-change: transform, opacity;
}
.qq-banner::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-14deg); background: linear-gradient(100deg, rgba(6, 10, 24, 0.9), rgba(16, 40, 96, 0.85)); border: 1px solid rgba(var(--cyan-rgb), 0.7); box-shadow: 0 0 calc(var(--u) * 24) rgba(var(--cyan-rgb), 0.4); }
.qq-banner b { font-size: calc(var(--u) * 32); font-weight: 900; font-style: italic; letter-spacing: 0.16em; }
.qq-banner span { font-family: var(--num); font-size: calc(var(--u) * 24); font-weight: 800; font-variant-numeric: tabular-nums; color: #9fefff; }
.qq-banner.qq-best::before { border-color: var(--amber); box-shadow: 0 0 calc(var(--u) * 24) rgba(255, 194, 51, 0.5); }
.qq-banner.qq-best b { color: #ffe066; }
.qq-finish {
  position: absolute;
  left: 0;
  right: 0;
  top: 30%;
  display: none;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--u) * 4);
  padding: calc(var(--u) * 16) 0 calc(var(--u) * 20);
  isolation: isolate;
  text-shadow: 0 calc(var(--u) * 3) 0 rgba(0, 0, 0, 0.55);
}
.qq-finish::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewY(-2.4deg); background: linear-gradient(90deg, transparent, rgba(6, 10, 24, 0.86) 22%, rgba(16, 40, 96, 0.86) 50%, rgba(6, 10, 24, 0.86) 78%, transparent); border-top: calc(var(--u) * 2) solid var(--cyan); border-bottom: calc(var(--u) * 2) solid var(--cyan); }
.qq-finish.qq-on { display: flex; animation: qq-finish 0.5s var(--ease-out-strong) both; }
@keyframes qq-finish { from { opacity: 0; transform: scaleY(0.2); } to { opacity: 1; transform: none; } }
.qq-finish small { font-size: var(--fs-lg); font-weight: 900; font-style: italic; letter-spacing: 0.6em; margin-right: -0.6em; color: var(--cyan); }
.qq-finish b { font-size: calc(var(--u) * 84); font-weight: 900; font-style: italic; letter-spacing: 0.12em; line-height: 1.1; color: #ffe066; text-shadow: 0 calc(var(--u) * 4) 0 rgba(0, 0, 0, 0.55), 0 0 calc(var(--u) * 34) rgba(255, 170, 40, 0.85); }
.qq-finish span { font-family: var(--num); font-size: calc(var(--u) * 30); font-weight: 800; font-variant-numeric: tabular-nums; }

/* ---------------------------------------------------------------- 左侧：道具提示 */
.qq-toasts { position: absolute; left: calc(var(--u) * 26); top: calc(var(--u) * 306); display: flex; flex-direction: column; align-items: flex-start; gap: calc(var(--u) * 6); }
.qq-toast { position: relative; isolation: isolate; display: flex; align-items: center; gap: 0.6em; padding: calc(var(--u) * 5) calc(var(--u) * 20) calc(var(--u) * 5) calc(var(--u) * 12); font-size: var(--fs-md); font-weight: 800; white-space: nowrap; opacity: 0; will-change: transform, opacity; }
.qq-toast::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: rgba(6, 10, 24, 0.82); border: 1px solid rgba(150, 185, 255, 0.26); border-left: calc(var(--u) * 3) solid var(--amber); }
.qq-toast.qq-bad::before { border-left-color: var(--pink); }
.qq-toast.qq-good::before { border-left-color: var(--green); }
.qq-toast .qq-ico { width: 1.7em; height: 1.7em; }

/* ---------------------------------------------------------------- 左下：道具槽 */
.qq-item { position: absolute; left: calc(var(--u) * 30); bottom: calc(var(--u) * 26); display: flex; flex-direction: column; align-items: center; gap: calc(var(--u) * 6); }
.qq-item-box { position: relative; isolation: isolate; display: grid; place-items: center; width: calc(var(--u) * 98); height: calc(var(--u) * 98); }
.qq-item-box::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-10deg); background: linear-gradient(135deg, rgba(12, 20, 44, 0.86), rgba(6, 10, 24, 0.7)); border: calc(var(--u) * 2) solid rgba(150, 185, 255, 0.3); transition: border-color 0.2s, box-shadow 0.2s; }
.qq-item-ico { width: 74%; height: 74%; color: rgba(255, 255, 255, 0.5); opacity: 0.45; transform: scale(0.78); transition: opacity 0.2s, transform 0.26s var(--ease-overshoot); }
.qq-item.has .qq-item-ico { opacity: 1; transform: none; }
.qq-item.has .qq-item-box::before { border-color: var(--amber); box-shadow: 0 0 calc(var(--u) * 26) rgba(255, 194, 51, 0.55), inset 0 0 calc(var(--u) * 22) rgba(255, 194, 51, 0.2); }
.qq-item.qq-pop .qq-item-box { animation: qq-num-pop 0.36s var(--ease-overshoot); }
.qq-item-name { font-size: var(--fs-sm); font-weight: 800; letter-spacing: 0.24em; margin-right: -0.24em; color: var(--dim); text-shadow: var(--shadow); white-space: nowrap; }
.qq-item.has .qq-item-name { color: #ffe9a8; }
.qq-item-key { font-family: var(--num); font-size: var(--fs-xs); font-weight: 800; color: var(--dim); text-shadow: var(--shadow); }
.qq-hud:not(.qq-item-mode) .qq-item, .qq-hud.qq-touch .qq-item { display: none; }

/* ---------------------------------------------------------------- 时速表 + 氮气 */
.qq-gauge { position: absolute; right: calc(var(--u) * 26); bottom: calc(var(--u) * 18); display: flex; align-items: flex-end; gap: calc(var(--g) * 10); }
.qq-hud.qq-touch .qq-gauge { right: auto; left: 50%; bottom: calc(var(--tm) * 0.3); transform: translateX(-50%); }
/* 触屏时时速表压在车尾附近，底板调淡一些，别把车挡住 */
.qq-hud.qq-touch .qq-dial::before { background: radial-gradient(closest-side, rgba(6, 10, 24, 0.66), rgba(6, 10, 24, 0.4)); }
.qq-bottles { display: flex; flex-direction: column; gap: calc(var(--g) * 6); padding-bottom: calc(var(--g) * 5); }
.qq-bottle { width: calc(var(--g) * 20); height: calc(var(--g) * 48); color: rgba(255, 255, 255, 0.3); transition: color 0.2s, filter 0.2s; }
.qq-bottle svg { display: block; width: 100%; height: 100%; overflow: visible; }
.qq-bottle .fill { opacity: 0; transition: opacity 0.2s; }
.qq-bottle.on { color: #ffe2a0; filter: drop-shadow(0 0 calc(var(--g) * 7) rgba(255, 150, 40, 0.95)); }
.qq-bottle.on .fill { opacity: 1; }
.qq-dial { position: relative; width: calc(var(--g) * 200); height: calc(var(--g) * 116); }
.qq-dial::before { content: ''; position: absolute; left: calc(var(--g) * 6); right: calc(var(--g) * 6); top: calc(var(--g) * 10); bottom: calc(var(--g) * 12); border-radius: 999px 999px 0 0; background: radial-gradient(closest-side, rgba(6, 10, 24, 0.86), rgba(6, 10, 24, 0.6)); }
.qq-dial svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.qq-dial text { font-family: var(--num); font-weight: 700; }
.qq-dseg { opacity: 0.17; }
.qq-dseg.on { opacity: 1; }
/* 默认指向 0 km/h：transform 只在时速变化时才由 JS 改写，没有这条的话第一场比赛发车前指针会停在表盘正中 */
.qq-dial-tip { position: absolute; left: 50%; top: calc(var(--g) * 104); width: 0; height: 0; transform: rotate(-90deg); will-change: transform; }
.qq-dial-tip::before { content: ''; position: absolute; left: calc(var(--g) * -5); top: calc(var(--g) * -107); border: calc(var(--g) * 5) solid transparent; border-top: calc(var(--g) * 9) solid #fff; border-bottom: 0; }
.qq-speed { position: absolute; left: 0; right: 0; top: calc(var(--g) * 44); text-align: center; line-height: 1; }
.qq-speed b { display: block; font-size: calc(var(--g) * 44); font-weight: 900; font-style: italic; letter-spacing: 0.01em; text-shadow: 0 calc(var(--g) * 2) 0 rgba(0, 0, 0, 0.6), 0 0 calc(var(--g) * 16) rgba(var(--cyan-rgb), 0.75); }
.qq-speed i { display: block; margin-top: calc(var(--g) * 3); font-family: var(--num); font-size: max(9px, calc(var(--g) * 10)); font-weight: 800; font-style: italic; letter-spacing: 0.3em; margin-right: -0.3em; color: var(--dim); }
.qq-nitrobar { position: absolute; left: 50%; bottom: 0; width: calc(var(--g) * 124); height: calc(var(--g) * 7); margin-left: calc(var(--g) * -62); }
.qq-nitrobar > i { transition: none; }
.qq-nitrobar.qq-full > i { animation: qq-pulse 0.4s var(--ease-in-out) infinite alternate; }
.qq-hud.qq-nitro-on .qq-speed b { color: #ffe9a8; text-shadow: 0 calc(var(--g) * 2) 0 rgba(0, 0, 0, 0.6), 0 0 calc(var(--g) * 18) rgba(255, 150, 40, 0.95); }
.qq-hud.qq-nitro-on .qq-dial-tip::before { border-top-color: #ffd23f; }
.qq-chips { display: flex; flex-direction: column; gap: calc(var(--g) * 5); padding-bottom: calc(var(--g) * 5); }
.qq-chip {
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  min-width: calc(var(--g) * 56);
  height: max(22px, calc(var(--g) * 26));
  padding: 0 calc(var(--g) * 12);
  font-size: max(12px, calc(var(--g) * 14));
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.18em;
  line-height: 1;
  color: rgba(255, 255, 255, 0.4);
  white-space: nowrap;
  transition: color 0.12s;
}
.qq-chip::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: rgba(6, 10, 24, 0.66); border: 1px solid rgba(150, 185, 255, 0.22); transition: background 0.12s, border-color 0.12s, box-shadow 0.12s; }
.qq-chip-drift.on::before { background: linear-gradient(100deg, #ff3d7f, #ff8a5c); border-color: transparent; box-shadow: 0 0 calc(var(--g) * 14) rgba(255, 61, 127, 0.75); }
.qq-chip-boost.on::before { background: linear-gradient(100deg, #27d7ff, #2f6fed); border-color: transparent; box-shadow: 0 0 calc(var(--g) * 14) rgba(var(--cyan-rgb), 0.75); }
.qq-chip-nitro.on::before { background: linear-gradient(100deg, #ffd23f, #ff5a3c); border-color: transparent; box-shadow: 0 0 calc(var(--g) * 14) rgba(255, 150, 40, 0.8); }
.qq-chip-shield { display: none; }
.qq-chip-shield.on { display: grid; color: #06101f; }
.qq-chip-shield.on::before { background: linear-gradient(100deg, #7af0ff, #3dffb0); border-color: transparent; box-shadow: 0 0 calc(var(--g) * 14) rgba(61, 255, 176, 0.7); }
.qq-chip-shock { display: none; }
.qq-chip-shock.on { display: grid; color: #1c1400; }
.qq-chip-shock.on::before { background: linear-gradient(100deg, #fff6a8, #7ad8ff); border-color: transparent; box-shadow: 0 0 calc(var(--g) * 14) rgba(140, 210, 255, 0.8); }
.qq-chip.on { color: #fff; }
.qq-chip-nitro.on { color: #2a0d05; }

/* ---------------------------------------------------------------- 触屏按键 */
.qq-pad { position: absolute; inset: 0; display: none; }
.qq-hud.qq-touch .qq-pad { display: block; }
.qq-tbtn {
  pointer-events: auto;
  position: absolute;
  display: grid;
  place-items: center;
  width: var(--t);
  height: var(--t);
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.94);
  background: radial-gradient(circle at 50% 32%, rgba(70, 104, 180, 0.6), rgba(8, 14, 34, 0.62));
  border: 2px solid rgba(170, 205, 255, 0.5);
  box-shadow: inset 0 -6px 14px rgba(0, 0, 0, 0.35), 0 2px 10px rgba(0, 0, 0, 0.35);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  transition: transform 0.08s var(--ease-out), background 0.08s, border-color 0.08s;
}
.qq-tbtn.on { transform: scale(0.9); border-color: var(--cyan); background: radial-gradient(circle at 50% 32%, rgba(39, 215, 255, 0.8), rgba(20, 60, 140, 0.75)); }
.qq-tbtn .qq-ico { width: 46%; height: 46%; }
.qq-tbtn span { font-size: calc(var(--t) * 0.25); font-weight: 900; font-style: italic; letter-spacing: 0.08em; line-height: 1; }
.qq-steer { position: absolute; left: var(--tm); bottom: var(--tm); display: flex; gap: calc(var(--t) * 0.16); }
.qq-steer .qq-tbtn { position: relative; }
.qq-actions { position: absolute; right: var(--tm); bottom: var(--tm); width: calc(var(--t) * 2.6); height: calc(var(--t) * 2.3); }
.qq-actions .qq-tbtn { position: absolute; }
.qq-tbtn-drift { right: 0; bottom: 0; width: calc(var(--t) * 1.3); height: calc(var(--t) * 1.3); }
.qq-tbtn-drift span { font-size: calc(var(--t) * 0.3); }
.qq-tbtn-drift .qq-ico { width: 34%; height: 34%; margin-bottom: -4%; }
.qq-tbtn-nitro, .qq-tbtn-item { right: calc(var(--t) * 1.46); bottom: 0; }
.qq-tbtn-brake { right: calc(var(--t) * 0.3); bottom: calc(var(--t) * 1.5); width: calc(var(--t) * 0.72); height: calc(var(--t) * 0.72); }
/* 小喷键在氮气 / 道具键的斜上方；道具模式下氮气键缩到道具键左边 */
.qq-tbtn-boost { right: calc(var(--t) * 1.62); bottom: calc(var(--t) * 1.14); width: calc(var(--t) * 0.76); height: calc(var(--t) * 0.76); }
.qq-tbtn-boost span { font-size: calc(var(--t) * 0.19); }
.qq-tbtn-boost .qq-ico { width: 38%; height: 38%; }
.qq-tbtn-brake span { font-size: calc(var(--t) * 0.2); }
.qq-tbtn-item .qq-ico { width: 64%; height: 64%; }
.qq-hud:not(.qq-item-mode) .qq-tbtn-item { display: none; }
.qq-hud.qq-item-mode .qq-tbtn-nitro { right: calc(var(--t) * 2.62); bottom: calc(var(--t) * 0.2); width: calc(var(--t) * 0.76); height: calc(var(--t) * 0.76); }
/* 道具模式下右边多一个氮气键，时速表往左让一点 */
.qq-hud.qq-touch.qq-item-mode .qq-gauge { left: 46%; }
.qq-hud.qq-item-mode .qq-tbtn-nitro span { font-size: calc(var(--t) * 0.19); }

/* ---------------------------------------------------------------- 观战 */
.qq-spectate {
  display: none;
  position: relative;
  isolation: isolate;
  align-self: center;
  align-items: center;
  gap: 0.5em;
  padding: calc(var(--u) * 6) calc(var(--u) * 18) calc(var(--u) * 6) calc(var(--u) * 12);
  font-size: var(--fs-md);
  font-weight: 800;
  white-space: nowrap;
  color: #ffe9a8;
}
.qq-spectate::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-12deg); background: linear-gradient(100deg, rgba(40, 26, 0, 0.88), rgba(86, 54, 0, 0.84)); border: 1px solid rgba(255, 194, 51, 0.7); box-shadow: 0 0 calc(var(--u) * 18) rgba(255, 194, 51, 0.35); }
.qq-spectate .qq-ico { width: 1.3em; height: 1.3em; }
.qq-spectate b { font-weight: 900; color: #fff; }
.qq-hud.qq-spectating .qq-spectate { display: flex; }
/* 本机没有参赛：时速表（含氮气）、状态标签、道具槽、触屏按键、名次都收起来，计时 / 圈数 / 小地图 / 名牌照常 */
.qq-hud.qq-spectating .qq-rank,
.qq-hud.qq-spectating .qq-gauge,
.qq-hud.qq-spectating .qq-item,
.qq-hud.qq-spectating .qq-pad,
.qq-hud.qq-spectating .qq-reset-btn { display: none; }

/* ---------------------------------------------------------------- 手机横屏 */
.qq-compact .qq-hud:not(.qq-touch) { --g: calc(var(--u) * 1.05); }
.qq-compact .qq-tl { left: calc(var(--u) * 16); top: calc(var(--u) * 12); gap: calc(var(--u) * 10); }
.qq-compact .qq-hud-box { padding: calc(var(--u) * 3) calc(var(--u) * 20) calc(var(--u) * 5) calc(var(--u) * 16); }
.qq-compact .qq-rank-no b { font-size: calc(var(--u) * 50); }
.qq-compact .qq-lap-no b { font-size: calc(var(--u) * 40); }
.qq-compact .qq-map { left: calc(var(--u) * 16); top: calc(var(--u) * 92); width: calc(var(--u) * 124); height: calc(var(--u) * 124); }
.qq-compact .qq-timer { top: calc(var(--u) * 8); padding: calc(var(--u) * 2) calc(var(--u) * 34) calc(var(--u) * 5); }
.qq-compact .qq-time { font-size: calc(var(--u) * 38); }
.qq-compact .qq-times { font-size: var(--fs-xs); }
.qq-compact .qq-wrong { font-size: calc(var(--u) * 22); margin-top: calc(var(--u) * 6); }
.qq-compact .qq-banner { top: calc(var(--u) * 104); }
.qq-compact .qq-banner b { font-size: calc(var(--u) * 28); }
.qq-compact .qq-toasts { left: calc(var(--u) * 16); top: calc(var(--u) * 226); }
.qq-compact .qq-count { font-size: calc(var(--u) * 180); }
.qq-compact .qq-count.qq-go { font-size: calc(var(--u) * 120); }
.qq-compact .qq-float { font-size: calc(var(--u) * 50); top: calc(31% + var(--row, 0) * var(--u)); }
.qq-compact .qq-finish b { font-size: calc(var(--u) * 68); }
.qq-compact .qq-item { left: calc(var(--u) * 18); bottom: calc(var(--u) * 16); }
.qq-compact .qq-item-box { width: calc(var(--u) * 82); height: calc(var(--u) * 82); }
.qq-compact .qq-gauge { right: calc(var(--u) * 16); bottom: calc(var(--u) * 12); }
@media (prefers-reduced-motion: reduce) {
  .qq-fx, .qq-stars, .qq-hud.qq-nitro-on .qq-fx-nitro { transition: none; animation: none; }
  .qq-hud.qq-shocked .qq-fx-shock, .qq-hud.qq-shocked .qq-zap, .qq-fx-fog::before, .qq-fx-fog::after { animation: none; }
  .qq-hud.qq-shocked .qq-zap { opacity: 1; }
  .qq-stars i, .qq-stars i > b { animation-duration: 2.4s; }
  .qq-wrong.qq-on { animation: none; }
}
`;
