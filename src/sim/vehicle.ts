import { angleDiff, clamp, moveToward, wrapAngle } from '../core/math';
import { AutoPilot } from './autopilot';
import { BOOSTS, PHYS, integrateVertical } from './physics';
import type { RaceContext, Racer } from './racer';
import type { Track, TrackFrame, TrackProjection } from './track';
import {
  createVehicleState,
  emptyInput,
  type BoostKind,
  type CarSpec,
  type InputState,
  type ItemId,
} from './types';

function makeFrame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

/**
 * 玩家车：竞速漂移手感的核心。
 *
 * 模型：车身朝向 heading 和运动方向 velAng 分开。
 *   - 正常行驶时运动方向飞快追上车身朝向（抓地）。
 *   - 按住漂移时车身朝弯里猛转，运动方向慢慢跟上，于是甩出一个侧滑角。
 *   - 侧滑角越大，路线转得越快，同时掉一点速、攒氮气。
 *   - 松开漂移后车身迅速回正，此时立刻再按一下油门就是「小喷」。
 */
export class PlayerVehicle implements Racer {
  readonly kind = 'player' as const;
  readonly state = createVehicleState();
  item: ItemId | null = null;
  input: InputState = emptyInput();
  /** 逆行超过 1.2 秒 */
  wrongWay = false;

  private auto = new AutoPilot(0.9);
  private nitroQueue = 0;
  private driftArmed = true;
  private driftClean = true;
  private steerWasIdle = true;
  private miniWindow = 0;
  private landWindow = 0;
  private wallWindow = 0;
  private chainDrifts = 0;
  private chainBoosts = 0;
  private prevDriftEnd = -99;
  private throttleEdgeClock = -99;
  private startUsed = false;
  private padCooldown = 0;
  private resetCooldown = 0;
  private freeze = 0;
  private wrongWayTime = 0;
  /** 完赛后是否已经交给自动驾驶巡航 */
  private cruising = false;
  private proj: TrackProjection = { idx: -1, s: 0, d: 0 };
  private frame = makeFrame();

  constructor(
    readonly id: number,
    readonly name: string,
    readonly spec: CarSpec,
    readonly paint: string,
  ) {}

  placeOnGrid(track: Track, slot: number): void {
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
    st.vx = st.vz = st.vy = 0;
    st.speed = 0;
    st.lap = -1;
    st.progress = st.lap * track.length + st.s;
    this.auto.reset(g.d);
    this.cruising = false;
  }

  displace(dx: number, dz: number, dvx: number, dvz: number): void {
    const st = this.state;
    st.x += dx;
    st.z += dz;
    st.vx += dvx;
    st.vz += dvz;
  }

  /** 出发瞬间：出发前 0.15 秒内按下油门的算超级起步 */
  onGo(race: RaceContext): void {
    if (race.clock - this.throttleEdgeClock < 0.15 && !this.startUsed) {
      this.startUsed = true;
      this.applyBoost('start', race);
    }
  }

  step(dt: number, race: RaceContext): void {
    const st = this.state;
    if (st.finished) {
      // 完赛后交给自动驾驶巡航。先让它从当前车位接手，否则第一帧会被拉回发车格
      if (!this.cruising) {
        this.cruising = true;
        this.auto.reset(st.d);
      }
      const nitroCount = st.nitroCount;
      const nitroGauge = st.nitroGauge;
      this.auto.drive(st, this.spec, this.id, dt, race);
      st.nitroCount = nitroCount;
      st.nitroGauge = nitroGauge;
      return;
    }
    if (race.phase !== 'racing') {
      // 倒计时：车不动，只记按键边沿
      if (this.upEdge()) this.throttleEdgeClock = race.clock;
      this.rememberInput();
      st.throttle = this.input.throttle;
      return;
    }

    const P = PHYS;
    const spec = this.spec;
    const track = race.track;
    const inp = this.input;

    // ---- 计时器
    this.freeze = Math.max(0, this.freeze - dt);
    this.padCooldown -= dt;
    this.resetCooldown -= dt;
    this.miniWindow = Math.max(0, this.miniWindow - dt);
    this.landWindow = Math.max(0, this.landWindow - dt);
    this.wallWindow = Math.max(0, this.wallWindow - dt);
    st.stun = Math.max(0, st.stun - dt);
    st.shield = Math.max(0, st.shield - dt);
    st.shock = Math.max(0, st.shock - dt);
    st.magnet = Math.max(0, st.magnet - dt);
    st.fog = Math.max(0, st.fog - dt);

    if (st.nitroTime > 0) {
      st.nitroTime -= dt;
      if (st.nitroTime <= 0) {
        st.nitroTime = 0;
        race.emit({ type: 'nitroEnd', racer: this.id });
        if (this.nitroQueue > 0) {
          // 上一瓶还没用完时按的氮气，自动接上
          this.nitroQueue--;
          st.nitroTime = spec.nitroDuration;
          race.emit({ type: 'boost', racer: this.id, kind: 'nitro' });
        }
      }
    }
    if (st.boostTime > 0) {
      st.boostTime -= dt;
      if (st.boostTime <= 0) {
        st.boostTime = 0;
        st.boostPower = 0;
        st.boostKind = null;
      }
    }

    // ---- 输入
    const active = st.stun <= 0 && this.freeze <= 0;
    const throttle = active && inp.throttle;
    const brake = active && inp.brake;
    const steerIn = active ? clamp(inp.steer, -1, 1) : 0;
    const driftKey = active && inp.drift;
    const upEdge = this.upEdge();
    const driftEdge = inp.drift && !st.prevDrift;
    const nitroEdge = inp.nitro && !st.prevNitro;
    const resetEdge = inp.reset && !st.prevReset;
    if (upEdge) this.throttleEdgeClock = race.clock;
    if (driftEdge) this.driftArmed = true;
    if (driftKey && this.steerWasIdle && Math.abs(steerIn) > 0.3) this.driftArmed = true;
    this.steerWasIdle = Math.abs(steerIn) <= 0.3;

    const steerRate = Math.abs(steerIn) < Math.abs(st.steer) || steerIn * st.steer < 0 ? P.STEER_RETURN : P.STEER_RATE;
    st.steer = moveToward(st.steer, steerIn, steerRate * dt);
    st.throttle = throttle;

    let h = st.heading;
    let fx = Math.sin(h);
    let fz = Math.cos(h);
    let vf = st.vx * fx + st.vz * fz;
    let sp = Math.hypot(st.vx, st.vz);
    // 停稳后继续按住刹车（不踩油门）就是倒车
    const reversing = !st.drifting && (vf < -0.3 || (st.grounded && brake && !throttle && sp < 0.6));

    // ---- 漂移状态机
    if (st.drifting) {
      st.driftTime += dt;
      if (!driftKey) this.endDrift(race, true);
      else if (sp < P.DRIFT_END_SPEED) this.endDrift(race, false);
    } else if (driftKey && this.driftArmed && Math.abs(steerIn) > 0.3 && sp > P.DRIFT_MIN_SPEED && st.grounded) {
      st.drifting = true;
      st.driftDir = steerIn > 0 ? 1 : -1;
      st.driftTime = 0;
      this.driftArmed = false;
      this.driftClean = true;
      race.emit({ type: 'driftStart', racer: this.id });
    }

    // ---- 转向
    if (st.drifting) {
      // 同向打满角度更大、路线更紧；反向打满角度收小、路线更开
      const same = st.steer * st.driftDir;
      const yaw = clamp(P.DRIFT_YAW_BASE + same * P.DRIFT_YAW_STEER, P.DRIFT_YAW_MIN, P.DRIFT_YAW_MAX) * spec.handling;
      h -= st.driftDir * yaw * dt;
    } else if (st.grounded) {
      const yawMax = Math.min(Math.abs(vf) / P.YAW_LOW_RADIUS, P.YAW_HIGH * spec.handling);
      h -= st.steer * yawMax * (vf >= 0 ? 1 : -1) * dt;
    } else {
      h -= st.steer * P.AIR_YAW * dt;
    }
    h = wrapAngle(h);
    st.heading = h;
    fx = Math.sin(h);
    fz = Math.cos(h);

    // ---- 速度
    if (!reversing) {
      let velAng = sp > 0.3 ? Math.atan2(st.vx, st.vz) : h;
      if (st.grounded) {
        const grip = st.drifting ? P.GRIP_DRIFT : P.GRIP_NORMAL;
        velAng += angleDiff(h, velAng) * (1 - Math.exp(-grip * dt));
      }
      const slip = angleDiff(h, velAng);

      let top = spec.topSpeed;
      let push = 0;
      if (st.nitroTime > 0) {
        top += spec.nitroPower;
        push = P.NITRO_ACCEL;
      }
      if (st.boostTime > 0) {
        top += st.boostPower;
        push = Math.max(push, P.BOOST_ACCEL);
      }
      if (st.magnet > 0) top += P.MAGNET_BONUS;
      if (st.shock > 0) top *= P.SHOCK_FACTOR;
      if (st.stun > 0) top *= P.STUN_FACTOR;

      if (throttle || push > 0) {
        if (sp < top) {
          const r = sp / top;
          let a = spec.accel * (1 - r * r);
          if (push > 0) a = Math.max(a, push * (1 - r ** 4));
          sp = Math.min(top, sp + a * dt);
        } else {
          sp = Math.max(top, sp - P.OVERSPEED_DECAY * dt);
        }
      } else if (brake) {
        sp = Math.max(0, sp - P.BRAKE * dt);
      } else {
        sp = Math.max(0, sp - P.COAST * dt);
      }
      if (st.drifting && st.grounded) {
        sp *= 1 - P.DRIFT_SCRUB * Math.min(1, Math.abs(slip) / 0.5) * spec.driftLoss * dt;
      }
      st.vx = Math.sin(velAng) * sp;
      st.vz = Math.cos(velAng) * sp;
      st.velAng = velAng;
      st.slip = slip;
    } else {
      // 倒车：速度分解成沿车头和横向，横向直接衰减
      const rx = -fz;
      const rz = fx;
      let vl = st.vx * rx + st.vz * rz;
      vl *= Math.exp(-P.GRIP_NORMAL * dt);
      if (throttle) vf = moveToward(vf, 0, spec.accel * dt);
      else if (brake) vf = Math.max(-P.REVERSE_MAX, vf - P.REVERSE_ACCEL * dt);
      else vf = moveToward(vf, 0, P.COAST * dt);
      st.vx = fx * vf + rx * vl;
      st.vz = fz * vf + rz * vl;
      st.velAng = vf < 0 ? wrapAngle(h + Math.PI) : h;
      st.slip = 0;
    }

    // ---- 集气
    if (st.drifting && st.grounded) {
      st.nitroGauge +=
        P.GAUGE_RATE * Math.min(1.6, Math.abs(st.slip) / 0.6) * clamp(sp / 45, 0.4, 1.3) * spec.nitroCharge * dt;
      if (st.nitroGauge >= 1) {
        if (st.nitroCount < P.NITRO_MAX) {
          st.nitroCount++;
          st.nitroGauge -= 1;
        } else {
          st.nitroGauge = 1;
        }
      }
    }

    // ---- 各种喷
    if (upEdge && active) {
      if (this.miniWindow > 0) {
        const kind: BoostKind =
          this.chainBoosts === 0 && this.chainDrifts >= 2 ? 'duanwei' : this.chainBoosts >= 1 ? 'double' : 'mini';
        this.chainBoosts++;
        this.miniWindow = 0;
        this.applyBoost(kind, race);
      } else if (this.landWindow > 0) {
        this.landWindow = 0;
        this.applyBoost('land', race);
      } else if (this.wallWindow > 0) {
        this.wallWindow = 0;
        this.applyBoost('wall', race);
      } else if (race.time < P.START_WINDOW && !this.startUsed) {
        this.startUsed = true;
        this.applyBoost('start', race);
      }
    }
    if (nitroEdge && active && st.nitroCount > 0) {
      st.nitroCount--;
      if (st.nitroTime > 0) {
        this.nitroQueue++;
      } else {
        st.nitroTime = spec.nitroDuration;
        race.emit({ type: 'boost', racer: this.id, kind: 'nitro' });
      }
    }

    // ---- 位移
    st.x += st.vx * dt;
    st.z += st.vz * dt;

    // ---- 护栏
    track.project(st.x, st.z, st.idx, this.proj);
    let { s, d } = this.proj;
    st.idx = this.proj.idx;
    const fr = track.frameAt(s, this.frame);
    const hw = fr.hw - P.CAR_HALF_WIDTH;
    if (Math.abs(d) > hw) {
      const side = d > 0 ? 1 : -1;
      const over = Math.abs(d) - hw;
      st.x -= fr.rx * side * over;
      st.z -= fr.rz * side * over;
      const vn = (st.vx * fr.rx + st.vz * fr.rz) * side;
      if (vn > 0) {
        const sp0 = Math.hypot(st.vx, st.vz);
        st.vx -= (1 + P.WALL_RESTITUTION) * vn * side * fr.rx;
        st.vz -= (1 + P.WALL_RESTITUTION) * vn * side * fr.rz;
        // 撞得越正，掉速越多；蹭墙几乎不掉
        const impact = sp0 > 1 ? vn / sp0 : 1;
        const keep = 1 - clamp(impact * 1.15, 0, 0.8);
        st.vx *= keep;
        st.vz *= keep;
        // 车头往赛道方向摆正，免得一直顶墙
        const along = st.vx * fr.tx + st.vz * fr.tz;
        const tAng = Math.atan2(fr.tx, fr.tz) + (along < 0 ? Math.PI : 0);
        st.heading = wrapAngle(st.heading + angleDiff(tAng, st.heading) * clamp(vn / 18, 0.12, 0.6));
        if (vn > P.WALL_HIT_MIN) {
          this.driftClean = false;
          race.emit({
            type: 'wallHit',
            racer: this.id,
            intensity: vn,
            side,
            x: st.x + fr.rx * side * P.CAR_HALF_WIDTH,
            z: st.z + fr.rz * side * P.CAR_HALF_WIDTH,
          });
          if (vn < P.WALL_BOOST_MAX) this.wallWindow = P.WALL_BOOST_WINDOW;
          if (st.drifting && vn > 6) this.endDrift(race, false);
        }
      }
      d = side * hw;
    }
    st.s = s;
    st.d = d;

    // ---- 垂直方向：贴地 / 腾空 / 落地
    const along = st.vx * fr.tx + st.vz * fr.tz;
    const wasGrounded = st.grounded;
    integrateVertical(st, track, s, along, dt, this.id, race);
    if (wasGrounded && st.grounded === false) this.landWindow = 0;
    else if (!wasGrounded && st.grounded) this.landWindow = P.LAND_WINDOW;

    // ---- 加速带
    if (st.grounded && this.padCooldown <= 0) {
      for (const b of track.boosts) {
        const u = (((s - b.s) % track.length) + track.length) % track.length;
        if (u <= b.len && Math.abs(d - b.d) <= b.width / 2 + 0.7) {
          this.padCooldown = 1.2;
          this.applyBoost('pad', race);
          break;
        }
      }
    }

    // ---- 复位
    if (resetEdge && st.stun <= 0 && this.resetCooldown <= 0) this.reset(race);

    // ---- 逆行检测
    const hx = Math.sin(st.heading);
    const hz = Math.cos(st.heading);
    if (hx * fr.tx + hz * fr.tz < -0.35 && st.speed > 4) this.wrongWayTime += dt;
    else this.wrongWayTime = 0;
    this.wrongWay = this.wrongWayTime > 1.2;

    // ---- 派生量
    st.speed = Math.hypot(st.vx, st.vz);
    if (st.speed > 0.3) st.velAng = Math.atan2(st.vx, st.vz);
    st.fwdSpeed = st.vx * hx + st.vz * hz;
    st.slip = st.speed > 0.3 ? angleDiff(st.heading, st.velAng) : 0;
    this.rememberInput();
  }

  /** 油门上升沿：重新按下油门，或者按了一下小喷键 */
  private upEdge(): boolean {
    const inp = this.input;
    const st = this.state;
    return (inp.throttle && !st.prevThrottle) || (inp.boost && !st.prevBoost);
  }

  private rememberInput(): void {
    const inp = this.input;
    const st = this.state;
    st.prevThrottle = inp.throttle;
    st.prevDrift = inp.drift;
    st.prevNitro = inp.nitro;
    st.prevItem = inp.item;
    st.prevReset = inp.reset;
    st.prevBoost = inp.boost;
  }

  /** 把车放回赛道中央、车头朝前 */
  reset(race: RaceContext): void {
    const st = this.state;
    const track = race.track;
    if (st.drifting) this.endDrift(race, false);
    const f = track.frameAt(st.s, this.frame);
    st.x = f.x;
    st.z = f.z;
    st.d = 0;
    st.y = track.heightAt(st.s);
    st.heading = Math.atan2(f.tx, f.tz);
    st.velAng = st.heading;
    st.vx = st.vz = st.vy = 0;
    st.speed = 0;
    st.fwdSpeed = 0;
    st.slip = 0;
    st.grounded = true;
    st.stun = 0;
    this.freeze = 0.45;
    this.resetCooldown = 2;
    this.auto.reset(0);
    race.emit({ type: 'reset', racer: this.id });
  }

  private applyBoost(kind: BoostKind, race: RaceContext): void {
    const st = this.state;
    const b = BOOSTS[kind];
    if (b.time >= st.boostTime) st.boostKind = kind;
    st.boostTime = Math.max(st.boostTime, b.time);
    st.boostPower = Math.max(st.boostPower, b.power);
    race.emit({ type: 'boost', racer: this.id, kind });
  }

  private endDrift(race: RaceContext, clean: boolean): void {
    const st = this.state;
    const valid = clean && this.driftClean && st.driftTime >= PHYS.DRIFT_MIN_TIME;
    st.drifting = false;
    if (race.clock - this.prevDriftEnd < PHYS.CHAIN_WINDOW) {
      this.chainDrifts++;
    } else {
      this.chainDrifts = 1;
      this.chainBoosts = 0;
    }
    if (valid) this.miniWindow = PHYS.MINI_WINDOW;
    this.prevDriftEnd = race.clock;
    race.emit({ type: 'driftEnd', racer: this.id, duration: st.driftTime, valid });
  }
}
