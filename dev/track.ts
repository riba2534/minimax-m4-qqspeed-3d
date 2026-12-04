/**
 * 赛道预览页（只在开发时用，不进生产构建）。
 *
 *   /dev/track.html?id=<赛道 id>&view=fly&s=0&d=0&h=5&speed=45&q=medium
 *     相机沿赛道飞行。s 起始弧长，d 横向偏移，h 离地高度，speed 飞行速度（0 = 静止）。
 *   /dev/track.html?id=<赛道 id>&view=top
 *     俯视全图（x 向右，z 向下，和 track-check 的字符画方向一致）。
 *   /dev/track.html?id=<赛道 id>&view=chase&t=20
 *     脚本车手开一辆车跑 t 秒后，用追尾相机看。t 越大起跑越远。
 *   /dev/track.html?id=<赛道 id>&view=free&pos=x,y,z&look=x,y,z
 *     任意机位。
 *
 * 页面渲染出第一帧后把 window.__ready 设为 true，配合 scripts/shot.mjs 截图。
 */
import * as THREE from 'three';
import { buildCarModel, CAR_SPECS } from '../src/cars';
import { Rng, hashString } from '../src/core/rng';
import { CarVisual } from '../src/render/carVisual';
import { ChaseCamera } from '../src/render/chaseCamera';
import { Gfx } from '../src/render/gfx';
import { applyTheme } from '../src/render/sky';
import { buildTrackVisual } from '../src/render/trackMesh';
import { BotDriver } from '../src/sim/bot';
import { PHYS } from '../src/sim/physics';
import { Race } from '../src/sim/race';
import { buildTrack } from '../src/sim/trackBuilder';
import type { Quality } from '../src/sim/types';
import { getTrackDef } from '../src/tracks';

const q = new URLSearchParams(location.search);
const num = (key: string, def: number): number => {
  const v = q.get(key);
  return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : def;
};
const id = q.get('id') ?? 'example';
const view = q.get('view') ?? 'fly';
const quality = (q.get('q') ?? 'medium') as Quality;

const def = getTrackDef(id);
if (!def) throw new Error(`没有赛道「${id}」`);
const track = buildTrack(def);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info') as HTMLDivElement;
const gfx = new Gfx(canvas, quality);
const env = applyTheme(gfx.scene, gfx.renderer, def.theme, quality);
const tv = buildTrackVisual(track, def.theme, quality);
gfx.scene.add(tv.group);
const scenery = def.buildScenery({
  scene: gfx.scene,
  track,
  quality,
  rng: new Rng(hashString(def.id)),
  trackGroup: tv.group,
});

let s = num('s', 0);
const d = num('d', 0);
const h = num('h', 5);
const speed = num('speed', 45);
const focus = new THREE.Vector3();
const look = new THREE.Vector3();

let race: Race | null = null;
let visual: CarVisual | null = null;
let cam: ChaseCamera | null = null;
let bot: BotDriver | null = null;

if (view === 'chase') {
  race = new Race({
    track,
    mode: 'speed',
    laps: 99,
    racers: [{ name: 'bot', kind: 'player', spec: CAR_SPECS[1]!, paint: CAR_SPECS[1]!.defaultPaint }],
  });
  race.startCountdown();
  const p = race.player!;
  bot = new BotDriver();
  const pre = num('t', 0);
  for (let i = 0; i < pre / PHYS.DT; i++) {
    if (race.phase === 'racing') Object.assign(p.input, bot.update(p.state, track, PHYS.DT));
    race.step(PHYS.DT);
    race.drainEvents();
  }
  const model = buildCarModel(p.spec, p.paint);
  gfx.scene.add(model.root);
  visual = new CarVisual(model);
  visual.sync(p.state);
  cam = new ChaseCamera(gfx.camera);
  cam.snap(p.state);
} else if (view === 'top') {
  const b = track.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const size = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
  gfx.camera.position.set(cx, size * 1.05 + 20, cz);
  gfx.camera.up.set(0, 0, -1);
  gfx.camera.lookAt(cx, 0, cz);
} else if (view === 'free') {
  const pos = (q.get('pos') ?? '0,50,0').split(',').map(Number);
  const lk = (q.get('look') ?? '0,0,0').split(',').map(Number);
  gfx.camera.position.set(pos[0]!, pos[1]!, pos[2]!);
  gfx.camera.lookAt(lk[0]!, lk[1]!, lk[2]!);
}

window.addEventListener('resize', () => gfx.resize());

let last = performance.now();
let frames = 0;
let fps = 0;
const frame = (now: number): void => {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (dt > 0) fps += (1 / dt - fps) * 0.1;

  if (view === 'fly') {
    s = (s + speed * dt) % track.length;
    track.worldAt(s, d, focus);
    track.worldAt(s + 28, d, look);
    gfx.camera.position.set(focus.x, focus.y + h, focus.z);
    gfx.camera.lookAt(look.x, look.y + h * 0.4, look.z);
  } else if (race && visual && cam && bot) {
    const p = race.player!;
    if (race.phase === 'racing') Object.assign(p.input, bot.update(p.state, track, PHYS.DT));
    visual.save();
    race.step(PHYS.DT);
    race.drainEvents();
    visual.sync(p.state);
    visual.update(p.state, 1, dt, track);
    cam.update(p.state, track, dt, p.state.nitroTime > 0 ? 1 : 0);
    focus.x = p.state.x;
    focus.y = p.state.y;
    focus.z = p.state.z;
  }

  tv.update(dt);
  scenery?.update?.(dt, gfx.camera);
  // 俯视和自由机位时阴影跟着赛道走，跑道起点取当前 s
  if (view === 'top' || view === 'free') track.worldAt(s, 0, look);
  env.update(gfx.camera, view === 'top' || view === 'free' ? look : focus);
  gfx.render(dt);

  frames++;
  if (frames === 3) (window as unknown as { __ready: boolean }).__ready = true;
  info.textContent = `${def.name} (${id})  ${view}  ${track.length.toFixed(0)} m  ${fps.toFixed(0)} fps\n${gfx.renderer.info.render.calls} calls  ${(gfx.renderer.info.render.triangles / 1000).toFixed(0)}k tris`;
};
requestAnimationFrame(frame);
