#!/usr/bin/env node
/**
 * 冒烟测试：打开页面 → 点「开始比赛」→ 合成按键开一段 → 定时截图 + 收集报错。
 * 用法：node scripts/smoke.mjs <url> <输出目录> [--size 1280x720] [--drive 12] [--session 名字] [--start "文字"]
 *   --drive  给油行驶的秒数（不含倒计时）
 *   --start  开始按钮上的文字，默认匹配「开始比赛 / 开始竞速 / 开赛 / 出发」
 * 页面有未捕获错误时退出码为 1。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const url = args[0];
const outDir = args[1];
if (!url || !outDir) {
  console.error('用法：node scripts/smoke.mjs <url> <输出目录> [--size 宽x高] [--drive 秒] [--session 名字] [--start 文字]');
  process.exit(2);
}
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const [w, h] = opt('--size', '1280x720').split('x').map(Number);
const drive = Number(opt('--drive', '12'));
const session = opt('--session', `smoke-${process.pid}`);
const startText = opt('--start', '开始比赛|开始竞速|开赛|出发');
const ab = (a) => execFileSync('agent-browser', ['--session', session, ...a], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
const sleep = (ms) => ab(['wait', String(ms)]);
const key = (type, code) =>
  ab(['eval', `window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${code}', bubbles: true })), '${type} ${code}'`]);

mkdirSync(outDir, { recursive: true });
const log = [];
const note = (msg) => {
  console.log(msg);
  log.push(msg);
};

let code = 0;
try {
  ab(['open', url]);
  ab(['set', 'viewport', String(w), String(h)]);
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    ready = ab(['eval', 'String(window.__ready === true)']).includes('true');
    if (!ready) sleep(500);
  }
  note(`页面就绪：${ready}`);

  const clickJs = `(() => { const re = /${startText}/; const els = [...document.querySelectorAll('button, [role="button"], a, [data-act], [class*="btn"]')]; const el = els.find((e) => re.test((e.textContent || '').trim())); if (!el) return 'no-start-button'; el.click(); return 'clicked: ' + (el.textContent || '').trim().slice(0, 24); })()`;
  note(`点击开始：${ab(['eval', clickJs]).trim()}`);
  sleep(2500);
  ab(['screenshot', join(outDir, '1-countdown.png')]);

  key('keydown', 'ArrowUp');
  sleep(4000);
  ab(['screenshot', join(outDir, '2-driving.png')]);
  sleep(Math.max(0, drive - 4) * 1000);
  ab(['screenshot', join(outDir, '3-driving.png')]);
  key('keyup', 'ArrowUp');

  const errors = ab(['errors']).trim();
  const consoleLog = ab(['console']).trim();
  note(`页面错误：\n${errors || '（无）'}`);
  note(`控制台：\n${consoleLog || '（无）'}`);
  writeFileSync(join(outDir, 'smoke.log'), log.join('\n') + '\n');
  if (errors && !/no errors|0 errors|\[\]/i.test(errors)) code = 1;
} catch (e) {
  console.error('冒烟测试失败：', e.message);
  code = 1;
} finally {
  try {
    ab(['close']);
  } catch {
    // 会话可能已经关了
  }
}
process.exit(code);
