/**
 * 各界面（主菜单 / 车库 / 暂停 / 成绩 / 加载 / 错误 / 联机 / 设置与说明浮层）的样式。
 * 赛道小地图、车辆数据条这些「图形」全部是 CSS / 内联 SVG 画的。
 */
export const SCREENS_CSS = `
/* ---------------------------------------------------------------- 顶栏 / 标题 */
.qq-menu-head, .qq-sub-head {
  position: relative;
  z-index: 2;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--u) * 16);
  height: calc(var(--u) * 56);
}
.qq-logo { display: flex; align-items: center; gap: calc(var(--u) * 12); min-width: 0; }
.qq-logo-main {
  font-size: calc(var(--u) * 42);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.1em;
  line-height: 1;
  white-space: nowrap;
  color: transparent;
  background: linear-gradient(100deg, #fff 10%, #7aeaff 48%, #2f6fed 100%);
  -webkit-background-clip: text;
  background-clip: text;
  filter: drop-shadow(0 calc(var(--u) * 3) calc(var(--u) * 12) rgba(var(--cyan-rgb), 0.5));
}
.qq-logo-tag {
  flex: none;
  padding: 0.08em 0.4em 0.02em;
  font-family: var(--num);
  font-size: calc(var(--u) * 28);
  font-weight: 900;
  font-style: italic;
  line-height: 1.1;
  color: #1c0d02;
  transform: skewX(-12deg);
  background: linear-gradient(100deg, #ffe066, #ff8a3c);
  box-shadow: 0 0 calc(var(--u) * 18) rgba(255, 160, 60, 0.55);
}
.qq-logo-sub {
  align-self: flex-end;
  padding-bottom: 0.35em;
  font-family: var(--num);
  font-size: var(--fs-xs);
  letter-spacing: 0.42em;
  white-space: nowrap;
  color: var(--dim);
}
.qq-menu-nav { display: flex; gap: calc(var(--u) * 10); }
.qq-sub-title { display: flex; align-items: baseline; gap: 0.8em; min-width: 0; }
.qq-sub-title h2 { font-size: var(--fs-xl); }
.qq-sub-title span { font-size: var(--fs-sm); color: var(--dim); white-space: nowrap; }

/* ---------------------------------------------------------------- 主菜单 */
.qq-menu {
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 14);
  padding: calc(var(--u) * 22) var(--pad) calc(var(--u) * 24);
}
.qq-menu-main {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, calc(var(--u) * 330)) minmax(0, 1fr) minmax(0, calc(var(--u) * 300));
  gap: calc(var(--u) * 22);
}
.qq-menu-left {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: calc(var(--u) * 16);
  min-height: 0;
}
.qq-set { display: flex; flex-direction: column; gap: calc(var(--u) * 10); padding: calc(var(--u) * 14) calc(var(--u) * 22) calc(var(--u) * 16); }
.qq-set-hint { font-size: var(--fs-sm); color: var(--dim); min-height: 1.4em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qq-menu-right { display: flex; flex-direction: column; justify-content: center; min-height: 0; }
.qq-carinfo { display: flex; flex-direction: column; gap: calc(var(--u) * 12); padding: calc(var(--u) * 18) calc(var(--u) * 24) calc(var(--u) * 20); }
.qq-car-desc { font-size: var(--fs-sm); line-height: 1.55; color: #cdd9f0; }
.qq-stats { display: flex; flex-direction: column; gap: calc(var(--u) * 9); }
.qq-stat { display: grid; grid-template-columns: 2.6em minmax(0, 1fr) 2.2em; align-items: center; gap: calc(var(--u) * 10); font-size: var(--fs-sm); }
.qq-stat-name { font-weight: 700; color: var(--dim); white-space: nowrap; }
.qq-stat-val { font-family: var(--num); font-weight: 800; text-align: right; font-variant-numeric: tabular-nums; }

/* 3D 展台 */
.qq-stage { position: relative; min-width: 0; min-height: 0; }
.qq-stage::before {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 6%;
  width: 78%;
  height: 34%;
  transform: translateX(-50%);
  background: radial-gradient(closest-side, rgba(var(--accent-rgb), 0.32), transparent);
  pointer-events: none;
}
.qq-stage-canvas { position: absolute; inset: 0 0 14% 0; }
.qq-stage-canvas canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  /* 展台自带深色影棚背景，四边羽化一下，让它融进菜单背景 */
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 15%, #000 88%, transparent 100%), linear-gradient(to right, transparent 0, #000 8%, #000 92%, transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 15%, #000 88%, transparent 100%), linear-gradient(to right, transparent 0, #000 8%, #000 92%, transparent 100%);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
}
.qq-arrow {
  position: absolute;
  top: 42%;
  width: calc(var(--u) * 54);
  height: calc(var(--u) * 54);
  transform: translateY(-50%);
  color: #fff;
  transition: transform 0.14s var(--ease-out), color 0.15s;
}
.qq-arrow::before {
  content: '';
  position: absolute;
  inset: 0;
  transform: skewX(-12deg);
  background: linear-gradient(180deg, rgba(42, 62, 112, 0.75), rgba(12, 20, 44, 0.75));
  border: 1px solid rgba(150, 185, 255, 0.35);
  transition: border-color 0.15s, background 0.15s;
}
.qq-arrow .qq-ico { position: relative; width: 56%; height: 56%; }
.qq-arrow:hover { color: var(--cyan); transform: translateY(-50%) scale(1.08); }
.qq-arrow:hover::before { border-color: var(--cyan); }
.qq-arrow:active { transform: translateY(-50%) scale(0.94); }
.qq-arrow.qq-prev { left: 0; }
.qq-arrow.qq-next { right: 0; }
.qq-stage-foot {
  position: absolute;
  left: 50%;
  bottom: calc(var(--u) * 2);
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--u) * 10);
  max-width: 100%;
  pointer-events: none;
}
.qq-stage-foot > * { pointer-events: auto; }
.qq-car-name { display: flex; align-items: center; gap: 0.6em; white-space: nowrap; }
.qq-car-name b {
  font-size: var(--fs-2xl);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.12em;
  text-shadow: 0 calc(var(--u) * 2) 0 rgba(0, 0, 0, 0.55), 0 0 calc(var(--u) * 22) rgba(var(--cyan-rgb), 0.55);
}
.qq-car-en { font-family: var(--num); font-size: var(--fs-sm); letter-spacing: 0.3em; color: var(--dim); }
.qq-tier {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.5em;
  height: 1.5em;
  padding: 0 0.35em;
  font-family: var(--num);
  font-size: var(--fs-md);
  font-weight: 900;
  font-style: italic;
  line-height: 1;
  color: #06101f;
  transform: skewX(-12deg);
  background: #a9bbdc;
}
.qq-tier[data-tier="B"] { background: var(--green); }
.qq-tier[data-tier="A"] { background: var(--violet); color: #fff; }
.qq-tier[data-tier="S"] { background: linear-gradient(100deg, #ffe066, #ff8a3c); box-shadow: 0 0 calc(var(--u) * 14) rgba(255, 180, 60, 0.7); }
.qq-paints { display: flex; gap: calc(var(--u) * 9); padding: calc(var(--u) * 4) calc(var(--u) * 6); }
.qq-swatch {
  position: relative;
  width: calc(var(--u) * 30);
  height: calc(var(--u) * 30);
  transform: skewX(-12deg);
  background: var(--c);
  border: 2px solid rgba(255, 255, 255, 0.4);
  box-shadow: inset 0 -6px 8px rgba(0, 0, 0, 0.28), inset 0 6px 6px rgba(255, 255, 255, 0.22);
  transition: transform 0.14s var(--ease-out);
}
.qq-swatch:hover { transform: skewX(-12deg) scale(1.14); }
.qq-swatch.on {
  transform: skewX(-12deg) scale(1.16);
  border-color: #fff;
  box-shadow: 0 0 0 2px rgba(4, 8, 20, 0.8), 0 0 calc(var(--u) * 16) var(--c);
}
.qq-stage-garage { display: none; position: absolute; top: 0; right: calc(var(--u) * 4); }
.qq-carinfo .qq-btn { margin-top: calc(var(--u) * 4); }

/* 赛道卡片 */
.qq-menu-foot {
  position: relative;
  z-index: 1;
  flex: none;
  height: calc(var(--u) * 166);
  display: grid;
  grid-template-columns: minmax(0, 1fr) calc(var(--u) * 270);
  gap: calc(var(--u) * 20);
}
.qq-tracks {
  display: flex;
  gap: calc(var(--u) * 16);
  min-width: 0;
  padding: calc(var(--u) * 6) calc(var(--u) * 6) calc(var(--u) * 4);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  touch-action: pan-x;
}
.qq-tracks::-webkit-scrollbar { display: none; }
.qq-track {
  position: relative;
  isolation: isolate;
  flex: 1 0 calc(var(--u) * 190);
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(var(--u) * 1);
  padding: calc(var(--u) * 10) calc(var(--u) * 18) calc(var(--u) * 10);
  text-align: left;
  transition: transform 0.18s var(--ease-out);
}
.qq-track::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-8deg);
  background: linear-gradient(160deg, rgba(19, 30, 60, 0.92), rgba(8, 13, 28, 0.88));
  border: 1px solid var(--line);
  transition: border-color 0.18s, box-shadow 0.18s, background 0.18s;
}
.qq-track:hover { transform: translateY(calc(var(--u) * -3)); }
.qq-track:hover::before { border-color: rgba(var(--accent-rgb), 0.65); }
.qq-track.on { transform: translateY(calc(var(--u) * -5)); }
.qq-track.on::before {
  border-color: var(--accent);
  background: linear-gradient(160deg, rgba(var(--accent-rgb), 0.3), rgba(8, 13, 28, 0.92) 78%);
  box-shadow: 0 0 calc(var(--u) * 28) rgba(var(--accent-rgb), 0.5), inset 0 0 calc(var(--u) * 34) rgba(var(--accent-rgb), 0.14);
}
.qq-track-map { position: relative; flex: 1 1 0; min-height: 0; display: block; }
.qq-track-map svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; overflow: visible; }
.qq-track-map path { fill: none; stroke: var(--accent); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.qq-track-map path.glow { stroke-width: 8; opacity: 0.22; }
.qq-track-map circle { fill: #fff; stroke: var(--accent); stroke-width: 2; vector-effect: non-scaling-stroke; }
.qq-track-name { flex: none; font-size: var(--fs-lg); font-weight: 900; font-style: italic; letter-spacing: 0.08em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qq-track-en, .qq-track-tag { flex: none; font-size: var(--fs-xs); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qq-track-en { font-family: var(--num); letter-spacing: 0.2em; }
.qq-track-tag { display: none; }
.qq-track.on .qq-track-tag { display: block; }
.qq-track.on .qq-track-en { display: none; }
.qq-track-meta { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 0.5em; font-size: var(--fs-sm); color: var(--dim); white-space: nowrap; }
.qq-track-meta .qq-pips { font-size: 0.82em; }

/* 开始比赛 */
.qq-start {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: calc(var(--u) * 4);
  margin: calc(var(--u) * 6) 0 calc(var(--u) * 4);
  padding: 0 calc(var(--u) * 28);
  text-align: left;
  color: #04101f;
  transition: transform 0.14s var(--ease-out);
}
.qq-start::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -2;
  transform: skewX(-8deg);
  background: linear-gradient(120deg, #7aecff 0%, #27b7ff 42%, #2f6fed 100%);
  border: 1px solid rgba(255, 255, 255, 0.75);
  box-shadow: 0 0 calc(var(--u) * 36) rgba(var(--cyan-rgb), 0.6), inset 0 calc(var(--u) * -4) 0 rgba(0, 20, 70, 0.3);
}
.qq-start::after {
  content: '';
  position: absolute;
  top: -20%;
  bottom: -20%;
  left: 0;
  width: 34%;
  z-index: -1;
  transform: translateX(-140%) skewX(-24deg);
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.55), transparent);
  animation: qq-shine 3.2s var(--ease-in-out) 1.2s infinite;
  pointer-events: none;
}
@keyframes qq-shine { to { transform: translateX(420%) skewX(-24deg); } }
.qq-start:hover { transform: scale(1.03); }
.qq-start:active { transform: scale(0.97); }
.qq-start-sum { max-width: 100%; font-size: var(--fs-sm); font-weight: 800; color: rgba(4, 16, 31, 0.78); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qq-start-main { display: flex; align-items: center; gap: 0.25em; font-size: calc(var(--u) * 40); font-weight: 900; font-style: italic; letter-spacing: 0.1em; line-height: 1.15; white-space: nowrap; }
.qq-start-main .qq-ico { width: 0.8em; height: 0.8em; }
.qq-start-hint { font-family: var(--num); font-size: var(--fs-xs); font-weight: 800; letter-spacing: 0.16em; color: rgba(4, 16, 31, 0.6); }

/* ---------------------------------------------------------------- 车库 */
.qq-garage { display: flex; flex-direction: column; gap: calc(var(--u) * 10); padding: calc(var(--u) * 22) var(--pad) calc(var(--u) * 26); }
.qq-garage-main {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, calc(var(--u) * 430));
  gap: calc(var(--u) * 24);
}
.qq-garage-info { display: flex; flex-direction: column; gap: calc(var(--u) * 12); min-height: 0; padding: calc(var(--u) * 18) calc(var(--u) * 26) calc(var(--u) * 20); }
.qq-garage-info > * { flex: none; }
.qq-car-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: calc(var(--u) * 8); }
.qq-car-chip {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4em;
  height: calc(var(--btn-h) * 0.9);
  padding: 0 0.9em;
  font-weight: 800;
  color: var(--dim);
  white-space: nowrap;
  transition: color 0.15s, transform 0.12s var(--ease-out);
}
.qq-car-chip::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-12deg);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(150, 185, 255, 0.18);
  transition: background 0.15s, border-color 0.15s;
}
.qq-car-chip:hover { color: #fff; }
.qq-car-chip:hover::before { border-color: rgba(var(--cyan-rgb), 0.7); }
.qq-car-chip:active { transform: scale(0.96); }
.qq-car-chip.on { color: #fff; }
.qq-car-chip.on::before {
  background: linear-gradient(100deg, rgba(var(--cyan-rgb), 0.34), rgba(47, 111, 237, 0.3));
  border-color: var(--cyan);
  box-shadow: 0 0 calc(var(--u) * 16) rgba(var(--cyan-rgb), 0.4);
}
.qq-car-chip .qq-tier { flex: none; font-size: var(--fs-sm); min-width: 1.4em; height: 1.4em; }
.qq-car-chip > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.qq-garage-info .qq-stats { gap: calc(var(--u) * 12); }
.qq-garage-info .qq-stat { font-size: var(--fs-md); }
.qq-garage-info .qq-bar { height: calc(var(--u) * 12); }
.qq-garage-info .qq-swatch { width: calc(var(--u) * 38); height: calc(var(--u) * 38); }
.qq-garage-info .qq-paints { padding: calc(var(--u) * 6); }

/* ---------------------------------------------------------------- 设置 / 说明（浮层与暂停共用） */
.qq-dim { position: absolute; inset: 0; background: rgba(4, 7, 16, 0.74); -webkit-backdrop-filter: blur(calc(var(--u) * 7)); backdrop-filter: blur(calc(var(--u) * 7)); }
.qq-overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: none;
  align-items: center;
  justify-content: center;
  padding: var(--pad);
  background: rgba(4, 7, 16, 0.8);
  -webkit-backdrop-filter: blur(calc(var(--u) * 8));
  backdrop-filter: blur(calc(var(--u) * 8));
}
.qq-overlay.qq-on { display: flex; animation: qq-fade 0.2s var(--ease-out) both; }
.qq-overlay-box { position: relative; display: flex; flex-direction: column; width: min(calc(var(--u) * 780), 100%); height: min(calc(var(--u) * 580), 100%); padding: calc(var(--u) * 22) calc(var(--u) * 30) calc(var(--u) * 22); animation: qq-pop 0.26s var(--ease-out-strong) both; }
@keyframes qq-pop { from { opacity: 0; transform: translateY(calc(var(--u) * 14)) scale(0.97); } to { opacity: 1; transform: none; } }
.qq-overlay-close { position: absolute; top: calc(var(--u) * 12); right: calc(var(--u) * 16); }
.qq-tabs { display: flex; gap: calc(var(--u) * 8); flex: none; margin-bottom: calc(var(--u) * 14); padding-right: calc(var(--u) * 110); }
.qq-tabs > button {
  position: relative;
  isolation: isolate;
  height: calc(var(--btn-h) * 0.92);
  padding: 0 1.4em;
  font-size: var(--fs-md);
  font-weight: 800;
  font-style: italic;
  letter-spacing: 0.1em;
  color: var(--dim);
  white-space: nowrap;
  transition: color 0.15s;
}
.qq-tabs > button::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-12deg);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(150, 185, 255, 0.18);
  transition: background 0.15s, border-color 0.15s;
}
.qq-tabs > button:hover { color: #fff; }
.qq-tabs > button.on { color: #04101f; }
.qq-tabs > button.on::before { background: linear-gradient(100deg, #7aeaff, #27b7ff); border-color: transparent; box-shadow: 0 0 calc(var(--u) * 18) rgba(var(--cyan-rgb), 0.45); }
.qq-tab-body { flex: 1 1 auto; min-height: 0; padding-right: calc(var(--u) * 10); }
.qq-form { display: flex; flex-direction: column; gap: calc(var(--u) * 4); }
.qq-row { display: flex; align-items: center; gap: calc(var(--u) * 18); min-height: calc(var(--btn-h) * 1.12); }
.qq-row-name { flex: none; width: 5.2em; font-size: var(--fs-md); font-weight: 700; color: #cdd9f0; white-space: nowrap; }
.qq-row-val { flex: none; width: 3em; font-family: var(--num); font-size: var(--fs-md); font-weight: 800; text-align: right; font-variant-numeric: tabular-nums; }
.qq-row .qq-seg { flex: 1 1 auto; max-width: calc(var(--u) * 380); }
.qq-row .qq-input { max-width: calc(var(--u) * 380); }
.qq-help { display: flex; flex-direction: column; gap: calc(var(--u) * 12); }
.qq-keys { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: calc(var(--u) * 8) calc(var(--u) * 22); }
.qq-key { display: flex; align-items: center; gap: 0.7em; font-size: var(--fs-md); white-space: nowrap; }
.qq-key kbd {
  flex: none;
  min-width: 2.4em;
  padding: 0.12em 0.55em;
  font-family: var(--num);
  font-size: var(--fs-sm);
  font-weight: 800;
  text-align: center;
  color: var(--text);
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(150, 185, 255, 0.32);
  border-bottom-width: 2px;
  border-radius: 5px;
}
.qq-key span { color: #cdd9f0; overflow: hidden; text-overflow: ellipsis; }
.qq-tips { display: flex; flex-direction: column; gap: calc(var(--u) * 7); }
.qq-tip { display: grid; grid-template-columns: 4.4em minmax(0, 1fr); gap: 0.9em; align-items: baseline; font-size: var(--fs-md); line-height: 1.45; }
.qq-tip b { font-weight: 800; font-style: italic; color: var(--cyan); white-space: nowrap; }
.qq-tip span { color: #d5e0f5; }
.qq-tip kbd { font-family: var(--num); font-size: 0.92em; font-weight: 800; padding: 0 0.35em; color: #fff; background: rgba(255, 255, 255, 0.1); border-radius: 4px; }

/* ---------------------------------------------------------------- 暂停 */
.qq-pause-body {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-columns: calc(var(--u) * 290) minmax(0, calc(var(--u) * 640));
  grid-template-rows: minmax(0, 1fr);
  justify-content: center;
  gap: calc(var(--u) * 40);
  padding: var(--pad);
}
.qq-pause-menu { display: flex; flex-direction: column; justify-content: center; gap: calc(var(--u) * 14); min-height: 0; }
.qq-pause-title { margin-bottom: calc(var(--u) * 12); }
.qq-pause-title span { display: block; font-size: var(--fs-2xl); font-weight: 900; font-style: italic; letter-spacing: 0.14em; text-shadow: 0 0 calc(var(--u) * 24) rgba(var(--cyan-rgb), 0.5); }
.qq-pause-title small { font-family: var(--num); font-size: var(--fs-sm); letter-spacing: 0.5em; color: var(--dim); }
.qq-pause-menu .qq-btn { height: calc(var(--btn-h) * 1.12); font-size: var(--fs-lg); justify-content: flex-start; padding-left: 1.5em; }
.qq-pause-side { display: flex; flex-direction: column; min-height: 0; padding: calc(var(--u) * 20) calc(var(--u) * 28); }

/* ---------------------------------------------------------------- 成绩 */
.qq-results-body {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(var(--u) * 20);
  padding: var(--pad);
}
.qq-results-head { display: flex; flex-direction: column; align-items: center; gap: calc(var(--u) * 4); }
.qq-results-head h2 { font-size: var(--fs-2xl); text-shadow: 0 0 calc(var(--u) * 24) rgba(var(--cyan-rgb), 0.5); }
.qq-results-head p { font-size: var(--fs-md); color: var(--dim); }
.qq-results-main { display: grid; grid-template-columns: calc(var(--u) * 300) minmax(0, calc(var(--u) * 560)); gap: calc(var(--u) * 30); align-items: stretch; min-height: 0; }
.qq-medal { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: calc(var(--u) * 2); --medal: #7fb9ff; --medal-glow: rgba(127, 185, 255, 0.5); }
.qq-medal.r1 { --medal: #ffc233; --medal-glow: rgba(255, 194, 51, 0.7); }
.qq-medal.r2 { --medal: #d3deee; --medal-glow: rgba(211, 222, 238, 0.55); }
.qq-medal.r3 { --medal: #f0a066; --medal-glow: rgba(240, 160, 102, 0.6); }
.qq-medal-no {
  font-family: var(--num);
  font-size: calc(var(--u) * 170);
  font-weight: 900;
  font-style: italic;
  line-height: 0.95;
  color: transparent;
  background: linear-gradient(180deg, #fff 15%, var(--medal) 85%);
  -webkit-background-clip: text;
  background-clip: text;
  filter: drop-shadow(0 0 calc(var(--u) * 26) var(--medal-glow));
  animation: qq-medal 0.6s var(--ease-overshoot) 0.1s both;
}
@keyframes qq-medal { from { opacity: 0; transform: scale(2.2); } to { opacity: 1; transform: none; } }
.qq-medal-title { font-size: var(--fs-xl); font-weight: 900; font-style: italic; letter-spacing: 0.4em; margin-right: -0.4em; color: var(--medal); }
.qq-results-stats { display: flex; gap: calc(var(--u) * 14); margin-top: calc(var(--u) * 16); }
.qq-results-stats > div { position: relative; isolation: isolate; padding: calc(var(--u) * 8) calc(var(--u) * 18); text-align: center; }
.qq-results-stats > div::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-10deg); background: rgba(255, 255, 255, 0.06); border: 1px solid var(--line); }
.qq-results-stats small { display: block; font-size: var(--fs-xs); color: var(--dim); letter-spacing: 0.2em; }
.qq-results-stats b { font-family: var(--num); font-size: var(--fs-lg); font-variant-numeric: tabular-nums; }
.qq-results-table { display: flex; flex-direction: column; justify-content: center; gap: calc(var(--u) * 7); padding: calc(var(--u) * 18) calc(var(--u) * 24); }
.qq-res-row {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: calc(var(--u) * 40) calc(var(--u) * 12) minmax(0, 1fr) auto;
  align-items: center;
  gap: calc(var(--u) * 14);
  height: calc(var(--u) * 46);
  padding: 0 calc(var(--u) * 18);
  animation: qq-row 0.42s var(--ease-out-strong) both;
  animation-delay: calc(var(--i, 0) * 70ms + 0.15s);
}
@keyframes qq-row { from { opacity: 0; transform: translateX(calc(var(--u) * 46)); } to { opacity: 1; transform: none; } }
.qq-res-row::before { content: ''; position: absolute; inset: 0; z-index: -1; transform: skewX(-10deg); background: rgba(255, 255, 255, 0.045); border: 1px solid transparent; }
.qq-res-row.r1::before { background: linear-gradient(90deg, rgba(255, 194, 51, 0.3), rgba(255, 194, 51, 0.05)); border-color: rgba(255, 194, 51, 0.55); }
.qq-res-row.r2::before { background: linear-gradient(90deg, rgba(211, 222, 238, 0.24), rgba(211, 222, 238, 0.04)); border-color: rgba(211, 222, 238, 0.45); }
.qq-res-row.r3::before { background: linear-gradient(90deg, rgba(240, 160, 102, 0.28), rgba(240, 160, 102, 0.05)); border-color: rgba(240, 160, 102, 0.5); }
.qq-res-row.me::before { background: linear-gradient(90deg, rgba(var(--cyan-rgb), 0.38), rgba(var(--cyan-rgb), 0.08)); border-color: var(--cyan); box-shadow: 0 0 calc(var(--u) * 16) rgba(var(--cyan-rgb), 0.35); }
.qq-res-rank { font-family: var(--num); font-size: var(--fs-xl); font-weight: 900; font-style: italic; text-align: center; font-variant-numeric: tabular-nums; }
.qq-res-row.r1 .qq-res-rank { color: #ffc233; }
.qq-res-row.r2 .qq-res-rank { color: #d3deee; }
.qq-res-row.r3 .qq-res-rank { color: #f0a066; }
.qq-res-dot { width: calc(var(--u) * 12); height: calc(var(--u) * 18); transform: skewX(-14deg); background: var(--c); }
.qq-res-name { font-size: var(--fs-md); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qq-res-name i { margin-left: 0.6em; font-size: var(--fs-xs); font-weight: 800; color: var(--cyan); letter-spacing: 0.1em; }
.qq-res-time { font-family: var(--num); font-size: var(--fs-lg); font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.qq-res-time small { font-size: 0.7em; color: var(--dim); margin-right: 0.3em; }
.qq-results-foot { display: flex; gap: calc(var(--u) * 16); }
.qq-results-foot .qq-btn { min-width: calc(var(--u) * 200); height: calc(var(--btn-h) * 1.12); font-size: var(--fs-lg); }

/* ---------------------------------------------------------------- 加载 / 错误 */
.qq-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: calc(var(--u) * 18); padding: var(--pad); text-align: center; }
.qq-load-bar { width: min(calc(var(--u) * 540), 82%); height: calc(var(--u) * 14); transform: skewX(-18deg); overflow: hidden; background: rgba(255, 255, 255, 0.08); border: 1px solid var(--line); }
.qq-load-bar > i { display: block; height: 100%; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, #2f6fed, #27d7ff 70%, #fff); transition: transform 0.25s var(--ease-out); }
.qq-load-pct { font-family: var(--num); font-size: var(--fs-xl); font-weight: 900; font-style: italic; font-variant-numeric: tabular-nums; }
.qq-load-label { min-height: 1.4em; font-size: var(--fs-md); color: var(--dim); }
.qq-load-tip { max-width: 34em; font-size: var(--fs-sm); color: var(--faint); }
.qq-err-box { display: flex; flex-direction: column; align-items: center; gap: calc(var(--u) * 16); max-width: min(calc(var(--u) * 640), 100%); padding: calc(var(--u) * 30) calc(var(--u) * 40); }
.qq-err-icon { width: calc(var(--u) * 56); height: calc(var(--u) * 56); color: var(--pink); filter: drop-shadow(0 0 calc(var(--u) * 14) rgba(255, 61, 127, 0.7)); }
.qq-err-box h2 { font-size: var(--fs-xl); }
.qq-err-msg { font-size: var(--fs-md); line-height: 1.6; color: #d5e0f5; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
.qq-err-actions { display: flex; gap: calc(var(--u) * 12); flex-wrap: wrap; justify-content: center; }

/* ---------------------------------------------------------------- 联机大厅 */
.qq-lobby { display: flex; flex-direction: column; }
.qq-lobby-head { position: relative; z-index: 2; flex: none; display: flex; align-items: center; gap: calc(var(--u) * 18); height: calc(var(--u) * 64); padding: 0 var(--pad); }
.qq-lobby-head h2 { font-size: var(--fs-xl); }
.qq-lobby-slot { position: relative; z-index: 1; flex: 1 1 auto; min-height: 0; overflow: hidden; }
.qq-lobby-slot > * { position: absolute; inset: 0; }
.qq-lobby-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: calc(var(--u) * 14); color: var(--dim); font-size: var(--fs-lg); font-weight: 800; }
.qq-lobby-empty .qq-ico { width: calc(var(--u) * 52); height: calc(var(--u) * 52); color: var(--faint); }

/* ---------------------------------------------------------------- 手机横屏 */
.qq-compact .qq-menu,
.qq-compact .qq-garage { gap: calc(var(--u) * 6); padding-top: calc(var(--u) * 10); padding-bottom: calc(var(--u) * 12); }
.qq-compact .qq-menu-head,
.qq-compact .qq-sub-head { height: calc(var(--u) * 46); }
.qq-compact .qq-logo-main { font-size: calc(var(--u) * 36); }
.qq-compact .qq-logo-tag { font-size: calc(var(--u) * 24); }
.qq-compact .qq-logo-sub { display: none; }
.qq-compact .qq-menu-main { grid-template-columns: minmax(0, calc(var(--u) * 340)) minmax(0, 1fr); gap: calc(var(--u) * 18); }
.qq-compact .qq-menu-right { display: none; }
.qq-compact .qq-menu-left { gap: calc(var(--u) * 12); }
.qq-compact .qq-set { flex-direction: row; align-items: center; gap: calc(var(--u) * 14); padding: calc(var(--u) * 10) calc(var(--u) * 20); }
.qq-compact .qq-set .qq-label { flex: none; width: 2.9em; }
.qq-compact .qq-set .qq-seg { flex: 1 1 auto; }
.qq-compact .qq-set-hint { display: none; }
.qq-compact .qq-menu-foot { height: calc(var(--u) * 124); grid-template-columns: minmax(0, 1fr) calc(var(--u) * 232); gap: calc(var(--u) * 16); }
.qq-compact .qq-tracks { gap: calc(var(--u) * 12); padding-top: calc(var(--u) * 4); }
.qq-compact .qq-track { flex-basis: calc(var(--u) * 176); padding: calc(var(--u) * 6) calc(var(--u) * 16) calc(var(--u) * 6); }
.qq-compact .qq-start { padding: 0 calc(var(--u) * 22); }
.qq-compact .qq-start-main { font-size: calc(var(--u) * 34); }
.qq-compact .qq-start-hint { display: none; }
.qq-compact .qq-arrow { width: calc(var(--u) * 48); height: calc(var(--u) * 48); top: 40%; }
.qq-compact .qq-stage-canvas { inset: 0; }
.qq-compact .qq-stage-foot { left: 0; transform: none; flex-direction: row; align-items: center; gap: calc(var(--u) * 18); }
.qq-compact .qq-stage-garage { display: inline-flex; }
.qq-compact .qq-garage-main { grid-template-columns: minmax(0, 1fr) minmax(0, calc(var(--u) * 400)); gap: calc(var(--u) * 16); }
.qq-compact .qq-garage-info { gap: calc(var(--u) * 8); padding: calc(var(--u) * 12) calc(var(--u) * 22) calc(var(--u) * 12); }
.qq-compact .qq-car-desc { display: none; }
.qq-compact .qq-garage-info .qq-stats { gap: calc(var(--u) * 7); }
.qq-compact .qq-garage-info .qq-swatch { width: calc(var(--u) * 34); height: calc(var(--u) * 34); }
.qq-compact .qq-pause-body { grid-template-columns: calc(var(--u) * 260) minmax(0, calc(var(--u) * 600)); gap: calc(var(--u) * 28); }
.qq-compact .qq-pause-menu { gap: calc(var(--u) * 10); }
.qq-compact .qq-row { min-height: calc(var(--btn-h) * 0.96); }
.qq-compact .qq-results-body { gap: calc(var(--u) * 10); }
.qq-compact .qq-results-main { grid-template-columns: calc(var(--u) * 250) minmax(0, calc(var(--u) * 520)); gap: calc(var(--u) * 22); }
.qq-compact .qq-medal-no { font-size: calc(var(--u) * 120); }
.qq-compact .qq-results-stats { margin-top: calc(var(--u) * 8); }
.qq-compact .qq-res-row { height: calc(var(--u) * 36); }
.qq-compact .qq-results-table { gap: calc(var(--u) * 5); padding: calc(var(--u) * 12) calc(var(--u) * 20); }
.qq-compact .qq-lobby-head { height: calc(var(--u) * 54); }
`;
