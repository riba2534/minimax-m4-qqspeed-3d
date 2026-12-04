import { clamp, damp, mod, smoothstep, wrapAngle } from '../core/math';
import { BOOSTS, PHYS, integrateVertical } from './physics';
import type { RaceContext, Racer } from './racer';
import type { Track, TrackFrame } from './track';
import { createVehicleState, type CarSpec, type ItemId, type VehicleState } from './types';

function makeFrame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

/**
 * 沿行车线自动驾驶。不走真实物理，而是直接在赛道坐标里推进 (s, d)，
 * 好处是永远不会卡住、不会冲出赛道，圈速稳定可预测。
 * AI 车和「玩家完赛后的巡航」共用。
 */
export class AutoPilot {
  skill: number;
  /** 个人横向偏好（米），让 AI 不会完全重线 */
  lane: number;
  /** 巡航倍率，完赛后调低 */
  cruise = 1;
  /** 直道极速倍率：水平越低，AI 的直道极速也略低，难度差别才明显 */
  topScale = 1;

  private wob: number;
  private dOff = 0;
  private gauge = 0;
  private nitroLeft = 0;
  private boostLeft = 0;
  private padCooldown = 0;
  private driftAng = 0;
  private drifting = false;
  private frame = makeFrame();

  constructor(skill = 0.95, lane = 0, seed = 0) {
    this.skill = skill;
    this.lane = lane;
    this.wob = seed * 6.283;
  }

  reset(d: number): void {
    this.dOff = d;
    this.gauge = 0;
    this.nitroLeft = 0;
    this.boostLeft = 0;
    this.padCooldown = 0;
    this.driftAng = 0;
    this.drifting = false;
  }

  shiftLateral(dd: number): void {
    this.dOff += dd;
  }

  drive(st: VehicleState, spec: CarSpec, selfId: number, dt: number, race: RaceContext, rubber = 1): void {
    const track = race.track;
    const L = track.length;
    const n = track.n;

    this.nitroLeft = Math.max(0, this.nitroLeft - dt);
    this.boostLeft = Math.max(0, this.boostLeft - dt);
    this.padCooldown -= dt;
    st.stun = Math.max(0, st.stun - dt);
    st.shield = Math.max(0, st.shield - dt);
    st.shock = Math.max(0, st.shock - dt);
    st.magnet = Math.max(0, st.magnet - dt);
    st.fog = Math.max(0, st.fog - dt);

    let v = st.speed;
    const idx = Math.floor(mod(st.s, L) / track.ds) % n;

    // 目标速度：弯道剖面 × 水平，再受极速和状态限制
    let top = spec.topSpeed * this.topScale;
    if (st.shock > 0) top *= PHYS.SHOCK_FACTOR;
    let push = 0;
    if (this.nitroLeft > 0) {
      top += spec.nitroPower;
      push = PHYS.NITRO_ACCEL;
    }
    if (this.boostLeft > 0) {
      top += BOOSTS.pad.power;
      push = Math.max(push, PHYS.BOOST_ACCEL);
    }
    if (st.magnet > 0) top += PHYS.MAGNET_BONUS;
    let target = Math.min(track.lineV[idx]! * this.skill * rubber * this.cruise, top);
    if (st.stun > 0) target = Math.min(target, top * PHYS.STUN_FACTOR);

    if (v < target) {
      const r = clamp(v / top, 0, 1);
      let a = spec.accel * (1 - r * r);
      if (push > 0) a = Math.max(a, push * (1 - r ** 4));
      v = Math.min(target, v + a * dt);
    } else {
      v = Math.max(target, v - 26 * dt);
    }

    const s = mod(st.s + v * dt, L);
    const i = Math.floor(s / track.ds) % n;

    // 横向：行车线 + 个人偏好 + 轻微摆动 + 避让前车
    const f = track.frameAt(s, this.frame);
    const lim = Math.max(0, f.hw - 1.9);
    // 摆动相位用比赛时钟（出发后才走）：联机时各客户端的等待时间不同，用总时钟会让 AI 走位分歧
    let want = track.lineD[i]! * 0.85 + this.lane + Math.sin(race.time * 0.35 + this.wob) * 0.8;
    const others = race.racers;
    for (let k = 0; k < others.length; k++) {
      const o = others[k]!;
      if (o.id === selfId) continue;
      if (race.online && o.kind !== 'ai') continue;
      const os = o.state;
      const gap = mod(os.s - s + L / 2, L) - L / 2;
      if (gap > -3 && gap < 22 && os.speed < v + 2) {
        const dd = os.d - this.dOff;
        if (Math.abs(dd) < 2.8) want += (dd >= 0 ? -1 : 1) * (2.8 - Math.abs(dd)) * 1.2;
      }
    }
    want = clamp(want, -lim, lim);
    this.dOff = damp(this.dOff, want, 2.5, dt);

    // 姿态
    st.s = s;
    st.d = this.dOff;
    st.idx = i;
    st.x = f.x + f.rx * this.dOff;
    st.z = f.z + f.rz * this.dOff;
    const tAng = Math.atan2(f.tx, f.tz);

    // 漂移只是演出：弯越急、车速越高，车身甩得越开
    const wantAng = clamp(f.curv * 16, -0.7, 0.7) * smoothstep(28, 44, v) * (st.grounded ? 1 : 0.3);
    this.driftAng = damp(this.driftAng, wantAng, 6, dt);
    const drifting = Math.abs(this.driftAng) > 0.2 && v > 25;
    if (drifting !== this.drifting) {
      this.drifting = drifting;
      if (drifting) race.emit({ type: 'driftStart', racer: selfId });
      else race.emit({ type: 'driftEnd', racer: selfId, duration: 0.8, valid: false });
    }
    st.drifting = drifting;
    st.driftDir = Math.sign(this.driftAng);
    st.heading = wrapAngle(tAng - this.driftAng);
    st.velAng = tAng;
    st.slip = -this.driftAng;
    st.vx = Math.sin(tAng) * v;
    st.vz = Math.cos(tAng) * v;
    st.speed = v;
    st.fwdSpeed = v * Math.cos(this.driftAng);
    st.steer = clamp(f.curv * 40, -1, 1);
    st.throttle = true;

    integrateVertical(st, track, s, v, dt, selfId, race);

    // 集气与氮气：直道上有气就放
    if (drifting) this.gauge += 0.11 * spec.nitroCharge * dt;
    if (this.gauge >= 1 && this.nitroLeft <= 0 && v > 30 && this.straightAhead(track, i, 60)) {
      this.nitroLeft = spec.nitroDuration;
      this.gauge = 0;
      race.emit({ type: 'boost', racer: selfId, kind: 'nitro' });
    }
    st.nitroTime = this.nitroLeft;
    st.nitroGauge = Math.min(1, this.gauge);
    st.nitroCount = this.gauge >= 1 ? 1 : 0;
    st.boostTime = this.boostLeft;
    st.boostPower = this.boostLeft > 0 ? BOOSTS.pad.power : 0;
    st.boostKind = this.boostLeft > 0 ? 'pad' : null;

    // 加速带
    if (st.grounded && this.padCooldown <= 0) {
      const pads = track.boosts;
      for (let k = 0; k < pads.length; k++) {
        const b = pads[k]!;
        const u = mod(s - b.s, L);
        if (u <= b.len && Math.abs(this.dOff - b.d) <= b.width / 2 + 0.7) {
          this.boostLeft = BOOSTS.pad.time;
          this.padCooldown = 1.2;
          race.emit({ type: 'boost', racer: selfId, kind: 'pad' });
          break;
        }
      }
    }
  }

  private straightAhead(track: Track, idx: number, meters: number): boolean {
    const steps = Math.ceil(meters / track.ds);
    for (let k = 0; k < steps; k += 2) {
      if (Math.abs(track.curv[(idx + k) % track.n]!) > 1 / 140) return false;
    }
    return true;
  }
}

/** AI 车 */
export class AIVehicle implements Racer {
  readonly kind = 'ai' as const;
  readonly state = createVehicleState();
  item: ItemId | null = null;
  /** 橡皮筋倍率，由 Race 每帧设置 */
  rubber = 1;
  private auto: AutoPilot;
  private track: Track | null = null;
  private frame = makeFrame();

  constructor(
    readonly id: number,
    readonly name: string,
    readonly spec: CarSpec,
    readonly paint: string,
    skill: number,
    seed: number,
  ) {
    const lane = ((seed % 7) / 6 - 0.5) * 2.4;
    this.auto = new AutoPilot(skill, lane, seed * 0.37);
    this.auto.topScale = Math.min(1, 0.5 + skill * 0.5);
  }

  step(dt: number, race: RaceContext): void {
    // 发车前原地不动，和玩家一样等倒计时结束
    if (race.phase === 'grid' || race.phase === 'countdown') return;
    this.auto.drive(this.state, this.spec, this.id, dt, race, this.rubber);
  }

  displace(dx: number, dz: number, dvx: number, dvz: number): void {
    const track = this.track;
    if (!track) return;
    const f = track.frameAt(this.state.s, this.frame);
    this.state.s = mod(this.state.s + dx * f.tx + dz * f.tz, track.length);
    this.auto.shiftLateral(dx * f.rx + dz * f.rz);
    this.state.speed = Math.max(0, this.state.speed + dvx * f.tx + dvz * f.tz);
  }

  placeOnGrid(track: Track, slot: number): void {
    this.track = track;
    const g = track.gridSlot(slot);
    const st = this.state;
    const f = track.frameAt(g.s, this.frame);
    st.s = g.s;
    st.d = g.d;
    st.idx = Math.floor(g.s / track.ds) % track.n;
    st.x = f.x + f.rx * g.d;
    st.z = f.z + f.rz * g.d;
    st.y = track.heightAt(g.s);
    st.heading = Math.atan2(f.tx, f.tz);
    st.velAng = st.heading;
    this.auto.reset(g.d);
  }
}

/** 联机远端车：状态由网络层写入，自己不推进物理 */
export class RemoteVehicle implements Racer {
  readonly kind = 'remote' as const;
  readonly state = createVehicleState();
  item: ItemId | null = null;

  constructor(
    readonly id: number,
    readonly name: string,
    readonly spec: CarSpec,
    readonly paint: string,
  ) {}

  step(): void {
    // 网络层负责写入 state
  }

  displace(): void {
    // 远端车的位置以对方为准
  }

  placeOnGrid(track: Track, slot: number): void {
    const g = track.gridSlot(slot);
    const st = this.state;
    const f = track.frameAt(g.s, makeFrame());
    st.s = g.s;
    st.d = g.d;
    st.idx = Math.floor(g.s / track.ds) % track.n;
    st.x = f.x + f.rx * g.d;
    st.z = f.z + f.rz * g.d;
    st.y = track.heightAt(g.s);
    st.heading = Math.atan2(f.tx, f.tz);
    st.velAng = st.heading;
  }
}
