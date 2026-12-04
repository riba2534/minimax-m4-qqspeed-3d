/**
 * 基础样式：设计变量、背景、通用组件（按钮 / 分段选择 / 面板 / 数据条）。
 * 尺寸一律写成 calc(var(--u) * N)：--u 是「1280×720 设计稿里的 1 像素」，
 * 由 index.ts 在 resize 时按容器大小算出来，整套界面等比缩放。
 */
export const BASE_CSS = `
.qq-ui {
  --u: 1px;
  --bg: #070b16;
  --text: #eef4ff;
  --dim: #9db0d2;
  --faint: #64769b;
  --line: rgba(150, 185, 255, 0.17);
  --cyan: #27d7ff;
  --cyan-rgb: 39, 215, 255;
  --blue: #2f6fed;
  --pink: #ff3d7f;
  --amber: #ffc233;
  --green: #3dffb0;
  --violet: #9b6bff;
  /* 赛道主题色：选中赛道时由 JS 换 */
  --accent: #27d7ff;
  --accent-rgb: 39, 215, 255;
  --accent-ink: #06101f;
  --ease-out: cubic-bezier(0, 0, 0.58, 1);
  --ease-out-strong: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-in: cubic-bezier(0.42, 0, 1, 1);
  --ease-in-out: cubic-bezier(0.42, 0, 0.58, 1);
  --ease-overshoot: cubic-bezier(0.34, 1.56, 0.64, 1);
  --font: "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
  --num: "DIN Alternate", "Bahnschrift", "Avenir Next Condensed", "Roboto Condensed", "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
  --fs-xs: calc(var(--u) * 13);
  --fs-sm: calc(var(--u) * 14.5);
  --fs-md: calc(var(--u) * 16.5);
  --fs-lg: calc(var(--u) * 20);
  --fs-xl: calc(var(--u) * 28);
  --fs-2xl: calc(var(--u) * 42);
  --btn-h: calc(var(--u) * 44);
  --pad: calc(var(--u) * 36);
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* 触屏按键的大小按容器高度算（cqh），这样嵌在开发页的固定尺寸容器里也正确 */
  container-type: size;
  font-family: var(--font);
  font-size: var(--fs-md);
  line-height: 1.35;
  color: var(--text);
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  cursor: default;
  -webkit-font-smoothing: antialiased;
}
.qq-ui *,
.qq-ui *::before,
.qq-ui *::after { box-sizing: border-box; }
:where(.qq-ui) button {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
  margin: 0;
  cursor: pointer;
  touch-action: manipulation;
}
:where(.qq-ui) :is(h1, h2, h3, p) { margin: 0; font: inherit; }
:where(.qq-ui) i { font-style: normal; }
.qq-ui [hidden] { display: none !important; }
.qq-num { font-family: var(--num); font-variant-numeric: tabular-nums; }
.qq-ico { display: inline-block; width: 1.15em; height: 1.15em; flex: none; }
.qq-ico svg { display: block; }

/* 手机横屏：设计稿换成 1125×520，字号整体放大，保证 12px 以上 */
.qq-ui.qq-compact {
  --fs-xs: calc(var(--u) * 15.5);
  --fs-sm: calc(var(--u) * 17);
  --fs-md: calc(var(--u) * 19);
  --fs-lg: calc(var(--u) * 23);
  --fs-xl: calc(var(--u) * 31);
  --fs-2xl: calc(var(--u) * 44);
  --btn-h: calc(var(--u) * 48);
  --pad: calc(var(--u) * 20);
}
@media (pointer: coarse) {
  .qq-ui { --btn-h: calc(var(--u) * 56); }
}

/* ---------------------------------------------------------------- 界面切换 */
.qq-screen { position: absolute; inset: 0; }
/* 隐藏状态必须压过各界面自己写的 display：.qq-menu 等也设了 display: flex */
.qq-screen:not(.qq-on) { display: none !important; }
.qq-screen.qq-on { display: flex; flex-direction: column; animation: qq-fade 0.28s var(--ease-out) both; }
@keyframes qq-fade { from { opacity: 0; } to { opacity: 1; } }

/* ---------------------------------------------------------------- 背景 */
.qq-bg {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background:
    radial-gradient(90% 70% at 50% 46%, rgba(var(--accent-rgb), 0.16), transparent 70%),
    radial-gradient(60% 50% at 12% 0%, rgba(47, 111, 237, 0.3), transparent 70%),
    radial-gradient(50% 45% at 100% 100%, rgba(255, 61, 127, 0.14), transparent 70%),
    linear-gradient(180deg, #0b1330 0%, #070b16 58%, #04060d 100%);
}
.qq-bg-floor {
  position: absolute;
  left: -60%;
  right: -60%;
  bottom: -4%;
  height: 58%;
  transform-origin: 50% 100%;
  transform: perspective(calc(var(--u) * 520)) rotateX(66deg) translateY(0);
  background-image:
    linear-gradient(to right, rgba(var(--accent-rgb), 0.34) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(var(--accent-rgb), 0.34) 1px, transparent 1px);
  background-size: calc(var(--u) * 72) calc(var(--u) * 72);
  -webkit-mask-image: linear-gradient(to top, rgba(0, 0, 0, 0.85), transparent 88%);
  mask-image: linear-gradient(to top, rgba(0, 0, 0, 0.85), transparent 88%);
  animation: qq-floor 1.5s linear infinite;
  will-change: transform;
}
@keyframes qq-floor {
  to { transform: perspective(calc(var(--u) * 520)) rotateX(66deg) translateY(calc(var(--u) * 72)); }
}
.qq-bg-horizon {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 38%;
  height: calc(var(--u) * 2);
  background: linear-gradient(90deg, transparent, rgba(var(--accent-rgb), 0.75) 30%, rgba(255, 255, 255, 0.9) 50%, rgba(var(--accent-rgb), 0.75) 70%, transparent);
  box-shadow: 0 0 calc(var(--u) * 26) calc(var(--u) * 4) rgba(var(--accent-rgb), 0.45);
}
.qq-bg-streak {
  position: absolute;
  left: 0;
  top: var(--y, 20%);
  width: calc(var(--u) * 340);
  height: calc(var(--u) * 2);
  background: linear-gradient(90deg, transparent, rgba(var(--accent-rgb), 0.7), transparent);
  transform: translateX(-110%) skewX(-32deg);
  animation: qq-streak var(--t, 3s) linear var(--d, 0s) infinite;
  opacity: var(--o, 0.6);
  will-change: transform;
}
@keyframes qq-streak {
  to { transform: translateX(calc(100vw + 110%)) skewX(-32deg); }
}
.qq-bg-scan {
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(180deg, rgba(255, 255, 255, 0.022) 0 1px, transparent 1px 4px);
  pointer-events: none;
}

/* ---------------------------------------------------------------- 文字 */
.qq-title {
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.06em;
  line-height: 1.1;
}
.qq-label {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  font-size: var(--fs-sm);
  font-weight: 800;
  font-style: italic;
  letter-spacing: 0.14em;
  color: var(--dim);
  white-space: nowrap;
}
.qq-label::before {
  content: '';
  width: 0.5em;
  height: 1em;
  transform: skewX(-18deg);
  background: var(--cyan);
  box-shadow: 0 0 0.6em rgba(var(--cyan-rgb), 0.8);
}
.qq-muted { color: var(--dim); }

/* ---------------------------------------------------------------- 斜切面板 */
.qq-panel { position: relative; isolation: isolate; }
.qq-panel::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-8deg);
  background: linear-gradient(135deg, rgba(17, 27, 55, 0.92), rgba(8, 13, 28, 0.88));
  border: 1px solid var(--line);
  box-shadow: 0 calc(var(--u) * 10) calc(var(--u) * 30) rgba(0, 0, 0, 0.35);
}
.qq-panel.qq-flat::before { transform: none; }
.qq-panel.qq-tint::before {
  border-color: rgba(var(--accent-rgb), 0.55);
  background: linear-gradient(135deg, rgba(var(--accent-rgb), 0.2), rgba(8, 13, 28, 0.9) 70%);
}

/* ---------------------------------------------------------------- 按钮 */
.qq-btn {
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5em;
  height: var(--btn-h);
  padding: 0 1.3em;
  font-weight: 800;
  font-style: italic;
  letter-spacing: 0.1em;
  white-space: nowrap;
  transition: transform 0.12s var(--ease-out), color 0.15s, opacity 0.15s;
}
.qq-btn::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-12deg);
  background: linear-gradient(180deg, rgba(42, 62, 112, 0.92), rgba(18, 28, 58, 0.92));
  border: 1px solid rgba(150, 185, 255, 0.3);
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.qq-btn::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 38%;
  transform: translateX(-130%) skewX(-20deg);
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.32), transparent);
  opacity: 0;
  pointer-events: none;
}
.qq-btn:hover { color: #fff; }
.qq-btn:hover::before {
  border-color: var(--cyan);
  background: linear-gradient(180deg, rgba(56, 86, 152, 0.96), rgba(26, 42, 86, 0.96));
}
.qq-btn:hover::after { opacity: 1; transform: translateX(330%) skewX(-20deg); transition: transform 0.55s var(--ease-out), opacity 0.1s; }
.qq-btn:active { transform: scale(0.96); }
.qq-btn.qq-primary { color: #04101f; text-shadow: 0 1px 0 rgba(255, 255, 255, 0.35); }
.qq-btn.qq-primary::before {
  background: linear-gradient(100deg, #3fe0ff 0%, #27b7ff 45%, #2f6fed 100%);
  border-color: rgba(255, 255, 255, 0.6);
  box-shadow: 0 0 calc(var(--u) * 26) rgba(var(--cyan-rgb), 0.5), inset 0 -2px 0 rgba(0, 20, 60, 0.35);
}
.qq-btn.qq-primary:hover::before {
  background: linear-gradient(100deg, #8aeeff 0%, #45c8ff 45%, #4a86ff 100%);
  box-shadow: 0 0 calc(var(--u) * 36) rgba(var(--cyan-rgb), 0.75), inset 0 -2px 0 rgba(0, 20, 60, 0.35);
}
.qq-btn.qq-warm { color: #2a0d05; text-shadow: 0 1px 0 rgba(255, 255, 255, 0.35); }
.qq-btn.qq-warm::before {
  background: linear-gradient(100deg, #ffe066 0%, #ffb020 50%, #ff5a3c 100%);
  border-color: rgba(255, 255, 255, 0.6);
  box-shadow: 0 0 calc(var(--u) * 26) rgba(255, 150, 40, 0.5), inset 0 -2px 0 rgba(90, 20, 0, 0.35);
}
.qq-btn.qq-warm:hover::before { background: linear-gradient(100deg, #fff0a0 0%, #ffc24a 50%, #ff7a5c 100%); }
.qq-btn.qq-ghost::before { background: rgba(10, 16, 34, 0.55); }
.qq-btn[disabled] { opacity: 0.4; pointer-events: none; }
.qq-btn.qq-sm { height: calc(var(--btn-h) * 0.82); font-size: var(--fs-sm); padding: 0 1em; }
.qq-btn.qq-block { display: flex; width: 100%; }

/* ---------------------------------------------------------------- 分段选择 */
.qq-seg { display: flex; gap: calc(var(--u) * 8); }
.qq-seg > button {
  position: relative;
  isolation: isolate;
  flex: 1 1 0;
  min-width: 0;
  height: calc(var(--btn-h) * 0.92);
  font-size: var(--fs-md);
  font-weight: 800;
  color: var(--dim);
  white-space: nowrap;
  transition: color 0.15s, transform 0.12s var(--ease-out);
}
.qq-seg > button::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-12deg);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(150, 185, 255, 0.18);
  transition: background 0.15s, border-color 0.15s, box-shadow 0.15s;
}
.qq-seg > button:hover { color: #fff; }
.qq-seg > button:hover::before { border-color: rgba(var(--cyan-rgb), 0.7); }
.qq-seg > button:active { transform: scale(0.95); }
.qq-seg > button.on { color: var(--accent-ink); }
.qq-seg > button.on::before {
  background: linear-gradient(100deg, #fff, var(--accent) 70%);
  border-color: transparent;
  box-shadow: 0 0 calc(var(--u) * 20) rgba(var(--accent-rgb), 0.55);
}
.qq-seg.qq-brand > button.on { color: #04101f; }
.qq-seg.qq-brand > button.on::before {
  background: linear-gradient(100deg, #7aeaff, #27b7ff);
  box-shadow: 0 0 calc(var(--u) * 20) rgba(var(--cyan-rgb), 0.5);
}

/* ---------------------------------------------------------------- 难度 / 数据条 */
.qq-pips { display: inline-flex; gap: 0.24em; align-items: center; }
.qq-pips i {
  width: 0.4em;
  height: 1em;
  transform: skewX(-18deg);
  background: rgba(255, 255, 255, 0.16);
}
.qq-pips i.on { background: var(--amber); box-shadow: 0 0 0.5em rgba(255, 194, 51, 0.6); }
.qq-bar {
  position: relative;
  height: calc(var(--u) * 10);
  transform: skewX(-18deg);
  background: rgba(255, 255, 255, 0.09);
  overflow: hidden;
}
.qq-bar > i {
  position: absolute;
  inset: 0;
  transform-origin: 0 50%;
  transform: scaleX(0);
  background: linear-gradient(90deg, var(--cyan), #7af0ff);
  transition: transform 0.5s var(--ease-out-strong);
}
.qq-bar.qq-warm > i { background: linear-gradient(90deg, #ff7a3c, #ffd23f); }
.qq-bar > b {
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(90deg, transparent 0 calc(var(--u) * 9), rgba(5, 10, 24, 0.75) calc(var(--u) * 9) calc(var(--u) * 11));
}

/* ---------------------------------------------------------------- 开关 */
.qq-switch {
  position: relative;
  width: calc(var(--u) * 58);
  height: calc(var(--u) * 30);
  flex: none;
  transform: skewX(-12deg);
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(150, 185, 255, 0.25);
  transition: background 0.18s, border-color 0.18s;
}
.qq-switch > i {
  position: absolute;
  top: calc(var(--u) * 3);
  left: calc(var(--u) * 3);
  width: calc(var(--u) * 24);
  height: calc(var(--u) * 22);
  background: #9db0d2;
  transition: transform 0.2s var(--ease-overshoot), background 0.18s;
}
.qq-switch.on { background: rgba(var(--cyan-rgb), 0.25); border-color: var(--cyan); }
.qq-switch.on > i { transform: translateX(calc(var(--u) * 26)); background: #7aeaff; box-shadow: 0 0 calc(var(--u) * 12) rgba(var(--cyan-rgb), 0.9); }

/* ---------------------------------------------------------------- 滑杆 */
.qq-range { -webkit-appearance: none; appearance: none; flex: 1; min-width: 0; height: calc(var(--u) * 28); background: transparent; cursor: pointer; margin: 0; }
.qq-range::-webkit-slider-runnable-track { height: calc(var(--u) * 8); transform: skewX(-18deg); background: linear-gradient(90deg, var(--cyan) var(--fill, 50%), rgba(255, 255, 255, 0.12) var(--fill, 50%)); }
.qq-range::-moz-range-track { height: calc(var(--u) * 8); transform: skewX(-18deg); background: linear-gradient(90deg, var(--cyan) var(--fill, 50%), rgba(255, 255, 255, 0.12) var(--fill, 50%)); }
.qq-range::-webkit-slider-thumb { -webkit-appearance: none; width: calc(var(--u) * 14); height: calc(var(--u) * 24); margin-top: calc(var(--u) * -8); background: #fff; transform: skewX(-18deg); box-shadow: 0 0 calc(var(--u) * 10) rgba(var(--cyan-rgb), 0.9); }
.qq-range::-moz-range-thumb { width: calc(var(--u) * 14); height: calc(var(--u) * 24); border: 0; border-radius: 0; background: #fff; transform: skewX(-18deg); box-shadow: 0 0 calc(var(--u) * 10) rgba(var(--cyan-rgb), 0.9); }

/* ---------------------------------------------------------------- 输入框 */
.qq-input {
  flex: 1;
  min-width: 0;
  height: calc(var(--btn-h) * 0.9);
  padding: 0 0.8em;
  font: inherit;
  font-weight: 700;
  color: var(--text);
  background: rgba(4, 8, 20, 0.7);
  border: 1px solid rgba(150, 185, 255, 0.28);
  outline: none;
  user-select: text;
  -webkit-user-select: text;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.qq-input:focus { border-color: var(--cyan); box-shadow: 0 0 0 2px rgba(var(--cyan-rgb), 0.25); }

/* ---------------------------------------------------------------- 滚动条 */
.qq-scroll { overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(150, 185, 255, 0.3) transparent; touch-action: pan-y; }
.qq-scroll::-webkit-scrollbar { width: calc(var(--u) * 6); height: calc(var(--u) * 6); }
.qq-scroll::-webkit-scrollbar-thumb { background: rgba(150, 185, 255, 0.3); }

/* ---------------------------------------------------------------- 顶部提示 */
.qq-notices { position: absolute; left: 50%; top: calc(var(--u) * 6); z-index: 40; display: flex; justify-content: center; max-width: 94%; transform: translateX(-50%); pointer-events: none; }
/* 顶部中央被占用的界面，提示让到下面：比赛是计时，车库是标题 */
.qq-ui[data-screen="race"] .qq-notices { top: calc(var(--u) * 98); }
.qq-ui[data-screen="garage"] .qq-notices { top: calc(var(--u) * 80); }
.qq-ui.qq-compact[data-screen="race"] .qq-notices { top: calc(var(--u) * 84); }
.qq-ui.qq-compact[data-screen="garage"] .qq-notices { top: calc(var(--u) * 64); }
.qq-notice {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  gap: 0.6em;
  max-width: 100%;
  padding: calc(var(--u) * 8) calc(var(--u) * 28) calc(var(--u) * 8) calc(var(--u) * 18);
  font-size: var(--fs-md);
  font-weight: 800;
  line-height: 1.35;
  letter-spacing: 0.06em;
  text-align: center;
  opacity: 0;
  will-change: transform, opacity;
}
.qq-notice::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-12deg);
  background: linear-gradient(100deg, rgba(6, 10, 24, 0.94), rgba(16, 40, 96, 0.92));
  border: 1px solid rgba(var(--cyan-rgb), 0.65);
  box-shadow: 0 calc(var(--u) * 6) calc(var(--u) * 24) rgba(0, 0, 0, 0.55), 0 0 calc(var(--u) * 22) rgba(var(--cyan-rgb), 0.3);
}
.qq-notice .qq-ico { width: 1.4em; height: 1.4em; color: var(--cyan); }
.qq-notice.qq-error { color: #ffe1e8; }
.qq-notice.qq-error::before { background: linear-gradient(100deg, rgba(40, 6, 14, 0.95), rgba(112, 14, 36, 0.93)); border-color: rgba(255, 61, 127, 0.8); box-shadow: 0 calc(var(--u) * 6) calc(var(--u) * 24) rgba(0, 0, 0, 0.55), 0 0 calc(var(--u) * 24) rgba(255, 30, 64, 0.45); }
.qq-notice.qq-error .qq-ico { color: #ff6a8a; }

/* ---------------------------------------------------------------- 竖屏提示 */
.qq-rotate { display: none; }
@media (orientation: portrait) and (max-width: 640px) {
  .qq-rotate {
    display: flex;
    position: absolute;
    inset: 0;
    z-index: 50;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 18px;
    padding: 32px;
    text-align: center;
    font-size: 18px;
    font-weight: 800;
    background: rgba(5, 8, 18, 0.96);
  }
  .qq-rotate i { width: 74px; height: 46px; border: 4px solid var(--cyan); border-radius: 9px; animation: qq-rotate 2.2s var(--ease-in-out) infinite; }
  .qq-rotate span { color: var(--dim); font-size: 14px; font-weight: 600; }
}
@keyframes qq-rotate { 0%, 20% { transform: rotate(0); } 60%, 100% { transform: rotate(-90deg); } }

/* ---------------------------------------------------------------- 减弱动效 */
@media (prefers-reduced-motion: reduce) {
  .qq-bg-floor, .qq-bg-streak { animation: none; }
  .qq-screen.qq-on { animation: none; }
}
`;
