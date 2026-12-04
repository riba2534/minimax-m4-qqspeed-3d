import * as THREE from 'three';
import type { CarModel } from '../cars/types';
import { angleDiff, damp, lerp, lerpAngle } from '../core/math';
import type { Track } from '../sim/track';
import type { VehicleState } from '../sim/types';

interface Pose {
  x: number;
  y: number;
  z: number;
  h: number;
}

function makePose(): Pose {
  return { x: 0, y: 0, z: 0, h: 0 };
}

/**
 * 把物理状态摆到车模上。
 * 物理是固定 120 Hz 步进，渲染帧率不定，所以保存上一步和当前步的位姿，
 * 渲染时按 alpha 插值，画面才不会抖。
 */
export class CarVisual {
  readonly model: CarModel;
  private prev = makePose();
  private cur = makePose();
  private pitch = 0;
  private roll = 0;
  private inited = false;

  constructor(model: CarModel) {
    this.model = model;
    model.root.rotation.order = 'YXZ';
  }

  /** 物理步之前调用 */
  save(): void {
    const p = this.prev;
    const c = this.cur;
    p.x = c.x;
    p.y = c.y;
    p.z = c.z;
    p.h = c.h;
  }

  /** 物理步之后调用 */
  sync(st: VehicleState): void {
    const c = this.cur;
    c.x = st.x;
    c.y = st.y;
    c.z = st.z;
    c.h = st.heading;
    if (!this.inited) {
      this.prev.x = c.x;
      this.prev.y = c.y;
      this.prev.z = c.z;
      this.prev.h = c.h;
      this.inited = true;
    }
  }

  /** 本机模拟的车：在上一步和当前步之间插值 */
  update(st: VehicleState, alpha: number, dt: number, track: Track): void {
    const p = this.prev;
    const c = this.cur;
    this.apply(st, lerp(p.x, c.x, alpha), lerp(p.y, c.y, alpha), lerp(p.z, c.z, alpha), lerpAngle(p.h, c.h, alpha), dt, track);
  }

  /** 联机远端车：位姿约 20 Hz 才到一次，朝最新位姿做指数平滑，画面才连贯 */
  updateRemote(st: VehicleState, dt: number, track: Track): void {
    const root = this.model.root;
    if (!this.inited) {
      this.inited = true;
      this.apply(st, st.x, st.y, st.z, st.heading, dt, track);
      return;
    }
    const k = 1 - Math.exp(-16 * dt);
    const p = root.position;
    this.apply(
      st,
      p.x + (st.x - p.x) * k,
      p.y + (st.y - p.y) * k,
      p.z + (st.z - p.z) * k,
      lerpAngle(root.rotation.y, st.heading, k),
      dt,
      track,
    );
  }

  private apply(st: VehicleState, x: number, y: number, z: number, h: number, dt: number, track: Track): void {
    const root = this.model.root;
    root.position.set(x, y, z);

    // 被击中：车身左右甩
    if (st.stun > 0) h += Math.sin(st.stun * 16) * Math.min(1, st.stun) * 1.2;
    root.rotation.y = h;

    // 俯仰：贴地时跟坡度，腾空时跟垂直速度
    let wantPitch: number;
    if (st.grounded) {
      const along = Math.cos(angleDiff(h, track.headingAt(st.s)));
      wantPitch = -Math.atan(track.groundSlopeAt(st.s) * along);
    } else {
      wantPitch = -Math.atan2(st.vy, Math.max(st.speed, 10)) * 0.7;
    }
    this.pitch = damp(this.pitch, wantPitch, 10, dt);
    root.rotation.x = this.pitch;

    // 侧倾：过弯向外倒
    const k = st.grounded ? Math.min(1, st.speed / 40) : 0;
    const wantRoll = -st.steer * k * 0.05 - (st.drifting ? st.driftDir * 0.05 : 0);
    this.roll = damp(this.roll, wantRoll, 8, dt);
    root.rotation.z = this.roll;

    this.model.animate?.(st.speed, st.steer, dt);
  }

  /** 立刻对齐到当前物理状态（开局、复位时） */
  snap(): void {
    this.prev.x = this.cur.x;
    this.prev.y = this.cur.y;
    this.prev.z = this.cur.z;
    this.prev.h = this.cur.h;
    this.pitch = 0;
    this.roll = 0;
  }

  dispose(): void {
    this.model.dispose();
  }
}
