import * as THREE from 'three';
import type { CarModel } from '../../cars/types';
import { clamp, damp, lerp } from '../../core/math';
import type { ItemSystem } from '../../sim/items';
import type { Racer } from '../../sim/racer';
import type { Track, TrackFrame, TrackProjection } from '../../sim/track';
import type { BoostKind, ItemId, Quality, RaceEvent, VehicleState } from '../../sim/types';
import type { Effects } from '../effects';
import { FRAME } from './atlas';
import { Flames } from './flames';
import { ItemProps } from './itemProps';
import { makeSpec, MODE_BILLBOARD, MODE_GROUND, MODE_STREAK, Particles } from './particles';
import { ShieldFx } from './shield';
import { makeStrip, SkidMarks, type SkidStrip } from './skidMarks';

const rr = (a: number, b: number): number => a + (b - a) * Math.random();
const TWO_PI = Math.PI * 2;

/** 道具的代表色（线性 HDR），拾取、使用、命中特效都用它 */
const ITEM_COLOR: Record<ItemId, readonly [number, number, number]> = {
  missile: [1.0, 0.36, 0.12],
  shield: [0.25, 0.85, 1.0],
  oil: [0.6, 0.32, 0.95],
  lightning: [1.0, 0.95, 0.45],
  magnet: [1.0, 0.25, 0.85],
  fog: [0.72, 0.72, 0.9],
};

const FIREWORK_COLORS: readonly (readonly [number, number, number])[] = [
  [1.0, 0.8, 0.25],
  [1.0, 0.3, 0.6],
  [0.3, 0.9, 1.0],
  [0.4, 1.0, 0.45],
  [0.75, 0.4, 1.0],
  [1.0, 0.5, 0.15],
];

const CONFETTI_COLORS: readonly (readonly [number, number, number])[] = [
  [1.3, 0.25, 0.3],
  [1.3, 1.1, 0.2],
  [0.2, 1.1, 1.3],
  [0.3, 1.25, 0.4],
  [1.3, 0.4, 1.0],
  [1.3, 1.3, 1.3],
];

interface VehicleFx {
  id: number;
  model: CarModel;
  isPlayer: boolean;
  wheels: THREE.Object3D[];
  /** 四个车轮的世界坐标 */
  wp: Float32Array;
  exPos: THREE.Vector3[];
  strips: SkidStrip[];
  shield: ShieldFx;
  smokeAcc: number;
  sparkAcc: number;
  jetAcc: number;
  lineAcc: number;
  auxAcc: number;
  nitroK: number;
  boostK: number;
  prevSpeed: number;
  decel: number;
}

interface Bolt {
  t: number;
  x: number;
  y: number;
  z: number;
}

interface PendingFirework {
  t: number;
  racer: number;
  /** 相对车身的偏移；abs 为 true 时是世界坐标 */
  ox: number;
  oy: number;
  oz: number;
  abs: boolean;
  color: number;
  scale: number;
}

const MAX_BOLTS = 6;
const MAX_PENDING = 10;
/** 预编译着色器用的临时相机：着色器变体不看相机参数，只看场景里的灯光 */
const WARM_CAMERA = new THREE.PerspectiveCamera();

export class EffectsImpl implements Effects {
  readonly stats = { particles: 0 };
  private readonly scene: THREE.Scene;
  private readonly track: Track;
  private readonly P: Particles;
  private readonly flames = new Flames();
  private readonly skid = new SkidMarks();
  private readonly props: ItemProps;
  private readonly shieldGeo = new THREE.SphereGeometry(1, 32, 20);
  private readonly vehicles: VehicleFx[] = [];
  private readonly spec = makeSpec();
  private readonly bolts: Bolt[] = [];
  private readonly pending: PendingFirework[] = [];
  private readonly proj: TrackProjection = { idx: -1, s: 0, d: 0 };
  private readonly frame: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  private readonly v3 = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private racers: readonly Racer[] = [];
  private time = 0;
  private dt = 0;
  /** 粒子发射量的画质系数 */
  private rate: number;

  constructor(scene: THREE.Scene, track: Track, quality: Quality) {
    this.scene = scene;
    this.track = track;
    this.rate = quality === 'low' ? 0.35 : quality === 'medium' ? 0.7 : 1;
    this.P = new Particles(scene.fog);
    this.props = new ItemProps(track);
    scene.add(this.P.mesh, this.skid.mesh, this.flames.mesh, this.props.group);
    for (let i = 0; i < MAX_BOLTS; i++) this.bolts.push({ t: 0, x: 0, y: 0, z: 0 });
    for (let i = 0; i < MAX_PENDING; i++) {
      this.pending.push({ t: 0, racer: -1, ox: 0, oy: 0, oz: 0, abs: false, color: 0, scale: 1 });
    }
  }

  // ------------------------------------------------------------ 挂接

  attachVehicle(id: number, model: CarModel, opts: { isPlayer: boolean }): void {
    const strips: SkidStrip[] = [];
    for (let i = 0; i < 4; i++) strips.push(makeStrip());
    const exPos: THREE.Vector3[] = [];
    for (let i = 0; i < model.exhausts.length; i++) exPos.push(new THREE.Vector3());
    this.vehicles.push({
      id,
      model,
      isPlayer: opts.isPlayer,
      wheels: model.wheels,
      wp: new Float32Array(12),
      exPos,
      strips,
      shield: new ShieldFx(this.scene, this.shieldGeo),
      smokeAcc: 0,
      sparkAcc: 0,
      jetAcc: 0,
      lineAcc: 0,
      auxAcc: 0,
      nitroK: 0,
      boostK: 0,
      prevSpeed: 0,
      decel: 0,
    });
  }

  /**
   * 预热：把贴图传到显存，把效果层的着色器编好。进比赛、挂好车之后调用一次，
   * 第一次漂移 / 氮气 / 护盾就不用当场编译和上传。
   */
  warmup(renderer: THREE.WebGLRenderer): void {
    this.P.warmup(renderer);
    this.props.warmup(renderer);
    // 开着后期时场景是画进半浮点缓冲的，和直接画到屏幕相比，色调映射和输出色彩空间不同，
    // 是两套着色器变体。这里把效果层的网格临时收进一个组，在同样的缓冲上只编这一层；
    // 灯光状态仍取自场景（compile 的第三个参数），编完放回原位。
    const layer: THREE.Object3D[] = [this.P.mesh, this.skid.mesh, this.flames.mesh, this.props.group];
    for (const v of this.vehicles) layer.push(v.shield.mesh);
    const parents = layer.map((o) => o.parent);
    const group = new THREE.Group();
    for (const o of layer) group.add(o);
    const prevTarget = renderer.getRenderTarget();
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    try {
      renderer.setRenderTarget(rt);
      renderer.compile(group, WARM_CAMERA, this.scene);
    } finally {
      renderer.setRenderTarget(prevTarget);
      rt.dispose();
      layer.forEach((o, i) => parents[i]?.add(o));
    }
  }

  /** 一辆车离开比赛（联机玩家中途退出）：收掉它的护盾网格和胎痕接续状态 */
  detachVehicle(id: number): void {
    const i = this.vehicles.findIndex((v) => v.id === id);
    if (i < 0) return;
    const v = this.vehicles[i]!;
    for (const s of v.strips) this.skid.lift(s, this.time, 0.4);
    v.shield.dispose();
    this.vehicles.splice(i, 1);
  }

  private veh(id: number): VehicleFx | undefined {
    for (const v of this.vehicles) if (v.id === id) return v;
    return undefined;
  }

  private stateOf(id: number, racers: readonly Racer[]): VehicleState | null {
    for (const r of racers) if (r.id === id) return r.state;
    return null;
  }

  // ------------------------------------------------------------ 粒子小工具

  /** 烟 / 尘：普通混合，慢慢变大、变淡 */
  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, r: number, g: number, b: number, alpha: number): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz;
    s.life = life; s.size0 = size0; s.size1 = size1;
    s.r = r; s.g = g; s.b = b; s.alpha = alpha;
    s.frame = Math.random() < 0.5 ? FRAME.puff : FRAME.puff2;
    s.add = 0; s.mode = MODE_BILLBOARD; s.drag = 1.8; s.grav = -0.5;
    s.rot = Math.random() * TWO_PI; s.spin = rr(-0.8, 0.8);
    s.sx = 0; s.sy = 1; s.sz = 0; s.stretch = 0;
    s.fadeIn = 0.12; s.fadeOut = 1; s.floor = this.floorY; s.bounce = 0; s.soft = 1;
    this.P.emit(s);
  }

  /** 火花：加色，沿速度方向拉长，受重力，落地弹一下 */
  private spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, width: number, r: number, g: number, b: number, grav: number, floor: number, stretch = 0.032): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz;
    s.life = life; s.size0 = width; s.size1 = width * 0.4;
    s.r = r; s.g = g; s.b = b; s.alpha = 1;
    s.frame = FRAME.streak;
    s.add = 1; s.mode = MODE_STREAK; s.drag = 1.2; s.grav = grav;
    s.rot = 0; s.spin = 0;
    s.sx = 0; s.sy = 0; s.sz = 0; s.stretch = stretch;
    s.fadeIn = 0; s.fadeOut = 1.5; s.floor = floor; s.bounce = 0.35; s.soft = 0;
    this.P.emit(s);
  }

  /** 光球 / 闪光：加色，朝向相机 */
  private glow(x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, r: number, g: number, b: number, alpha: number, frame: number = FRAME.glow, drag = 0, grav = 0): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz;
    s.life = life; s.size0 = size0; s.size1 = size1;
    s.r = r; s.g = g; s.b = b; s.alpha = alpha;
    s.frame = frame;
    s.add = 1; s.mode = MODE_BILLBOARD; s.drag = drag; s.grav = grav;
    s.rot = Math.random() * TWO_PI; s.spin = 0;
    s.sx = 0; s.sy = 1; s.sz = 0; s.stretch = 0;
    s.fadeIn = 0; s.fadeOut = 1.4; s.floor = this.floorY; s.bounce = 0; s.soft = 1;
    this.P.emit(s);
  }

  /** 贴地冲击波 */
  private ring(x: number, y: number, z: number, size0: number, size1: number, life: number, r: number, g: number, b: number, alpha: number, nx = 0, ny = 1, nz = 0): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = 0; s.vy = 0; s.vz = 0;
    s.life = life; s.size0 = size0; s.size1 = size1;
    s.r = r; s.g = g; s.b = b; s.alpha = alpha;
    s.frame = FRAME.ring;
    s.add = 1; s.mode = MODE_GROUND; s.drag = 0; s.grav = 0;
    s.rot = 0; s.spin = 0;
    s.sx = nx; s.sy = ny; s.sz = nz; s.stretch = 0;
    s.fadeIn = 0; s.fadeOut = 1.6; s.floor = -1e9; s.bounce = 0; s.soft = 0;
    this.P.emit(s);
  }

  /** 竖直光柱 */
  private pillar(x: number, y: number, z: number, height: number, width: number, life: number, r: number, g: number, b: number): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = 0; s.vy = 0; s.vz = 0;
    s.life = life; s.size0 = width; s.size1 = width * 0.3;
    s.r = r; s.g = g; s.b = b; s.alpha = 1;
    s.frame = FRAME.streak;
    s.add = 1; s.mode = MODE_STREAK; s.drag = 0; s.grav = 0;
    s.rot = 0; s.spin = 0;
    s.sx = 0; s.sy = height; s.sz = 0; s.stretch = 0;
    s.fadeIn = 0; s.fadeOut = 1.2; s.floor = this.floorY; s.bounce = 0; s.soft = 1;
    this.P.emit(s);
  }

  /** 礼花纸屑：不透明小方片，翻滚着落下 */
  private shard(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, c: readonly [number, number, number], floor: number): void {
    const s = this.spec;
    s.x = x; s.y = y; s.z = z; s.vx = vx; s.vy = vy; s.vz = vz;
    s.life = life; s.size0 = size; s.size1 = size;
    s.r = c[0]; s.g = c[1]; s.b = c[2]; s.alpha = 0.95;
    s.frame = FRAME.shard;
    s.add = 0; s.mode = MODE_BILLBOARD; s.drag = 1.3; s.grav = 9;
    s.rot = Math.random() * TWO_PI; s.spin = rr(-9, 9);
    s.sx = 0; s.sy = 1; s.sz = 0; s.stretch = 0;
    s.fadeIn = 0; s.fadeOut = 3; s.floor = floor; s.bounce = 0.25; s.soft = 0;
    this.P.emit(s);
  }

  /** 礼花弹：向四周炸开的光点 + 一圈拖尾火花 */
  private firework(x: number, y: number, z: number, c: readonly [number, number, number], scale: number): void {
    this.floorY = -1e9;
    const n = Math.round(26 * Math.max(0.5, this.rate));
    for (let i = 0; i < n; i++) {
      // 球面上均匀取方向
      const u = Math.random() * 2 - 1;
      const a = Math.random() * TWO_PI;
      const q = Math.sqrt(1 - u * u);
      const sp = rr(6, 11) * scale;
      this.glow(x, y, z, Math.cos(a) * q * sp, u * sp + 1.5, Math.sin(a) * q * sp, 0.55 * scale, 0.1, rr(0.6, 1.1), c[0] * 2.6, c[1] * 2.6, c[2] * 2.6, 1, FRAME.glow, 2.4, 4);
    }
    for (let i = 0; i < 10; i++) {
      this.spark(x, y, z, rr(-9, 9) * scale, rr(-2, 9) * scale, rr(-9, 9) * scale, rr(0.35, 0.7), 0.07, 2.4, 2.0, 1.3, 10, -1e9);
    }
    this.glow(x, y, z, 0, 0, 0, 4 * scale, 7 * scale, 0.22, c[0] * 2, c[1] * 2, c[2] * 2, 0.6, FRAME.flare);
  }

  private confetti(x: number, y: number, z: number, count: number, spread: number, floor: number): void {
    this.floorY = -1e9;
    const n = Math.round(count * Math.max(0.4, this.rate));
    for (let i = 0; i < n; i++) {
      const c = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)]!;
      this.shard(x + rr(-spread, spread), y + rr(-0.5, 0.8), z + rr(-spread, spread), rr(-4, 4), rr(3, 9), rr(-4, 4), rr(1.4, 2.6), rr(0.14, 0.22), c, floor);
    }
  }

  private schedule(t: number, racer: number, ox: number, oy: number, oz: number, abs: boolean, color: number, scale: number): void {
    for (const p of this.pending) {
      if (p.t > 0) continue;
      // t 是「还有多久炸」，0 表示下一帧就炸；updatePending 靠 t > 0 识别已排期的条目
      p.t = Math.max(t, 1e-3); p.racer = racer; p.ox = ox; p.oy = oy; p.oz = oz; p.abs = abs; p.color = color; p.scale = scale;
      return;
    }
  }

  // ------------------------------------------------------------ 每帧

  update(dt: number, racers: readonly Racer[]): void {
    this.time += dt;
    this.dt = dt;
    this.racers = racers;
    const P = this.P;
    P.begin(dt);
    this.flames.begin();
    for (const r of racers) {
      const v = this.veh(r.id);
      if (v) this.updateVehicle(v, r.state, dt);
    }
    this.updateBolts(dt);
    this.updatePending(dt);
    this.flames.end();
    this.skid.update(this.time);
    P.commit();
    this.stats.particles = P.alive;
  }

  private refreshWheels(v: VehicleFx): void {
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      if (!w) continue;
      w.updateWorldMatrix(true, false);
      const e = w.matrixWorld.elements;
      v.wp[i * 3] = e[12]!;
      v.wp[i * 3 + 1] = e[13]!;
      v.wp[i * 3 + 2] = e[14]!;
    }
  }

  private refreshExhausts(v: VehicleFx): void {
    const root = v.model.root;
    for (let i = 0; i < v.exPos.length; i++) {
      const node = v.model.exhausts[i];
      if (!node) continue;
      node.updateWorldMatrix(true, false);
      const e = node.matrixWorld.elements;
      v.exPos[i]!.set(e[12]!, e[13]!, e[14]!);
    }
    // 尾焰方向跟车身，不跟排气口节点的局部旋转：排气口怎么摆，火焰都朝车尾喷
    this.quat.setFromRotationMatrix(root.matrixWorld);
  }

  private updateVehicle(v: VehicleFx, st: VehicleState, dt: number): void {
    const P = this.P;
    this.floorY = st.y;
    const isP = v.isPlayer;
    // AI 车减半，低画质再减
    const amount = (isP ? 1 : 0.5) * this.rate;
    const speed = st.speed;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    const rx = -hz;
    const rz = hx;
    const vdx = speed > 0.5 ? st.vx / speed : hx;
    const vdz = speed > 0.5 ? st.vz / speed : hz;
    const slip = Math.abs(st.slip);

    // 没有刹车输入可读，用减速度判断急刹
    const dec = dt > 0 ? (v.prevSpeed - speed) / dt : 0;
    v.prevSpeed = speed;
    v.decel = damp(v.decel, dec, 14, dt);
    const braking = st.grounded && v.decel > 16 && speed > 7;

    // 侧滑程度：漂移中按侧滑角放大，漂移结束后的甩尾、被打转也算
    let slide = 0;
    if (st.grounded && speed > 5 && slip > 0.1) slide = st.drifting ? clamp(slip / 0.45, 0.3, 1.4) : clamp(slip / 0.6, 0, 0.7);
    if (slide > 0 || braking) this.refreshWheels(v);

    // ---- 后轮：轮胎烟、侧滑火花、胎痕
    if (slide > 0) {
      v.smokeAcc += 90 * slide * amount * dt;
      while (v.smokeAcc >= 1) {
        v.smokeAcc -= 1;
        const w = Math.random() < 0.5 ? 2 : 3;
        const sh = rr(0.8, 0.96);
        // 贴地扩散：横向随机散开，往上只是慢慢飘
        this.puff(
          v.wp[w * 3]! + rr(-0.25, 0.25), v.wp[w * 3 + 1]! + 0.15, v.wp[w * 3 + 2]! + rr(-0.25, 0.25),
          st.vx * 0.35 + rr(-1.4, 1.4), rr(0.3, 1.1), st.vz * 0.35 + rr(-1.4, 1.4),
          0.6, rr(2.6, 4), rr(0.8, 1.4), sh, sh, sh * 1.03, 0.34 + 0.14 * slide,
        );
      }
      v.sparkAcc += 90 * slide * amount * dt;
      while (v.sparkAcc >= 1) {
        v.sparkAcc -= 1;
        const w = Math.random() < 0.5 ? 2 : 3;
        // 侧滑角越大火花越红、越亮：浅黄 → 橙红
        const t = clamp((slip - 0.15) / 0.55, 0, 1);
        const gain = 2.4 + 1.4 * t;
        const sv = rr(3, 10);
        // 车尾往弯外甩：slip > 0 表示车头在运动方向左边，车尾甩向右边
        const out = st.slip >= 0 ? 1 : -1;
        const lat = rr(1, 5) * out;
        this.spark(
          v.wp[w * 3]!, v.wp[w * 3 + 1]! - 0.25, v.wp[w * 3 + 2]!,
          st.vx * 0.3 - vdx * sv + rx * lat, rr(1.2, 4.5), st.vz * 0.3 - vdz * sv + rz * lat,
          rr(0.22, 0.52), rr(0.07, 0.13), 1.0 * gain, lerp(0.82, 0.26, t) * gain, lerp(0.2, 0.05, t) * gain, 13, st.y + 0.03,
        );
      }
    } else if (braking) {
      v.smokeAcc += 14 * amount * dt;
      while (v.smokeAcc >= 1) {
        v.smokeAcc -= 1;
        const w = Math.random() < 0.5 ? 2 : 3;
        const sh = rr(0.78, 0.9);
        this.puff(v.wp[w * 3]!, v.wp[w * 3 + 1]! + 0.15, v.wp[w * 3 + 2]!, st.vx * 0.3, rr(0.4, 1), st.vz * 0.3, 0.45, rr(1.4, 2.2), rr(0.5, 0.9), sh, sh, sh, 0.24);
      }
    }

    // 胎痕：漂移时后轮留痕，急刹时四轮都留。高度取车轮脚下路面的实际高度，坡道上才不会悬空或陷进去
    const step = isP ? 0.42 : 0.9;
    for (let w = 0; w < 4; w++) {
      const strip = v.strips[w]!;
      // 后轮只在侧滑时留痕：slide 归零就收尾，否则后轮永远不 lift，漂移结束处是一刀硬边
      const a = w >= 2 ? (braking ? 0.5 : slide > 0 ? clamp(0.3 + 0.45 * slide, 0, 0.75) * (isP ? 1 : 0.7) : 0) : braking ? 0.45 : 0;
      if (a > 0.05 && v.wheels[w]) {
        const wx = v.wp[w * 3]!;
        const wz = v.wp[w * 3 + 2]!;
        this.track.project(wx, wz, st.idx, this.proj);
        this.skid.addPoint(strip, wx, this.track.heightAt(this.proj.s) + 0.02, wz, vdz, -vdx, 0.15, a, this.time, step);
      } else {
        this.skid.lift(strip, this.time, step);
      }
    }

    // ---- 尾焰：氮气是蓝色长焰，小喷 / 加速带是较短的橙色 / 黄色焰
    const nitro = st.nitroTime > 0;
    const boost = st.boostTime > 0;
    v.nitroK = damp(v.nitroK, nitro ? 1 : 0, nitro ? 16 : 7, dt);
    v.boostK = damp(v.boostK, boost ? 1 : 0, boost ? 18 : 9, dt);
    if (v.nitroK > 0.02 || v.boostK > 0.02) {
      this.refreshExhausts(v);
      const pad = st.boostKind === 'pad';
      const size = isP ? 1 : 0.8;
      for (const p of v.exPos) {
        const flick = rr(0.82, 1.18);
        if (v.nitroK > 0.02) {
          const len = 2.7 * v.nitroK * flick * size;
          this.flames.add(p, this.quat, 0.21 * size, len, 0.22, 0.55, 2.2, 0.12);
          this.flames.add(p, this.quat, 0.1 * size, len * 0.62, 1.2, 1.8, 3.0, 0.1);
          P.sprite(p.x, p.y, p.z, 1.5 * v.nitroK * size, 0, FRAME.glow, 1, 0.35, 0.65, 1.0, 0.8, st.y);
        }
        if (v.boostK > 0.02) {
          const len = (pad ? 1.5 : 1.25) * v.boostK * flick * size;
          if (pad) {
            this.flames.add(p, this.quat, 0.14 * size, len, 2.0, 1.5, 0.25, 0.14);
            this.flames.add(p, this.quat, 0.07 * size, len * 0.6, 3.0, 2.6, 1.2, 0.1);
            P.sprite(p.x, p.y, p.z, 0.85 * v.boostK * size, 0, FRAME.glow, 1, 1.0, 0.85, 0.3, 0.7, st.y);
          } else {
            this.flames.add(p, this.quat, 0.14 * size, len, 2.2, 0.75, 0.12, 0.14);
            this.flames.add(p, this.quat, 0.07 * size, len * 0.6, 3.0, 1.8, 0.6, 0.1);
            P.sprite(p.x, p.y, p.z, 0.85 * v.boostK * size, 0, FRAME.glow, 1, 1.0, 0.55, 0.15, 0.7, st.y);
          }
        }
      }
      v.jetAcc += (v.nitroK * 30 + v.boostK * 18) * amount * dt;
      while (v.jetAcc >= 1 && v.exPos.length > 0) {
        v.jetAcc -= 1;
        const p = v.exPos[Math.floor(Math.random() * v.exPos.length)]!;
        const back = rr(5, 13);
        if (v.nitroK >= v.boostK) this.glow(p.x, p.y, p.z, st.vx * 0.75 - hx * back + rr(-1, 1), rr(-0.3, 1.2), st.vz * 0.75 - hz * back + rr(-1, 1), 0.32, 0.04, rr(0.16, 0.3), 0.8, 1.6, 2.6, 0.8, FRAME.glow, 2);
        else if (pad) this.glow(p.x, p.y, p.z, st.vx * 0.75 - hx * back + rr(-1, 1), rr(-0.3, 1.2), st.vz * 0.75 - hz * back + rr(-1, 1), 0.3, 0.04, rr(0.16, 0.3), 2.6, 2.1, 0.7, 0.8, FRAME.glow, 2);
        else this.glow(p.x, p.y, p.z, st.vx * 0.75 - hx * back + rr(-1, 1), rr(-0.3, 1.2), st.vz * 0.75 - hz * back + rr(-1, 1), 0.3, 0.04, rr(0.16, 0.3), 2.6, 1.2, 0.3, 0.8, FRAME.glow, 2);
      }
    }

    // ---- 速度线（只给本机玩家）：车头前方空气里的静止光条，车冲过去时从两侧掠过
    if (isP && speed > 34) {
      const inten = clamp((speed - 34) / 28, 0, 1) * 0.6 + v.nitroK * 0.6 + v.boostK * 0.3;
      v.lineAcc += 60 * inten * this.rate * dt;
      while (v.lineAcc >= 1) {
        v.lineAcc -= 1;
        const a = rr(8, 34);
        const rad = rr(2.6, 8.5);
        const ang = rr(-0.35, Math.PI + 0.35);
        const lx = Math.cos(ang) * rad;
        const ly = Math.sin(ang) * rad * 0.75;
        // 垂直于行进方向的水平向量（车头方向的右手边）
        const sx = -vdz;
        const sz = vdx;
        const s = this.spec;
        s.x = st.x + vdx * a + sx * lx;
        s.y = st.y + 0.9 + ly;
        s.z = st.z + vdz * a + sz * lx;
        s.vx = 0; s.vy = 0; s.vz = 0;
        s.life = clamp(a / speed + 0.12, 0.25, 0.9);
        // 要够粗够亮：远处只有两三个像素宽，淡了根本看不见
        s.size0 = s.size1 = rr(0.1, 0.22);
        s.r = 1.6; s.g = 1.8; s.b = 2.2; s.alpha = Math.min(0.9, 0.75 * inten);
        s.frame = FRAME.streak;
        s.add = 1; s.mode = MODE_STREAK; s.drag = 0; s.grav = 0; s.rot = 0; s.spin = 0;
        // 相对气流：光条沿行进方向拉长
        s.sx = -vdx * speed * 0.07; s.sy = 0; s.sz = -vdz * speed * 0.07; s.stretch = 0;
        s.fadeIn = 0.15; s.fadeOut = 1; s.floor = -1e9; s.bounce = 0;
        P.emit(s);
      }
    }

    // ---- 护盾罩
    v.shield.update(st, st.shield > 0, dt, this.time);

    // ---- 眩晕：头顶转圈的三颗星
    if (st.stun > 0) {
      for (let i = 0; i < 3; i++) {
        const a = this.time * 6.5 + i * 2.094;
        P.sprite(st.x + Math.cos(a) * 1.15, st.y + 1.8 + Math.sin(this.time * 9 + i) * 0.08, st.z + Math.sin(a) * 1.15, 0.55, a * 1.3, FRAME.star, 1, 1.7, 1.35, 0.3, 0.95);
      }
    }

    // ---- 闪电减速：车身周围乱窜的电弧，每帧重新抖动
    if (st.shock > 0) {
      for (let k = 0; k < 2; k++) this.arc(st);
      P.sprite(st.x, st.y + 0.7, st.z, 3.6, 0, FRAME.glow, 1, 0.45, 0.65, 1.0, 0.22, st.y);
    }

    // ---- 磁铁：车身一圈紫光，不时有光圈向车收拢
    if (st.magnet > 0) {
      P.sprite(st.x, st.y + 0.6, st.z, 4.2, 0, FRAME.glow, 1, 1.0, 0.25, 0.85, 0.3, st.y);
      v.auxAcc += dt * 3;
      if (v.auxAcc >= 1) {
        v.auxAcc -= 1;
        this.ring(st.x, st.y + 0.05, st.z, 8, 2.5, 0.4, 2.2, 0.5, 1.9, 0.8);
      }
    }

    // ---- 迷雾：玩家眼前飘着的雾团（界面另有遮罩）
    if (isP && st.fog > 0) {
      v.auxAcc += dt * 9 * this.rate;
      while (v.auxAcc >= 1) {
        v.auxAcc -= 1;
        const a = rr(7, 20);
        const l = rr(-7, 7);
        this.puff(st.x + vdx * a - vdz * l, st.y + rr(0.6, 3.2), st.z + vdz * a + vdx * l, st.vx * 0.5, rr(-0.1, 0.3), st.vz * 0.5, rr(3.5, 5), rr(7, 9.5), rr(1.2, 1.9), 0.66, 0.64, 0.76, 0.2);
      }
    }
  }

  /** 车身表面两点之间的一道电弧 */
  private arc(st: VehicleState): void {
    const P = this.P;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    const ax = rr(-1, 1);
    const ay = rr(0.25, 1.15);
    const az = rr(-1.9, 1.9);
    const bx = rr(-1, 1);
    const by = rr(0.25, 1.15);
    const bz = rr(-1.9, 1.9);
    let px = st.x + hx * az - hz * ax;
    let py = st.y + ay;
    let pz = st.z + hz * az + hx * ax;
    const segs = 5;
    for (let i = 1; i <= segs; i++) {
      const u = i / segs;
      const j = i === segs ? 0 : 0.32;
      const qx = st.x + hx * lerp(az, bz, u) - hz * lerp(ax, bx, u) + rr(-j, j);
      const qy = st.y + lerp(ay, by, u) + rr(-j, j);
      const qz = st.z + hz * lerp(az, bz, u) + hx * lerp(ax, bx, u) + rr(-j, j);
      P.streak((px + qx) / 2, (py + qy) / 2, (pz + qz) / 2, qx - px, qy - py, qz - pz, 0.12, FRAME.streak, 1, 1.6, 2.1, 3.0, 0.95);
      px = qx;
      py = qy;
      pz = qz;
    }
  }

  private updateBolts(dt: number): void {
    const P = this.P;
    for (const b of this.bolts) {
      if (b.t <= 0) continue;
      b.t -= dt;
      // 从天上劈到车顶的折线，每帧重新抖一次
      const segs = 9;
      const top = 34;
      let px = b.x + rr(-3, 3);
      let py = b.y + top;
      let pz = b.z + rr(-3, 3);
      const a = Math.min(1, b.t * 7);
      for (let i = 1; i <= segs; i++) {
        const u = i / segs;
        const j = i === segs ? 0 : 1.7 * (1 - u * 0.6);
        const qx = b.x + rr(-j, j);
        const qy = b.y + 1.1 + top * (1 - u);
        const qz = b.z + rr(-j, j);
        P.streak((px + qx) / 2, (py + qy) / 2, (pz + qz) / 2, qx - px, qy - py, qz - pz, 0.6, FRAME.streak, 1, 3.0, 2.8, 1.8, a);
        px = qx;
        py = qy;
        pz = qz;
      }
      P.sprite(b.x, b.y + 1, b.z, 5, 0, FRAME.flare, 1, 2.4, 2.2, 1.5, a * 0.6, b.y);
    }
  }

  private updatePending(dt: number): void {
    for (const p of this.pending) {
      if (p.t <= 0) continue;
      p.t -= dt;
      if (p.t > 0) continue;
      p.t = 0;
      let x = p.ox;
      let y = p.oy;
      let z = p.oz;
      if (!p.abs) {
        const st = this.stateOf(p.racer, this.racers);
        if (!st) continue;
        // 相对车身：按赛道前进方向取前 / 右
        const f = this.track.frameAt(st.s, this.frame);
        x = st.x + f.tx * p.oz + f.rx * p.ox;
        y = st.y + p.oy;
        z = st.z + f.tz * p.oz + f.rz * p.ox;
      }
      this.firework(x, y, z, FIREWORK_COLORS[p.color % FIREWORK_COLORS.length]!, p.scale);
    }
  }

  syncItems(items: ItemSystem): void {
    this.props.sync(items, this.dt, this.time, this.P, this.rate);
    this.P.commit();
  }

  // ------------------------------------------------------------ 事件

  onEvent(ev: RaceEvent, racers: readonly Racer[]): void {
    switch (ev.type) {
      case 'countdown':
        this.fxCountdown(ev.n);
        break;
      case 'go':
        this.fxGo();
        break;
      case 'boost': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxBoost(st, ev.kind);
        break;
      }
      case 'nitroEnd': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxNitroEnd(st);
        break;
      }
      case 'driftStart': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxDriftStart(st);
        break;
      }
      case 'driftEnd': {
        const st = this.stateOf(ev.racer, racers);
        if (st && ev.valid) this.fxDriftEnd(ev.racer, st);
        break;
      }
      case 'wallHit': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxWallHit(st, ev);
        break;
      }
      case 'takeoff': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxTakeoff(st);
        break;
      }
      case 'land': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxLand(st, ev.airTime);
        break;
      }
      case 'lap': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxLap(ev.racer, ev.best);
        break;
      }
      case 'finish': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxFinish(ev.racer, ev.rank);
        break;
      }
      case 'overtake': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxOvertake(st);
        break;
      }
      case 'itemPickup': {
        this.fxItemPickup(ev.box, ev.item);
        break;
      }
      case 'itemUse': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxItemUse(st, ev.item);
        break;
      }
      case 'itemHit': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxItemHit(st, ev.item);
        break;
      }
      case 'shieldBlock': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxShieldBlock(ev.racer, st);
        break;
      }
      case 'reset': {
        const st = this.stateOf(ev.racer, racers);
        if (st) this.fxReset(st);
        break;
      }
    }
  }

  /** 路面在车所在位置的法线（飞坡、坡道上的贴地特效要顺着路面斜） */
  private groundNormal(st: VehicleState): void {
    const sl = st.grounded ? this.track.groundSlopeAt(st.s) : 0;
    const f = this.track.frameAt(st.s, this.frame);
    const tx = f.tx * sl;
    const tz = f.tz * sl;
    const l = Math.hypot(tx, 1, tz);
    this.nx = -tx / l;
    this.ny = 1 / l;
    this.nz = -tz / l;
  }
  private nx = 0;
  private ny = 1;
  private nz = 0;
  /**
   * 当前这一批粒子脚下的地面高度。烟、闪光这类大贴片下半截会伸到地面以下，
   * 被深度测试切出一条硬线；告诉着色器地面在哪，它就能在贴近地面处淡出。
   */
  private floorY = -1e9;

  /** 起点线上的光效：倒计时红 → 橙 → 黄，出发绿色 */
  private fxStartLine(r: number, g: number, b: number, big: boolean): void {
    const f = this.track.frameAt(0, this.frame);
    const x = f.x;
    const y = f.y;
    const z = f.z;
    const rx = f.rx;
    const rz = f.rz;
    const tx = f.tx;
    const tz = f.tz;
    const hw = f.hw;
    const n = Math.round((big ? 26 : 12) * Math.max(0.4, this.rate));
    this.floorY = y;
    this.ring(x, y + 0.06, z, 3, big ? 46 : 30, big ? 1.1 : 0.9, r * 2.6, g * 2.6, b * 2.6, 0.9);
    this.glow(x, y + 5.5, z, 0, 0, 0, 6, big ? 16 : 11, big ? 0.5 : 0.38, r * 2, g * 2, b * 2, 0.4, FRAME.flare);
    for (const side of [-1, 1]) {
      const px = x + rx * side * (hw - 0.4);
      const pz = z + rz * side * (hw - 0.4);
      this.pillar(px, y + 4.6, pz, 9.2, 0.7, big ? 0.7 : 0.55, r * 2.4, g * 2.4, b * 2.4);
      // 两侧向赛道中间喷出的光点
      for (let i = 0; i < n; i++) {
        const along = rr(-2.5, 2.5);
        const inw = rr(2, big ? 11 : 7);
        const up = rr(4, big ? 13 : 9);
        this.glow(px + tx * along, y + rr(0.2, 1.2), pz + tz * along, -rx * side * inw + tx * rr(-2, 2), up, -rz * side * inw + tz * rr(-2, 2), 0.34, 0.06, rr(0.5, 1), r * 2.6, g * 2.6, b * 2.6, 1, FRAME.glow, 1.2, 9);
      }
    }
    if (big) this.confetti(x, y + 6, z, 50, hw * 0.8, y + 0.05);
  }

  private fxCountdown(n: number): void {
    if (n >= 3) this.fxStartLine(1.0, 0.14, 0.1, false);
    else if (n === 2) this.fxStartLine(1.0, 0.5, 0.08, false);
    else this.fxStartLine(1.0, 0.86, 0.14, false);
  }

  private fxGo(): void {
    this.fxStartLine(0.2, 1.0, 0.35, true);
  }

  private fxBoost(st: VehicleState, kind: BoostKind | 'nitro'): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    const x = st.x;
    const y = st.y + 0.06;
    const z = st.z;
    this.groundNormal(st);
    const q = Math.max(0.4, this.rate);
    if (kind === 'nitro') {
      // 氮气：蓝色冲击波 + 向后喷出的光条
      this.ring(x, y, z, 2.5, 14, 0.5, 0.7, 1.5, 2.8, 0.8, this.nx, this.ny, this.nz);
      this.glow(x - hx * 2, y + 0.5, z - hz * 2, 0, 0, 0, 2.2, 4, 0.22, 1.0, 1.7, 3.0, 0.6, FRAME.flare);
      for (let i = 0; i < Math.round(26 * q); i++) {
        const sv = rr(9, 24);
        const lat = rr(-4, 4);
        this.spark(x - hx * 2 + hz * rr(-0.5, 0.5), y + rr(0.2, 0.7), z - hz * 2 - hx * rr(-0.5, 0.5), st.vx * 0.6 - hx * sv - hz * lat, rr(-0.5, 2.5), st.vz * 0.6 - hz * sv + hx * lat, rr(0.22, 0.45), rr(0.07, 0.13), 0.9, 1.6, 3.0, 0, -1e9);
      }
    } else if (kind === 'pad') {
      // 加速带：黄色冲击波 + 向上窜的光点
      this.ring(x, y, z, 2, 10, 0.4, 2.6, 2.1, 0.5, 0.85, this.nx, this.ny, this.nz);
      for (let i = 0; i < Math.round(16 * q); i++) {
        this.spark(x + rr(-1, 1), y + 0.2, z + rr(-1, 1), st.vx * 0.5 + rr(-2, 2), rr(6, 13), st.vz * 0.5 + rr(-2, 2), rr(0.3, 0.55), rr(0.07, 0.12), 2.8, 2.3, 0.6, 6, y);
      }
    } else if (kind === 'magnet') {
      this.ring(x, y, z, 2, 9, 0.45, 2.4, 0.55, 2.0, 0.85, this.nx, this.ny, this.nz);
      this.glow(x, y + 0.6, z, 0, 0, 0, 3, 5, 0.3, 2.0, 0.5, 1.7, 0.6);
    } else {
      // 小喷 / 双喷 / 段位喷 / 落地喷 / 撞墙喷 / 超级起步：橙色，段位喷和超级起步更猛
      const strong = kind === 'duanwei' || kind === 'start';
      this.ring(x, y, z, 1.6, strong ? 9.5 : 6.5, strong ? 0.4 : 0.32, 2.8, 1.3, 0.3, 0.85, this.nx, this.ny, this.nz);
      this.glow(x - hx * 2, y + 0.45, z - hz * 2, 0, 0, 0, strong ? 2.2 : 1.6, strong ? 3.8 : 2.6, 0.18, 2.6, 1.3, 0.4, 0.6, FRAME.flare);
      for (let i = 0; i < Math.round((strong ? 16 : 9) * q); i++) {
        const sv = rr(6, strong ? 18 : 12);
        const lat = rr(-2.5, 2.5);
        this.spark(x - hx * 2, y + rr(0.2, 0.6), z - hz * 2, st.vx * 0.6 - hx * sv - hz * lat, rr(-0.3, 1.8), st.vz * 0.6 - hz * sv + hx * lat, rr(0.2, 0.38), rr(0.06, 0.1), 2.8, 1.4, 0.35, 0, -1e9);
      }
    }
  }

  private fxNitroEnd(st: VehicleState): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    for (let i = 0; i < 4; i++) {
      const sh = rr(0.6, 0.8);
      this.puff(st.x - hx * 2.1 + rr(-0.5, 0.5), st.y + 0.45, st.z - hz * 2.1 + rr(-0.5, 0.5), st.vx * 0.4 - hx * rr(1, 4), rr(0.3, 1), st.vz * 0.4 - hz * rr(1, 4), 0.4, rr(1.2, 1.9), rr(0.5, 0.9), sh, sh, sh * 1.05, 0.26);
    }
  }

  private fxDriftStart(st: VehicleState): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    for (let i = 0; i < 5; i++) {
      const sh = rr(0.82, 0.95);
      this.puff(st.x - hx * 1.4 + rr(-0.9, 0.9), st.y + 0.45, st.z - hz * 1.4 + rr(-0.9, 0.9), st.vx * 0.3, rr(0.4, 1.2), st.vz * 0.3, 0.5, rr(1.6, 2.4), rr(0.5, 0.9), sh, sh, sh, 0.3);
    }
    for (let i = 0; i < 8; i++) {
      this.spark(st.x - hx * 1.4 + rr(-0.9, 0.9), st.y + 0.1, st.z - hz * 1.4 + rr(-0.9, 0.9), st.vx * 0.3 + rr(-5, 5), rr(1.5, 4.5), st.vz * 0.3 + rr(-5, 5), rr(0.2, 0.4), 0.07, 2.6, 2.0, 0.5, 13, st.y + 0.03);
    }
  }

  /** 漂移够长、可以接小喷：后轮处闪一下青白色的光，提示「现在按油门」 */
  private fxDriftEnd(racer: number, st: VehicleState): void {
    this.floorY = st.y;
    const v = this.veh(racer);
    if (!v) return;
    this.refreshWheels(v);
    for (let w = 2; w < 4; w++) {
      if (!v.wheels[w]) continue;
      this.glow(v.wp[w * 3]!, v.wp[w * 3 + 1]!, v.wp[w * 3 + 2]!, st.vx * 0.6, 0.6, st.vz * 0.6, 0.5, 1.5, 0.3, 0.9, 1.8, 2.4, 0.8, FRAME.flare);
    }
  }

  private fxWallHit(st: VehicleState, ev: { intensity: number; side: number; x: number; z: number }): void {
    this.floorY = st.y;
    const k = clamp(ev.intensity / 18, 0.15, 1);
    const y = st.y + 0.55;
    this.track.project(ev.x, ev.z, st.idx, this.proj);
    const f = this.track.frameAt(this.proj.s, this.frame);
    const tx = f.tx;
    const tz = f.tz;
    // 指向护栏外侧的法线
    const ox = f.rx * ev.side;
    const oz = f.rz * ev.side;
    const n = Math.round((10 + 34 * k) * Math.max(0.4, this.rate));
    for (let i = 0; i < n; i++) {
      // 沿护栏切向溅开，再带一点弹回赛道的速度
      const along = (Math.random() < 0.5 ? -1 : 1) * rr(0.3, 1);
      const back = rr(0.15, 0.9);
      const sp = rr(4, 14) * (0.5 + k);
      const t = Math.random();
      this.spark(ev.x, y + rr(-0.3, 0.4), ev.z, (tx * along - ox * back) * sp, rr(0.5, 7) * (0.5 + k), (tz * along - oz * back) * sp, rr(0.25, 0.65), rr(0.08, 0.14), 3.0, lerp(2.4, 1.1, t), lerp(1.6, 0.25, t), 17, st.y + 0.03, 0.018);
    }
    this.glow(ev.x, y, ev.z, 0, 0, 0, 1.2 + 1.6 * k, 2.2 + 2.4 * k, 0.16, 3.0, 2.3, 1.4, 0.7, FRAME.flare);
    for (let i = 0; i < 3 + Math.round(5 * k); i++) {
      const sh = rr(0.5, 0.72);
      // 烟要带走一部分车速：高速时车一下子就把烟甩到镜头后面去了
      this.puff(ev.x - ox * 0.4, y, ev.z - oz * 0.4, st.vx * 0.8 - ox * rr(0.5, 2.5) + tx * rr(-1.5, 1.5), rr(0.3, 1.2), st.vz * 0.8 - oz * rr(0.5, 2.5) + tz * rr(-1.5, 1.5), 0.5, rr(1.5, 2.6), rr(0.5, 1), sh, sh, sh, 0.3);
    }
  }

  private fxTakeoff(st: VehicleState): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    for (let i = 0; i < 6; i++) {
      const sh = rr(0.7, 0.82);
      this.puff(st.x + rr(-1, 1) - hx * 1.3, st.y + 0.45, st.z + rr(-1, 1) - hz * 1.3, st.vx * 0.8, rr(0.2, 1), st.vz * 0.8, 0.5, rr(1.4, 2.2), rr(0.45, 0.8), sh, sh * 0.97, sh * 0.92, 0.26);
    }
  }

  private fxLand(st: VehicleState, airTime: number): void {
    this.floorY = st.y;
    const k = clamp(airTime / 1.2, 0.25, 1);
    const n = Math.round((12 + 18 * k) * Math.max(0.4, this.rate));
    // 落地尘：贴着地面向四周散开。尘要带走大部分车速，高速落地时才能在车边停留片刻，
    // 不然一瞬间就被甩到镜头后面去了
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TWO_PI;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const sh = rr(0.66, 0.8);
      this.puff(st.x + c * 1.1, st.y + 0.5, st.z + s * 1.1, c * rr(3, 7) + st.vx * 0.85, rr(0.4, 1.6), s * rr(3, 7) + st.vz * 0.85, 0.7, rr(2.2, 3.4), rr(0.55, 1.05), sh, sh * 0.97, sh * 0.9, 0.36);
    }
    this.groundNormal(st);
    this.ring(st.x, st.y + 0.06, st.z, 2, 6 + 6 * k, 0.4, 1.6, 1.6, 1.5, 0.4, this.nx, this.ny, this.nz);
    if (k > 0.55) {
      for (let i = 0; i < 12; i++) {
        this.spark(st.x + rr(-1, 1), st.y + 0.1, st.z + rr(-1, 1), st.vx * 0.5 + rr(-6, 6), rr(1, 5), st.vz * 0.5 + rr(-6, 6), rr(0.2, 0.45), 0.07, 2.8, 2.2, 0.8, 15, st.y + 0.03);
      }
    }
  }

  private fxLap(racer: number, best: boolean): void {
    const f = this.track.frameAt(0, this.frame);
    const x = f.x;
    const y = f.y;
    const z = f.z;
    const rx = f.rx;
    const rz = f.rz;
    const hw = f.hw;
    const color = best ? 0 : 1 + (racer % 5);
    for (const side of [-1, 1]) {
      this.schedule(0, -1, x + rx * side * hw, y + 7, z + rz * side * hw, true, color, 1);
    }
    this.confetti(x, y + 6.5, z, 40, hw * 0.85, y + 0.05);
  }

  private fxFinish(racer: number, rank: number): void {
    const f = this.track.frameAt(0, this.frame);
    const x = f.x;
    const y = f.y;
    const z = f.z;
    const hw = f.hw;
    this.confetti(x, y + 6.5, z, 70, hw * 0.9, y + 0.05);
    const v = this.veh(racer);
    if (!v || !v.isPlayer) {
      // 别的车冲线：起点门上一发礼花
      this.schedule(0, -1, x, y + 8, z, true, rank, 1);
      return;
    }
    // 玩家完赛：礼花跟着车走，镜头拉远后正好在画面里
    const n = Math.round(8 * Math.max(0.5, this.rate));
    for (let i = 0; i < n; i++) {
      this.schedule(0.1 + i * 0.34, racer, rr(-10, 10), rr(4.5, 9), rr(10, 30), false, i + rank, rr(0.9, 1.4));
    }
  }

  private fxOvertake(st: VehicleState): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    this.glow(st.x, st.y + 0.9, st.z, st.vx, 0, st.vz, 2.4, 4.5, 0.32, 2.6, 2.0, 0.6, 0.55, FRAME.flare);
    for (let i = 0; i < 12; i++) {
      const lat = rr(-7, 7);
      this.spark(st.x - hx * 1.5, st.y + rr(0.3, 1.2), st.z - hz * 1.5, st.vx * 0.7 - hx * rr(3, 9) - hz * lat, rr(0, 2), st.vz * 0.7 - hz * rr(3, 9) + hx * lat, rr(0.25, 0.45), 0.07, 2.8, 2.2, 0.7, 0, -1e9);
    }
  }

  private fxItemPickup(box: number, item: ItemId): void {
    if (!this.props.boxPos(box, this.v3)) return;
    const x = this.v3.x;
    const y = this.v3.y;
    const z = this.v3.z;
    const c = ITEM_COLOR[item];
    this.floorY = y - 1.2;
    this.ring(x, y - 1.15, z, 1.5, 6, 0.4, c[0] * 2.4, c[1] * 2.4, c[2] * 2.4, 0.9);
    this.glow(x, y, z, 0, 0, 0, 2, 4, 0.25, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, 0.6, FRAME.flare);
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * TWO_PI;
      const sp = rr(2, 6);
      this.glow(x, y, z, Math.cos(a) * sp, rr(1, 6), Math.sin(a) * sp, 0.5, 0.08, rr(0.4, 0.75), c[0] * 2.4, c[1] * 2.4, c[2] * 2.4, 1, FRAME.star, 1.5, 5);
    }
  }

  private fxItemUse(st: VehicleState, item: ItemId): void {
    this.floorY = st.y;
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    const q = Math.max(0.4, this.rate);
    this.groundNormal(st);
    switch (item) {
      case 'missile':
        // 发射：车头前方一团火光 + 向前的火星
        this.glow(st.x + hx * 2.2, st.y + 0.6, st.z + hz * 2.2, 0, 0, 0, 1.6, 3.2, 0.2, 3.0, 1.6, 0.6, 0.7, FRAME.flare);
        for (let i = 0; i < 10; i++) {
          this.spark(st.x + hx * 2.2, st.y + 0.6, st.z + hz * 2.2, st.vx + hx * rr(8, 20) + rr(-3, 3), rr(-1, 3), st.vz + hz * rr(8, 20) + rr(-3, 3), rr(0.2, 0.4), 0.08, 3.0, 1.6, 0.5, 0, -1e9);
        }
        break;
      case 'shield':
        this.ring(st.x, st.y + 0.06, st.z, 1.5, 9, 0.45, 0.6, 2.0, 2.6, 0.9, this.nx, this.ny, this.nz);
        this.glow(st.x, st.y + 0.8, st.z, 0, 0, 0, 2.4, 4.5, 0.3, 0.6, 1.8, 2.4, 0.45);
        break;
      case 'oil':
        // 丢在车后：一摊溅开的油点
        for (let i = 0; i < Math.round(9 * q); i++) {
          this.puff(st.x - hx * 2.6 + rr(-0.8, 0.8), st.y + 0.2, st.z - hz * 2.6 + rr(-0.8, 0.8), st.vx * 0.2 + rr(-2.5, 2.5), rr(0.5, 2.5), st.vz * 0.2 + rr(-2.5, 2.5), 0.4, rr(1, 1.6), rr(0.4, 0.7), 0.05, 0.05, 0.08, 0.6);
        }
        break;
      case 'lightning':
        // 召唤闪电：自身一亮，一根光柱直冲天上
        this.glow(st.x, st.y + 1, st.z, 0, 0, 0, 3, 6, 0.3, 2.6, 2.4, 1.4, 0.6, FRAME.flare);
        this.pillar(st.x, st.y + 14, st.z, 28, 0.5, 0.3, 2.6, 2.4, 1.4);
        break;
      case 'magnet':
        this.ring(st.x, st.y + 0.06, st.z, 7, 2, 0.4, 2.4, 0.5, 2.0, 0.85, this.nx, this.ny, this.nz);
        break;
      case 'fog':
        for (let i = 0; i < Math.round(12 * q); i++) {
          this.puff(st.x + hx * rr(1, 6) + rr(-4, 4), st.y + rr(0.4, 2.5), st.z + hz * rr(1, 6) + rr(-4, 4), st.vx * 0.6 + rr(-1, 1), rr(0, 0.6), st.vz * 0.6 + rr(-1, 1), rr(2.5, 4), rr(5, 7.5), rr(1, 1.7), 0.68, 0.66, 0.82, 0.26);
        }
        break;
    }
  }

  private fxItemHit(st: VehicleState, item: ItemId): void {
    this.floorY = st.y;
    const x = st.x;
    const y = st.y;
    const z = st.z;
    const q = Math.max(0.4, this.rate);
    this.groundNormal(st);
    if (item === 'lightning') {
      // 闪电命中：一道从天而降的折线 + 车身四周的电火花
      for (const b of this.bolts) {
        if (b.t > 0) continue;
        b.t = 0.36; b.x = x; b.y = y; b.z = z;
        break;
      }
      this.glow(x, y + 1, z, 0, 0, 0, 4, 8, 0.3, 2.8, 2.6, 1.8, 0.75, FRAME.flare);
      this.ring(x, y + 0.06, z, 2, 12, 0.4, 2.4, 2.2, 1.2, 0.85, this.nx, this.ny, this.nz);
      for (let i = 0; i < Math.round(22 * q); i++) {
        this.spark(x + rr(-1, 1), y + rr(0.3, 1.3), z + rr(-1, 1), rr(-9, 9), rr(1, 9), rr(-9, 9), rr(0.25, 0.55), 0.08, 2.0, 2.4, 3.0, 12, y + 0.03);
      }
      return;
    }
    if (item === 'oil') {
      // 碾到油渍：车轮打滑，溅起油点和轮胎烟
      for (let i = 0; i < Math.round(12 * q); i++) {
        const sh = Math.random() < 0.5 ? 0.08 : rr(0.75, 0.9);
        this.puff(x + rr(-1, 1), y + 0.15, z + rr(-1, 1), st.vx * 0.4 + rr(-3, 3), rr(0.5, 2.5), st.vz * 0.4 + rr(-3, 3), 0.45, rr(1.4, 2.4), rr(0.5, 0.9), sh, sh, sh * 1.05, 0.42);
      }
      return;
    }
    // 追踪弹命中：火球 + 黑烟 + 冲击波 + 飞溅的火星
    this.glow(x, y + 0.8, z, 0, 0, 0, 3.5, 7.5, 0.2, 3.0, 2.4, 1.6, 0.8, FRAME.flare);
    this.ring(x, y + 0.06, z, 2, 13, 0.5, 2.4, 1.3, 0.4, 0.8, this.nx, this.ny, this.nz);
    for (let i = 0; i < Math.round(16 * q); i++) {
      const a = Math.random() * TWO_PI;
      const sp = rr(2, 7);
      const t = Math.random();
      this.glow(x, y + 0.8, z, Math.cos(a) * sp, rr(1, 6), Math.sin(a) * sp, rr(1.4, 2.4), 0.3, rr(0.35, 0.65), 2.8, lerp(1.8, 0.6, t), lerp(0.8, 0.15, t), 0.85, FRAME.glow, 2.5, -1);
    }
    for (let i = 0; i < Math.round(12 * q); i++) {
      const sh = rr(0.12, 0.28);
      this.puff(x + rr(-1, 1), y + rr(0.4, 1.2), z + rr(-1, 1), rr(-2.5, 2.5), rr(1.5, 4), rr(-2.5, 2.5), 1, rr(3, 4.6), rr(0.9, 1.6), sh, sh, sh, 0.5);
    }
    for (let i = 0; i < Math.round(30 * q); i++) {
      this.spark(x, y + 0.8, z, st.vx * 0.4 + rr(-13, 13), rr(2, 13), st.vz * 0.4 + rr(-13, 13), rr(0.35, 0.8), rr(0.07, 0.13), 3.0, lerp(2.2, 1.0, Math.random()), 0.4, 16, y + 0.03);
    }
  }

  private fxShieldBlock(racer: number, st: VehicleState): void {
    this.floorY = st.y;
    const v = this.veh(racer);
    if (v) v.shield.flash = 1;
    const x = st.x;
    const y = st.y;
    const z = st.z;
    this.groundNormal(st);
    this.ring(x, y + 0.06, z, 3, 11, 0.45, 0.7, 1.6, 2.0, 0.75, this.nx, this.ny, this.nz);
    this.glow(x, y + 0.9, z, 0, 0, 0, 3, 5.5, 0.25, 1.4, 2.4, 2.8, 0.3, FRAME.flare);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * TWO_PI;
      const sp = rr(5, 11);
      this.glow(x + Math.cos(a) * 1.6, y + rr(0.4, 1.4), z + Math.sin(a) * 1.6, Math.cos(a) * sp, rr(0, 5), Math.sin(a) * sp, 0.45, 0.06, rr(0.35, 0.6), 1.2, 2.4, 3.0, 1, FRAME.shard, 2, 4);
    }
  }

  private fxReset(st: VehicleState): void {
    this.floorY = st.y;
    const x = st.x;
    const y = st.y;
    const z = st.z;
    this.groundNormal(st);
    this.pillar(x, y + 7, z, 14, 1.1, 0.4, 1.6, 2.2, 3.0);
    this.ring(x, y + 0.06, z, 2, 11, 0.55, 1.4, 2.2, 3.0, 0.9, this.nx, this.ny, this.nz);
    this.glow(x, y + 0.8, z, 0, 0, 0, 3, 6, 0.3, 1.6, 2.2, 3.0, 0.6, FRAME.flare);
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * TWO_PI;
      this.glow(x + Math.cos(a) * rr(0.8, 2), y + rr(0.1, 0.6), z + Math.sin(a) * rr(0.8, 2), 0, rr(3, 7), 0, 0.4, 0.05, rr(0.45, 0.8), 1.4, 2.2, 3.0, 1, FRAME.star, 0.8, 0);
    }
  }

  // ------------------------------------------------------------ 收尾

  dispose(): void {
    for (const v of this.vehicles) v.shield.dispose();
    this.vehicles.length = 0;
    this.P.dispose();
    this.flames.dispose();
    this.skid.dispose();
    this.props.dispose();
    this.shieldGeo.dispose();
  }
}
