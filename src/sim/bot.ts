import { angleDiff, clamp, mod } from '../core/math';
import type { Track } from './track';
import { emptyInput, type InputState, type VehicleState } from './types';

export interface BotOptions {
  /** 是否漂移过弯 */
  drift: boolean;
  /** 是否使用氮气 */
  nitro: boolean;
}

const tmp = { x: 0, y: 0, z: 0 };

/**
 * 脚本车手：用和玩家完全相同的输入与物理，沿 AI 行车线跑。
 * 用途：无头测试赛道能否跑通、估算圈速、给截图和演示当自动驾驶。
 */
export class BotDriver {
  readonly input: InputState = emptyInput();
  private releaseTimer = 0;
  private driftCooldown = 0;
  private nitroToggle = false;
  private stuck = 0;

  constructor(private opts: BotOptions = { drift: true, nitro: true }) {}

  update(st: VehicleState, track: Track, dt: number): InputState {
    const inp = this.input;
    const sp = st.speed;
    const L = track.length;
    inp.brake = false;
    inp.reset = false;
    inp.item = false;
    this.driftCooldown -= dt;

    // 目标点：行车线上前方 la 米
    const la = 10 + sp * 0.32;
    const tIdx = Math.floor(mod(st.s + la, L) / track.ds) % track.n;
    track.worldAt(st.s + la, track.lineD[tIdx]!, tmp);
    const want = Math.atan2(tmp.x - st.x, tmp.z - st.z);
    // 正常行驶看车头，漂移时看运动方向
    const err = angleDiff(want, st.drifting ? st.velAng : st.heading);
    let steer = clamp(-err * 2.6, -1, 1);

    // 前方最大曲率
    let kMax = 0;
    for (let m = 0; m <= sp + 8; m += 4) {
      const k = track.curvatureAt(st.s + m);
      if (Math.abs(k) > Math.abs(kMax)) kMax = k;
    }
    const kNear = track.curvatureAt(st.s + 8);

    inp.throttle = true;
    let drift = false;
    if (this.opts.drift && sp > 32 && st.grounded) {
      if (!st.drifting) {
        if (Math.abs(kMax) > 1 / 46 && this.driftCooldown <= 0) {
          drift = true;
          steer = Math.sign(kMax);
        }
      } else {
        const open = Math.abs(kNear) < 1 / 80 && Math.abs(kMax) < 1 / 65;
        if (open || st.driftTime > 2.4) {
          drift = false;
          this.releaseTimer = 0.06;
          this.driftCooldown = 0.3;
        } else {
          drift = true;
        }
      }
    } else if (!this.opts.drift) {
      // 不漂移：弯前刹车
      const vSafe = Math.sqrt(55 / Math.max(Math.abs(kMax), 1e-4));
      if (sp > vSafe) inp.brake = true;
    }
    inp.drift = drift;
    inp.steer = steer;

    // 松开漂移后短暂松一下油门，再按下时形成 ↑ 边沿 → 小喷
    if (this.releaseTimer > 0) {
      this.releaseTimer -= dt;
      inp.throttle = false;
    }

    if (this.opts.nitro && st.nitroCount > 0 && st.nitroTime <= 0 && sp > 38 && Math.abs(kMax) < 1 / 120) {
      this.nitroToggle = !this.nitroToggle;
      inp.nitro = this.nitroToggle;
    } else {
      inp.nitro = false;
    }

    // 卡住了就复位
    this.stuck = sp < 3 ? this.stuck + dt : 0;
    if (this.stuck > 2.5) {
      inp.reset = true;
      this.stuck = 0;
    }
    return inp;
  }
}
