import * as THREE from 'three';
import { angleDiff, clamp, damp, lerp, mod, smoothstep } from '../core/math';
import type { Track, TrackFrame, TrackProjection } from '../sim/track';
import type { VehicleState } from '../sim/types';

type CamMode = 'intro' | 'race' | 'finish';

const BASE_FOV = 64;
/** 相机离路面至少这么高 */
const MIN_CLEAR = 1.5;
/** 离护栏内侧至少这么远（近裁剪面 0.3） */
const WALL_MARGIN = 1.6;
/** 发车绕车时贴得近一些：车在发车格靠右，离右护栏只有四米多，离墙太远就绕不开了 */
const INTRO_WALL_MARGIN = 0.9;
/** 隧道里相机最高只能到路面以上这么高（不知道顶有多高，按最保守的来） */
const TUNNEL_CLEAR = 2.5;
const TUNNEL_MARGIN = 14;
/** 发车前绕车半圈用时；grid 1.2 秒 + 倒计时 3 秒，绕完正好落到车后 */
const INTRO_TIME = 3.5;
const INTRO_ORBIT = 2.65;

function makeFrame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

/**
 * 追尾相机。
 * 比赛中跟的是运动方向：漂移时车身甩出去，镜头留在运动方向上，能看到车的侧面。
 * 加速时视野变宽、略微拉远；高速带一点抖动。
 * intro = 发车前绕车半圈落到车后；finish = 玩家完赛后拉远升高、绕到侧前方。
 * 相机始终留在赛道走廊里：不钻地、不穿护栏、进隧道压低。
 */
export class ChaseCamera {
  private yaw = 0;
  private fov = BASE_FOV;
  private inited = false;
  private shakeAmount = 0;
  private proj: TrackProjection = { idx: -1, s: 0, d: 0 };
  private lookProj: TrackProjection = { idx: -1, s: 0, d: 0 };
  private frame = makeFrame();
  private time = 0;
  private introT = 0;
  private finishT = 0;
  private lastMode: CamMode = 'race';
  private orbitSide = 1;
  private baseY = 0;
  private lookY = 0;
  private roll = 0;
  private yawRate = 0;
  private orbit = 0;
  private dist = 7.2;
  private height = 2.75;
  private ahead = 8;
  private tunnels: { s0: number; len: number }[] | null = null;

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** 立刻对准（开局、复位时） */
  snap(st: VehicleState): void {
    this.yaw = st.speed > 3 && st.fwdSpeed >= -0.5 ? st.velAng : st.heading;
    this.inited = true;
    this.fov = BASE_FOV;
    this.baseY = st.y;
    this.lookY = st.y + 1.25;
    this.yawRate = 0;
    this.roll = 0;
    this.orbit = 0;
    this.dist = 7.2;
    this.height = 2.75;
    this.ahead = 8;
    this.shakeAmount = 0;
    this.introT = 0;
    this.finishT = 0;
    // 贴着哪边护栏就往哪边绕，绕的那一侧没有别的车
    this.orbitSide = st.d >= 0 ? 1 : -1;
  }

  /** 抖动一下，amount 约 0..1 */
  shake(amount: number): void {
    this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  /** s 处（往前留一点余量）是不是隧道 */
  private inTunnel(s: number, track: Track): boolean {
    if (!this.tunnels) {
      this.tunnels = [];
      for (const f of track.features) if (f.type === 'tunnel') this.tunnels.push({ s0: f.s0, len: f.s1 - f.s0 });
    }
    const L = track.length;
    for (const t of this.tunnels) {
      if (mod(s - t.s0 + TUNNEL_MARGIN, L) <= t.len + TUNNEL_MARGIN) return true;
    }
    return false;
  }

  /**
   * boost: 0..1，加速强度。
   * mode：intro = 发车前（可以绕车拍），race = 比赛中，finish = 玩家完赛后（可以拉远或绕到侧前方）。
   */
  update(st: VehicleState, track: Track, dt: number, boost: number, mode: CamMode = 'race'): void {
    if (!this.inited) this.snap(st);
    this.time += dt;
    if (mode === 'intro') {
      if (this.lastMode !== 'intro') this.introT = 0;
      this.introT += dt;
    }
    this.finishT = mode === 'finish' ? this.finishT + dt : 0;
    this.lastMode = mode;

    // 倒车时留在车后，不跟着速度方向掉头（操作是相对车身的）
    const moving = st.speed > 3 && st.fwdSpeed >= -0.5;
    const travel = moving ? st.velAng : st.heading;
    // 镜头略偏向车头一点：漂移时能看到车甩出去的姿态，又不至于跟着车身一起甩
    const wantYaw = travel + (moving ? angleDiff(st.heading, st.velAng) * 0.12 : 0);
    const prevYaw = this.yaw;
    this.yaw += angleDiff(wantYaw, this.yaw) * (1 - Math.exp(-(moving ? 6.5 : 3.5) * dt));
    if (dt > 0) this.yawRate = damp(this.yawRate, angleDiff(this.yaw, prevYaw) / dt, 5, dt);

    const speedK = clamp(st.speed / 60, 0, 1.3);
    let tDist = 7.2 + boost * 1.5 + speedK * 0.3;
    let tHeight = 2.75 + boost * 0.15;
    let tAhead = 8 + boost * 3;
    let tOrbit = 0;
    let tFov = BASE_FOV - 2 + speedK * 5 + boost * 16;
    let rate = 5;
    if (mode === 'intro') {
      const k = 1 - smoothstep(0, INTRO_TIME, this.introT);
      tOrbit = INTRO_ORBIT * k * this.orbitSide;
      tDist = lerp(tDist, 4.8, k);
      tHeight = lerp(tHeight, 1.45, k);
      // 绕车时视线锁在车上，车快回到镜头正前方时再慢慢看向前方
      tAhead = lerp(tAhead, 0.4, smoothstep(0, 0.35, k));
      tFov = lerp(tFov, 56, k);
      rate = 40;
    } else if (mode === 'finish') {
      const k = smoothstep(0, 3.5, this.finishT);
      tOrbit = 2.5 * k;
      tDist = lerp(tDist, 10.5, k);
      tHeight = lerp(tHeight, 4.3, k);
      tAhead = lerp(tAhead, 0.5, k);
      tFov = lerp(tFov, 54, k);
    }
    if (this.inTunnel(st.s, track)) {
      tOrbit = 0;
      tDist = Math.min(tDist, 6.8);
      tHeight = Math.min(tHeight, TUNNEL_CLEAR);
      tAhead = Math.max(tAhead, 6);
    }
    this.dist = damp(this.dist, tDist, rate, dt);
    this.height = damp(this.height, tHeight, rate, dt);
    this.ahead = damp(this.ahead, tAhead, rate, dt);
    this.orbit = damp(this.orbit, tOrbit, rate, dt);

    const a = this.yaw + this.orbit;
    let cx = st.x - Math.sin(a) * this.dist;
    let cz = st.z - Math.cos(a) * this.dist;
    // 腾空时相机慢慢跟上，车会在画面里往上「飘」一下
    this.baseY = damp(this.baseY, st.y, 10, dt);
    let cy = this.baseY + this.height;

    track.project(cx, cz, st.idx, this.proj);
    const f = track.frameAt(this.proj.s, this.frame);
    const ground = track.heightAt(this.proj.s);
    if (cy < ground + MIN_CLEAR) cy = ground + MIN_CLEAR;
    // 弯道外侧、贴墙时相机会甩到护栏外面：沿赛道横向推回走廊内
    const lim = f.hw - (mode === 'intro' ? INTRO_WALL_MARGIN : WALL_MARGIN);
    const over = this.proj.d - clamp(this.proj.d, -lim, lim);
    if (over !== 0) {
      cx -= f.rx * over;
      cz -= f.rz * over;
    }
    if (cy > ground + TUNNEL_CLEAR && this.inTunnel(this.proj.s, track)) cy = ground + TUNNEL_CLEAR;

    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 2.5);
    const sh = this.shakeAmount * this.shakeAmount * 0.35;
    const rumble = (speedK * speedK * speedK * 0.012 + boost * 0.03) * (st.grounded ? 1 : 0.3);
    const t = this.time;
    const jx = (Math.random() - 0.5) * sh + rumble * 0.5 * (Math.sin(t * 43) + Math.sin(t * 71.3 + 1.3));
    const jy = (Math.random() - 0.5) * sh + rumble * 0.5 * (Math.sin(t * 37 + 2.1) + Math.sin(t * 59.7 + 0.4));
    const jz = (Math.random() - 0.5) * sh + rumble * 0.5 * (Math.sin(t * 47 + 4.2) + Math.sin(t * 83.1 + 2.6));
    this.camera.position.set(cx + jx, cy + jy, cz + jz);

    // 视线：比赛中看向车前方；坡道跟着路面抬高 / 压低，车腾空时自然低头看车
    const lx = st.x + Math.sin(this.yaw) * this.ahead;
    const lz = st.z + Math.cos(this.yaw) * this.ahead;
    track.project(lx, lz, st.idx, this.lookProj);
    const slope = clamp(track.heightAt(this.lookProj.s) - st.y, -3, 3) * 0.45 * clamp(this.ahead / 8, 0, 1);
    this.lookY = damp(this.lookY, st.y + 1.25 + slope, 8, dt);
    this.camera.lookAt(lx, this.lookY, lz);

    // 过弯时镜头往弯里侧倾一点
    this.roll = damp(this.roll, clamp(this.yawRate * 0.03, -0.045, 0.045), 4, dt);
    if (Math.abs(this.roll) > 1e-4) this.camera.rotateZ(this.roll);

    this.fov = damp(this.fov, tFov, 6, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
