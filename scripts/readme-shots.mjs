#!/usr/bin/env node
/**
 * 生成 README 里的截图，写到 docs/images/（JPEG）。
 *
 * 用法：
 *   pnpm build && pnpm preview --port 5191          # 一个终端
 *   cd worker && pnpm exec wrangler dev --port 8787 # 另一个终端（联机大厅和观战两张图要用）
 *   node scripts/readme-shots.mjs [页面地址] [输出目录] [分组]
 * 分组是 menu,tracks,mobile,results,online 的逗号组合，不写就全跑。
 *
 * 截图用 agent-browser，和 scripts/smoke.mjs、scripts/shot.mjs 一样。
 * 赛道图每条各截两个时刻（candidates/ 里），挑一张改名成 <赛道>.jpg 放进 docs/images/。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const url = (process.argv[2] ?? 'http://127.0.0.1:5191/').replace(/\/+$/, '');
const outDir = process.argv[3] ?? 'docs/images';
const only = process.argv[4] ? process.argv[4].split(',') : null;
const want = (group) => !only || only.includes(group);
const tmpDir = join(outDir, 'candidates');
mkdirSync(tmpDir, { recursive: true });

const ab = (s, a) => execFileSync('agent-browser', ['--session', s, ...a], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
const ev = (s, js) => ab(s, ['eval', js]).trim();
const sleep = (s, ms) => ab(s, ['wait', String(ms)]);
const vis = (s, sel) => ev(s, `(() => { const e = document.querySelector('${sel}'); return !!e && e.getBoundingClientRect().width > 0; })()`).includes('true');
const waitFor = (s, sel, ms = 30000) => {
  for (let t = 0; t < ms; t += 250) {
    if (vis(s, sel)) return true;
    sleep(s, 250);
  }
  return false;
};
const click = (s, sel) => ev(s, `(() => { const e = document.querySelector('${sel}'); if (!e) return 'not-found'; e.click(); return 'clicked'; })()`);
const clickText = (s, re) =>
  ev(s, `(() => { const b = [...document.querySelectorAll('button')].find((e) => /${re}/.test(e.textContent || '')); if (!b) return 'not-found'; b.click(); return 'clicked'; })()`);
const note = (m) => console.log(m);

/** 把截图从 PNG 转成 JPEG（macOS 自带 sips）；没有 sips 就保留 PNG */
function shot(s, name) {
  const png = join(tmpDir, `${name}.png`);
  ab(s, ['screenshot', png]);
  const jpg = join(outDir, `${name}.jpg`);
  try {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', png, '--out', jpg], { stdio: 'ignore' });
    rmSync(png);
  } catch {
    renameSync(png, join(outDir, `${name}.png`));
    note(`  （没有 sips，保留 ${name}.png）`);
  }
  note(`  已保存 ${jpg}`);
}

/** 打开页面；sel / set 先写进 localStorage（菜单选择、触屏开关），再进游戏 */
function open(s, path, { sel, set, size = [1280, 720] } = {}) {
  if (sel || set) {
    ab(s, ['open', `${url}/favicon.svg`]);
    if (sel) ev(s, `localStorage.setItem('qqspeed3d.selections.v1', ${JSON.stringify(JSON.stringify(sel))})`);
    if (set) ev(s, `localStorage.setItem('qqspeed3d.settings.v1', ${JSON.stringify(JSON.stringify(set))})`);
  }
  ab(s, ['open', `${url}${path}`]);
  ab(s, ['set', 'viewport', String(size[0]), String(size[1])]);
  for (let i = 0; i < 120; i++) {
    if (ev(s, 'String(window.__ready === true)').includes('true')) return true;
    sleep(s, 500);
  }
  throw new Error(`${s} 页面没就绪`);
}

/** 比赛计时（秒）；还没开始是 0 */
function raceTime(s) {
  // agent-browser 的 eval 会给字符串结果加引号，先去掉再匹配
  const t = ev(s, `(() => { const e = document.querySelector('.qq-time'); return e ? e.textContent.trim() : ''; })()`).replace(/^"|"$/g, '');
  const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

function waitRaceTime(s, sec, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (raceTime(s) >= sec) return true;
    sleep(s, 200);
  }
  return false;
}

const SEL = (trackId, carId, paint, laps = 2) => ({ mode: 'speed', trackId, carId, paint, difficulty: 'normal', laps });
const TRACKS = [
  { id: 'sakura-avenue', car: 'thunder', paint: '#ffcc00', at: [9, 24] },
  { id: 'seaside-hairpin', car: 'bluebird', paint: '#2f8cff', at: [8, 22] },
  { id: 'neon-city', car: 'nightowl', paint: '#7b2ff7', at: [9, 26] },
  { id: 'frostfire-canyon', car: 'firefly', paint: '#7cff4f', at: [9, 24] },
];
const sessions = [];
const S = (name) => {
  sessions.push(name);
  return name;
};

try {
if (want('menu')) {
    // ---- 菜单、车库
    note('菜单、车库');
    const m = S('shots-menu');
    open(m, '/?quality=high');
    sleep(m, 2500);
    shot(m, 'menu');
    note(`  车库：${clickText(m, '车库')}`);
    sleep(m, 2500);
    shot(m, 'garage');
    ab(m, ['close']);

}
if (want('tracks')) {
    // ---- 四条赛道：各截两个时刻
    for (const t of TRACKS) {
      note(`赛道 ${t.id}`);
      const s = S(`shots-${t.id}`);
      open(s, '/?demo=1&autostart=1&quality=high', { sel: SEL(t.id, t.car, t.paint), size: [1600, 900] });
      waitFor(s, '.qq-hud');
      for (const sec of t.at) {
        waitRaceTime(s, sec);
        shot(s, `${t.id}-${sec}s`);
      }
      ab(s, ['close']);
    }

}
if (want('mobile')) {
    // ---- 手机横屏（触屏按键）
    note('手机横屏');
    const p = S('shots-phone');
    open(p, '/?demo=1&autostart=1', {
      sel: SEL('sakura-avenue', 'tianshu', '#ff3d7f'),
      set: { quality: 'medium', master: 0.8, music: 0.6, sfx: 0.9, touch: true, showFps: false, name: '车手' },
      size: [844, 390],
    });
    waitFor(p, '.qq-hud');
    waitRaceTime(p, 7);
    shot(p, 'mobile');
    ab(p, ['close']);

}
if (want('results')) {
    // ---- 成绩界面（1 圈，约 40 秒）
    note('成绩界面');
    const r = S('shots-results');
    open(r, '/?demo=1&autostart=1&quality=high', { sel: SEL('sakura-avenue', 'thunder', '#ffcc00', 1) });
    waitFor(r, '.qq-results', 150000);
    sleep(r, 1500);
    shot(r, 'results');
    ab(r, ['close']);

}
if (want('online')) {
    // ---- 联机：大厅（两个人）、观战（第三个中途加入）
    note('联机大厅、观战');
    const net = '?net=ws://127.0.0.1:8787/ws';
    const a = S('shots-a');
    const b = S('shots-b');
    const c = S('shots-c');
    open(a, `/${net}&quality=high`);
    clickText(a, '联机');
    waitFor(a, '.nl-root');
    click(a, '.nl-root [data-act="laps-"]');
    click(a, '.nl-root [data-act="create"]');
    waitFor(a, '.nl-root [data-act="start"]');
    open(b, `/${net}`);
    clickText(b, '联机');
    waitFor(b, '.nl-root');
    click(b, '.nl-root [data-act="refresh"]');
    waitFor(b, '.nl-root [data-act="join"]');
    click(b, '.nl-root [data-act="join"]');
    waitFor(b, '.nl-root [data-act="ready"]');
    click(b, '.nl-root [data-act="ready"]');
    sleep(a, 1500);
    shot(a, 'lobby');
    click(a, '.nl-root [data-act="start"]');
    waitFor(a, '.qq-hud');
    waitFor(b, '.qq-hud');
    waitRaceTime(a, 4);
    open(c, `/${net}`);
    clickText(c, '联机');
    waitFor(c, '.nl-root');
    click(c, '.nl-root [data-act="refresh"]');
    waitFor(c, '.nl-root [data-act="join"]');
    click(c, '.nl-root [data-act="join"]');
    waitFor(c, '.qq-hud');
    waitRaceTime(c, 3);
    shot(c, 'spectate');

}} catch (e) {
  note(`失败：${e.message}`);
  process.exitCode = 1;
} finally {
  for (const s of sessions) {
    try {
      ab(s, ['close']);
    } catch {
      // 会话可能没开起来
    }
  }
  if (existsSync(tmpDir) && !process.exitCode) note(`候选图在 ${tmpDir}，挑一张改名成 <赛道>.jpg 放进 ${outDir}`);
}
