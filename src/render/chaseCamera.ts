import * as THREE from 'three';
import { angleDiff, damp } from '../core/math';
import type { Track, TrackProjection } from '../sim/track';
import type { VehicleState } from '../sim/types';

/**
 * 追尾相机。占位实现：跟在车后，朝向跟运动方向（漂移时车身甩开，相机不跟着甩），
 * 加速时视野变宽。
 */
export class ChaseCamera {
  private yaw = 0;
  private fov = 64;
  private inited = false;
  private shakeAmount = 0;
  private proj: TrackProjection = { idx: -1, s: 0, d: 0 };

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** 立刻对准（开局、复位时） */
  snap(st: VehicleState): void {
    this.yaw = st.speed > 3 ? st.velAng : st.heading;
    this.inited = true;
    this.fov = 64;
  }

  /** 抖动一下，amount 约 0..1 */
  shake(amount: number): void {
    this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  /**
   * boost: 0..1，加速强度。
   * mode：intro = 发车前（可以绕车拍），race = 比赛中，finish = 玩家完赛后（可以拉远或绕到侧前方）。
   */
  update(st: VehicleState, track: Track, dt: number, boost: number, mode: 'intro' | 'race' | 'finish' = 'race'): void {
    if (!this.inited) this.snap(st);
    const targetYaw = st.speed > 3 ? st.velAng : st.heading;
    this.yaw += angleDiff(targetYaw, this.yaw) * (1 - Math.exp(-7 * dt));

    const dist = 7.4 + boost * 1.2;
    const dx = Math.sin(this.yaw);
    const dz = Math.cos(this.yaw);
    const cx = st.x - dx * dist;
    const cz = st.z - dz * dist;
    let cy = st.y + 2.9;
    // 别钻进地里
    track.project(cx, cz, st.idx, this.proj);
    const floor = track.heightAt(this.proj.s) + 1.6;
    if (cy < floor) cy = floor;

    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 2.5);
    const sh = this.shakeAmount * this.shakeAmount * 0.35;
    this.camera.position.set(
      cx + (Math.random() - 0.5) * sh,
      cy + (Math.random() - 0.5) * sh,
      cz + (Math.random() - 0.5) * sh,
    );
    this.camera.lookAt(st.x + dx * 8, st.y + 1.3, st.z + dz * 8);

    this.fov = damp(this.fov, 64 + boost * 18, 6, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
