/**
 * 特效开发页（只在开发时用，不进生产构建）。
 *
 *   /dev/vfx.html?fx=drift|nitro|boost|wall|land|shield|stun|item|countdown|finish|all
 *     &q=low|medium|high      画质
 *     &theme=day|night        白天 / 夜景主题（看泛光在两种场景下的表现）
 *     &post=0                 关掉后期，和开着后期对比
 *     &cam=race|intro|finish  相机模式
 *     &view=chase|side|front|top|back|tail  机位：追尾 / 侧面 / 车头前方 / 俯视 / 身后远看 / 身后高处看胎痕收尾
 *     &warm=0                 不预热（对比第一次漂移时是否当场编译着色器）
 *     &boxes=0                清掉道具箱（粒子网格在第一次漂移前保持不可见）
 *     &s=米                   玩家车的起始位置（默认 30；起点附近 spline 略带弯度，120 米处是纯直道）
 *     &kind=mini|pad          fx=boost 时喷的种类
 *     &t=秒                   先预演这么久再开始渲染（截图时直接看到稳定后的画面）
 *     &freeze=1               预演结束后停住时间（截图稳定）
 *
 * 一块平地 + 一辆占位车，按 URL 参数把车摆成各种状态并触发对应事件。
 * 左上角打印粒子数和 draw call；渲染出第一帧后把 window.__ready 设为 true。
 */
import * as THREE from 'three';
import { buildCarModel, CAR_SPECS } from '../src/cars';
import { CarVisual } from '../src/render/carVisual';
import { ChaseCamera } from '../src/render/chaseCamera';
import { createEffects } from '../src/render/effects';
import { Gfx } from '../src/render/gfx';
import { applyTheme } from '../src/render/sky';
import { buildTrackVisual } from '../src/render/trackMesh';
import type { Racer } from '../src/sim/racer';
import { Race } from '../src/sim/race';
import { buildTrack } from '../src/sim/trackBuilder';
import { createVehicleState, type ItemId, type Quality, type RaceEvent, type VehicleState } from '../src/sim/types';
import { EXAMPLE_THEME } from '../src/tracks/_example';
import type { SceneryContext, SceneryHandle, TrackDef, TrackTheme } from '../src/tracks/types';

const q = new URLSearchParams(location.search);
const fx = q.get('fx') ?? 'drift';
const quality = (q.get('q') ?? 'medium') as Quality;
const night = q.get('theme') === 'night';
const camMode = (q.get('cam') ?? (fx === 'countdown' ? 'intro' : fx === 'finish' ? 'finish' : 'race')) as 'intro' | 'race' | 'finish';
const view = q.get('view') ?? 'chase';
const boostKind = q.get('kind') === 'pad' ? 'pad' : 'mini';
const preRoll = Number(q.get('t') ?? 0);
const freeze = q.get('freeze') === '1';
const warm = q.get('warm') !== '0';

const NIGHT_THEME: TrackTheme = {
  ...EXAMPLE_THEME,
  sky: { zenith: 0x05060f, horizon: 0x1a1030, nadir: 0x05060f, sunDir: [0.3, 0.5, -0.4], sunColor: 0x8899ff, sunSize: 0.0, stars: 0.8, clouds: 0, cloudColor: 0x000000 },
  fog: { color: 0x120a24, near: 120, far: 900 },
  light: { sun: 0x8fa8ff, sunIntensity: 0.5, hemiSky: 0x3344aa, hemiGround: 0x221133, hemiIntensity: 0.6 },
  road: { asphalt: '#1b1d26', line: '#e8e8f0', edge: '#ff2d95', center: 'dashed' },
  wall: { base: '#171922', stripe: '#ff2d95', neon: 0x22e6ff, height: 1.1, style: 'neon' },
  ground: { color: '#0c0d14', y: -0.6 },
  exposure: 1.15,
  bloom: { strength: 0.95, radius: 0.7, threshold: 0.6 },
};

const theme = night ? NIGHT_THEME : EXAMPLE_THEME;

const devTrack: TrackDef = {
  id: 'vfx-dev',
  name: '特效试验场',
  nameEn: 'VFX',
  tagline: '开发用',
  difficulty: 1,
  laps: 99,
  theme,
  // 两条直道 + 两个半圆弯：直道上试氮气，弯里试漂移
  points: [
    { x: 0, z: 0 },
    { x: 0, z: 100 },
    { x: 0, z: 200 },
    { x: 45, z: 245 },
    { x: 90, z: 200 },
    { x: 90, z: 100 },
    { x: 90, z: 0 },
    { x: 45, z: -45 },
  ],
  features: [
    { type: 'itemRow', at: 0.6, count: 4 },
    { type: 'itemRow', at: 4.6, count: 4 },
    { type: 'boost', at: 1.5 },
  ],
  buildScenery(ctx: SceneryContext): SceneryHandle {
    const geo = new THREE.PlaneGeometry(3000, 3000);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: this.theme.ground.color, roughness: 1 });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.set(45, this.theme.ground.y, 100);
    ground.receiveShadow = true;
    ctx.scene.add(ground);
    return {
      dispose() {
        ctx.scene.remove(ground);
        geo.dispose();
        mat.dispose();
      },
    };
  },
};

const track = buildTrack(devTrack);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info') as HTMLDivElement;
const gfx = new Gfx(canvas, quality);
if (q.get('post') === '0') gfx.post = null;
gfx.setTheme(theme);
const env = applyTheme(gfx.scene, gfx.renderer, theme, quality);
const tv = buildTrackVisual(track, theme, quality);
gfx.scene.add(tv.group);
const scenery = devTrack.buildScenery({ scene: gfx.scene, track, quality, rng: null as never, trackGroup: tv.group });
const effects = createEffects({ scene: gfx.scene, track, theme, quality });

// 道具系统要真的 ItemSystem（道具箱位置来自赛道特征），但比赛本身不推进
const itemRace = new Race({ track, mode: 'item', laps: 99, racers: [{ name: 'dev', kind: 'player', spec: CAR_SPECS[1]!, paint: CAR_SPECS[1]!.defaultPaint }] });
const items = itemRace.items;
// boxes=0：清掉道具箱，粒子网格在第一次漂移前一直不可见（验证着色器预热用）
if (q.get('boxes') === '0') items.boxes.length = 0;

interface DevCar {
  racer: Racer;
  st: VehicleState;
  visual: CarVisual;
  s: number;
  d: number;
  v: number;
  /** 离地高度 */
  air: number;
  /** 已经腾空多久 */
  airT: number;
}

function makeCar(id: number, specIndex: number, s0: number, d0: number): DevCar {
  const spec = CAR_SPECS[specIndex]!;
  const st = createVehicleState();
  const racer: Racer = {
    id,
    name: `dev${id}`,
    kind: id === 0 ? 'player' : 'ai',
    spec,
    paint: spec.defaultPaint,
    state: st,
    item: null,
    step(): void {},
    displace(): void {},
    placeOnGrid(): void {},
  };
  const model = buildCarModel(spec, spec.defaultPaint);
  gfx.scene.add(model.root);
  const visual = new CarVisual(model);
  effects.attachVehicle(id, model, { isPlayer: id === 0 });
  return { racer, st, visual, s: s0, d: d0, v: 0, air: 0, airT: 0 };
}

// 倒计时演示：停在起点线后面，和真实发车格一样
const startS = Number(q.get('s') ?? NaN);
const player = makeCar(0, 1, Number.isFinite(startS) ? startS : fx === 'countdown' ? track.length - 22 : fx === 'finish' ? track.length - 45 : 30, 0);
// 道具演示里被追踪弹命中的目标车，在玩家前方
const target = makeCar(1, 3, 78, 0);
const showTarget = fx === 'item' || fx === 'all';
// 过圈 / 冲线演示里另一辆车也冲线（它不画出来），用来验证「别的车冲线」的礼花
target.visual.model.root.visible = showTarget;
const racers: Racer[] = showTarget || fx === 'finish' ? [player.racer, target.racer] : [player.racer];

if (warm) effects.warmup(gfx.renderer);

const cam = new ChaseCamera(gfx.camera);
const frame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
const p3 = { x: 0, y: 0, z: 0 };
let clock = 0;
let timer = 0;
let itemStep = 0;
let missile: { id: number; life: number } | null = null;
let nextId = 9000;
let finished = false;
let lapDone = false;

const emit = (ev: RaceEvent): void => effects.onEvent(ev, racers);

// 固定机位：相机相对车身的位置（side 向右为正，fwd 向前为正）和注视点（look 沿车身方向）
const VIEWS: Record<string, { side: number; fwd: number; up: number; look: number }> = {
  side: { side: 6.5, fwd: 0.5, up: 1.7, look: 0.5 },
  front: { side: 0, fwd: 7, up: 1.7, look: 0.5 },
  top: { side: 0.01, fwd: 0, up: 14, look: 0.5 },
  back: { side: 0, fwd: -20, up: 5.5, look: 0.5 },
  tail: { side: 0, fwd: -24, up: 11, look: -9 },
};

function poseCar(c: DevCar, dt: number): void {
  const st = c.st;
  const f = track.frameAt(c.s, frame);
  const h = Math.atan2(f.tx, f.tz);
  const turning = Math.abs(f.curv) > 1 / 200;
  let slip = 0;
  if ((fx === 'drift' || fx === 'all') && turning) slip = f.curv > 0 ? -0.62 : 0.62;
  if (fx === 'stun') slip = Math.sin(clock * 9) * 0.9;
  track.worldAt(c.s, c.d, p3);
  st.x = p3.x;
  st.z = p3.z;
  st.y = p3.y + c.air;
  st.heading = h + slip;
  st.velAng = h;
  st.vx = Math.sin(h) * c.v;
  st.vz = Math.cos(h) * c.v;
  st.vy = 0;
  st.speed = c.v;
  st.fwdSpeed = c.v * Math.cos(slip);
  st.slip = slip;
  st.grounded = c.air <= 0;
  st.airTime = c.air > 0 ? 0.5 : 0;
  st.idx = Math.floor(c.s / track.ds) % track.n;
  st.s = c.s;
  st.d = c.d;
  st.drifting = slip !== 0 && fx !== 'stun';
  st.driftDir = slip < 0 ? 1 : -1;
  st.steer = turning ? Math.sign(f.curv) : 0;
  st.throttle = true;
  c.visual.save();
  c.visual.sync(st);
  c.visual.update(st, 1, dt, track);
}

function step(dt: number): void {
  clock += dt;
  timer += dt;
  const st = player.st;

  // ---- 持续状态
  const targetV = fx === 'nitro' ? 70 : fx === 'boost' ? 52 : fx === 'countdown' ? (finished ? 30 : 0) : fx === 'stun' ? 14 : fx === 'shield' ? 22 : 36;
  player.v += (targetV - player.v) * Math.min(1, dt * 2.5);
  player.s = (player.s + player.v * dt) % track.length;
  target.v += ((fx === 'item' || fx === 'all' ? 34 : 0) - target.v) * Math.min(1, dt * 2.5);
  target.s = (target.s + target.v * dt) % track.length;

  st.nitroTime = fx === 'nitro' || fx === 'all' ? 99 : 0;
  st.boostTime = fx === 'boost' ? 99 : 0;
  st.boostKind = fx === 'boost' ? boostKind : null;
  st.shield = fx === 'shield' || fx === 'all' ? 99 : 0;
  st.stun = fx === 'stun' ? 99 : 0;
  st.shock = fx === 'stun' ? 99 : 0;
  st.magnet = fx === 'all' && Math.floor(clock / 3) % 3 === 2 ? 1 : 0;

  // ---- 一次性事件
  switch (fx) {
    case 'boost':
      if (timer > 1.1) {
        timer = 0;
        emit({ type: 'boost', racer: 0, kind: boostKind });
      }
      break;
    case 'nitro':
      if (timer > 2.2) {
        timer = 0;
        emit({ type: 'boost', racer: 0, kind: 'nitro' });
      }
      break;
    case 'wall':
      if (timer > 0.6) {
        timer = 0;
        const f = track.frameAt(player.s, frame);
        emit({ type: 'wallHit', racer: 0, intensity: 14, side: 1, x: st.x + f.rx * 1.05, z: st.z + f.rz * 1.05 });
        emit({ type: 'boost', racer: 0, kind: 'wall' });
      }
      break;
    case 'land':
      if (timer > 1.5) {
        timer = 0;
        player.air = 0.01;
        player.airT = 0;
        emit({ type: 'takeoff', racer: 0 });
      }
      break;
    case 'shield':
      if (timer > 2) {
        timer = 0;
        emit({ type: 'shieldBlock', racer: 0 });
      }
      break;
    case 'countdown':
      if (timer > 1) {
        timer = 0;
        const n = Math.round(clock);
        if (n <= 3) emit({ type: 'countdown', n: Math.max(1, 4 - n) });
        else if (!finished) {
          finished = true;
          emit({ type: 'go' });
        }
      }
      break;
    case 'finish':
      // 车从起点线前 45 米出发：1.2 秒时离线约 15 米（过圈礼花在两侧门柱上），1.55 秒时压线
      if (clock > 1.2 && !lapDone) {
        lapDone = true;
        emit({ type: 'lap', racer: 0, lap: 1, lapTime: 40, best: true });
        emit({ type: 'finish', racer: 1, time: 79, rank: 2 });
      }
      if (clock > 1.55 && !finished) {
        finished = true;
        emit({ type: 'finish', racer: 0, time: 80, rank: 1 });
      }
      break;
    case 'item':
    case 'all':
      if (timer > 2.4) {
        timer = 0;
        const order: ItemId[] = ['missile', 'shield', 'oil', 'lightning', 'magnet', 'fog'];
        const item = order[itemStep % order.length]!;
        itemStep++;
        // 吃掉前方最近的一个道具箱
        let best: (typeof items.boxes)[number] | null = null;
        for (const b of items.boxes) {
          if (!b.active) continue;
          const gap = (b.s - player.s + track.length) % track.length;
          if (gap > 2 && gap < 80 && (!best || gap < (best.s - player.s + track.length) % track.length)) best = b;
        }
        if (best) {
          best.active = false;
          best.respawn = 4;
          emit({ type: 'itemPickup', racer: 0, box: best.id, item });
        }
        emit({ type: 'itemUse', racer: 0, item });
        if (item === 'missile') {
          const id = nextId++;
          items.projectiles.push({ id, kind: 'missile', owner: 0, target: 1, s: player.s + 3, d: player.d, x: st.x, y: st.y, z: st.z, ttl: 6, speed: 95 });
          missile = { id, life: 0.75 };
        } else if (item === 'oil') {
          const s = (player.s + 34) % track.length;
          const d = player.d > 0 ? player.d - 3.6 : player.d + 3.6;
          const w = track.worldAt(s, d, p3);
          items.hazards.push({ id: nextId++, kind: 'oil', owner: 0, s, d, x: w.x, y: w.y, z: w.z, ttl: 25 });
        } else if (item === 'lightning') {
          emit({ type: 'itemHit', racer: 1, item, by: 0 });
        } else if (item === 'shield') {
          st.shield = 99;
        }
      }
      break;
  }

  // ---- 腾空 / 落地
  if (player.air > 0) {
    player.airT += dt;
    const u = player.airT / 0.9;
    if (u >= 1) {
      player.air = 0;
      emit({ type: 'land', racer: 0, airTime: 0.9 });
    } else {
      player.air = 4 * 2.4 * u * (1 - u);
    }
  }

  // ---- 追踪弹：朝目标车飞，到位后爆炸
  if (missile) {
    const m = items.projectiles.find((x) => x.id === missile!.id);
    if (m) {
      m.s = (m.s + m.speed * dt) % track.length;
      track.worldAt(m.s, m.d, p3);
      m.x = p3.x;
      m.y = p3.y;
      m.z = p3.z;
    }
    missile.life -= dt;
    if (missile.life <= 0) {
      if (m) items.projectiles.splice(items.projectiles.indexOf(m), 1);
      emit({ type: 'itemHit', racer: 1, item: 'missile', by: 0 });
      missile = null;
    }
  }
  // 道具箱复活
  for (const b of items.boxes) {
    if (b.active) continue;
    b.respawn -= dt;
    if (b.respawn <= 0) b.active = true;
  }
  // 油渍到时间消失
  for (let i = items.hazards.length - 1; i >= 0; i--) {
    items.hazards[i]!.ttl -= dt;
    if (items.hazards[i]!.ttl <= 0) items.hazards.splice(i, 1);
  }

  poseCar(player, dt);
  poseCar(target, dt);
  effects.update(dt, racers);
  effects.syncItems(items);

  // ---- 相机
  const boost = st.nitroTime > 0 ? 1 : st.boostTime > 0 ? 0.6 : 0;
  if (view === 'chase') {
    cam.update(st, track, dt, boost, camMode);
  } else {
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    const v = VIEWS[view] ?? VIEWS['top']!;
    gfx.camera.position.set(st.x + hx * v.fwd - hz * v.side, st.y + v.up, st.z + hz * v.fwd + hx * v.side);
    gfx.camera.lookAt(st.x + hx * v.look, st.y + 0.7, st.z + hz * v.look);
    if (gfx.camera.fov !== 55) {
      gfx.camera.fov = 55;
      gfx.camera.updateProjectionMatrix();
    }
  }
}

window.addEventListener('resize', () => gfx.resize());

for (let i = 0; i < preRoll * 60; i++) step(1 / 60);

let last = performance.now();
let frames = 0;
let fps = 60;
const focus = new THREE.Vector3();
const loop = (now: number): void => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  if (dt > 0) fps += (1 / dt - fps) * 0.1;
  if (!freeze) step(dt);
  tv.update(dt);
  scenery?.update?.(dt, gfx.camera);
  focus.set(player.st.x, player.st.y, player.st.z);
  env.update(gfx.camera, focus);
  gfx.post?.setBoost(player.st.nitroTime > 0 ? 1 : player.st.boostTime > 0 ? 0.6 : 0);
  // 关掉后期时没有谁清零 draw call 计数，这里自己清
  if (!gfx.post) gfx.renderer.info.reset();
  gfx.render(dt);
  frames++;
  if (frames === 3) (window as unknown as { __ready: boolean }).__ready = true;
  info.textContent =
    `fx=${fx}  q=${quality}  ${night ? 'night' : 'day'}${gfx.post ? '' : '  后期关'}\n` +
    `粒子 ${effects.stats.particles}  draw call ${gfx.renderer.info.render.calls}  三角形 ${(gfx.renderer.info.render.triangles / 1000).toFixed(0)}k  ${fps.toFixed(0)} fps`;
};
requestAnimationFrame(loop);

(window as unknown as { __vfx: unknown }).__vfx = { effects, gfx, player, target, items, cam, racers, step };
