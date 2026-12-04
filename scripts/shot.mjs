#!/usr/bin/env node
/**
 * 用 agent-browser 给页面截图。
 * 用法：node scripts/shot.mjs <url> <输出.png> [--wait 1500] [--size 1280x720] [--eval "js 表达式"] [--session 名字]
 * 页面准备好之后应把 window.__ready 设为 true（dev 目录下的页面都这么做）。
 * 每次调用用独立的浏览器会话，结束时只关自己的。
 */
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const url = args[0];
const out = args[1];
if (!url || !out) {
  console.error('用法：node scripts/shot.mjs <url> <输出.png> [--wait 毫秒] [--size 宽x高] [--eval "js"] [--session 名字]');
  process.exit(2);
}
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const wait = Number(opt('--wait', '1200'));
const [w, h] = opt('--size', '1280x720').split('x').map(Number);
const session = opt('--session', `shot-${process.pid}`);
const ab = (a) => execFileSync('agent-browser', ['--session', session, ...a], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });

let code = 0;
try {
  ab(['open', url]);
  ab(['set', 'viewport', String(w), String(h)]);
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    ready = ab(['eval', 'String(window.__ready === true)']).includes('true');
    if (!ready) ab(['wait', '500']);
  }
  if (!ready) console.error('警告：页面 40 秒内没有把 window.__ready 设为 true');
  const js = opt('--eval', '');
  if (js) console.log('eval →', ab(['eval', js]).trim());
  ab(['wait', String(wait)]);
  ab(['screenshot', out]);
  console.log('已保存', out);
} catch (e) {
  console.error('截图失败：', e.message);
  code = 1;
} finally {
  try {
    ab(['close']);
  } catch {
    // 会话可能已经关了
  }
}
process.exit(code);
