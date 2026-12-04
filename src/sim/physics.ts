import type { RaceContext } from './racer';
import type { Track } from './track';
import type { BoostKind, VehicleState } from './types';

/**
 * 手感调参集中在这里。所有数值都是「手感参数」，不是物理常数。
 * 想调漂移角度、氮气强度、集气速度，改这个文件就够。
 */
export const PHYS = {
  /** 固定物理步长 */
  DT: 1 / 120,
  GRAVITY: 30,

  // 转向
  STEER_RATE: 7, // 方向键从 0 打到满舵的速率（每秒）
  STEER_RETURN: 11, // 回正的速率
  YAW_LOW_RADIUS: 7, // 低速时的最小转弯半径
  YAW_HIGH: 0.9, // 高速时的最大转向角速度 rad/s
  AIR_YAW: 0.6, // 空中能拧车头的角速度

  // 抓地与漂移
  GRIP_NORMAL: 9, // 正常行驶：速度方向追上车身朝向的速率
  GRIP_DRIFT: 2.2, // 漂移中
  DRIFT_MIN_SPEED: 18, // 低于这个速度起不了漂
  DRIFT_END_SPEED: 9, // 漂移中掉到这个速度自动结束
  DRIFT_YAW_BASE: 1.45, // 漂移基础角速度
  DRIFT_YAW_STEER: 0.95, // 同向打满 / 反向打满的增减
  DRIFT_YAW_MIN: 0.3,
  DRIFT_YAW_MAX: 2.6,
  DRIFT_SCRUB: 0.15, // 满侧滑时每秒掉速比例
  DRIFT_MIN_TIME: 0.22, // 漂够这么久才有小喷
  MINI_WINDOW: 0.38, // 松开漂移后多久内按 ↑ 算小喷
  CHAIN_WINDOW: 0.5, // 两次漂移间隔小于这个值算连喷

  // 加速
  NITRO_ACCEL: 30,
  BOOST_ACCEL: 26,
  OVERSPEED_DECAY: 7, // 超过当前极速时每秒掉多少
  START_WINDOW: 0.5, // 出发后多久内按 ↑ 算超级起步
  LAND_WINDOW: 0.3, // 落地后多久内按 ↑ 算落地喷
  WALL_BOOST_WINDOW: 0.25, // 擦墙后多久内按 ↑ 算撞墙喷
  MAGNET_BONUS: 6,
  SHOCK_FACTOR: 0.7,
  STUN_FACTOR: 0.35,
  GAUGE_RATE: 0.12, // 满侧滑、45 m/s 时每秒集气量
  NITRO_MAX: 2,

  // 刹车与倒车
  BRAKE: 42,
  COAST: 6,
  REVERSE_MAX: 14,
  REVERSE_ACCEL: 14,

  // 碰撞
  CAR_HALF_WIDTH: 1.05,
  CAR_RADIUS: 1.3,
  /** 单次车车碰撞给每辆车的速度变化上限（米/秒）。联机时远端车的速度是对方报的，不能让别人一下把本机车弹飞 */
  COLLISION_MAX_DV: 25,
  WALL_RESTITUTION: 0.25,
  WALL_HIT_MIN: 2.5, // 超过这个法向速度才算撞墙
  WALL_BOOST_MAX: 12, // 低于这个法向速度的擦墙可以接撞墙喷

  // 腾空
  TAKEOFF_EPS: 0.6,
  MIN_AIR_TIME: 0.25,
} as const;

/** 各种喷：额外极速 m/s 与持续秒数 */
export const BOOSTS: Record<BoostKind, { power: number; time: number }> = {
  mini: { power: 7, time: 0.75 },
  double: { power: 7.5, time: 0.8 },
  duanwei: { power: 10, time: 1.05 },
  land: { power: 8, time: 0.85 },
  wall: { power: 5, time: 0.5 },
  start: { power: 11, time: 1.3 },
  pad: { power: 11, time: 1.5 },
  magnet: { power: 6, time: 3.5 },
};

/**
 * 垂直方向：贴地时跟着路面走，路面掉得比重力快就腾空，落地发事件。
 * along = 沿赛道方向的水平速度。玩家车和 AI 车共用。
 */
export function integrateVertical(
  st: VehicleState,
  track: Track,
  s: number,
  along: number,
  dt: number,
  racerId: number,
  race: RaceContext | null,
): void {
  const gy = track.heightAt(s);
  const vyGround = track.groundSlopeAt(s) * along;
  if (st.grounded) {
    if (vyGround < st.vy - PHYS.GRAVITY * dt - PHYS.TAKEOFF_EPS) {
      st.grounded = false;
      st.airTime = 0;
      st.vy -= PHYS.GRAVITY * dt;
      st.y += st.vy * dt;
      race?.emit({ type: 'takeoff', racer: racerId });
    } else {
      st.y = gy;
      st.vy = vyGround;
    }
  } else {
    st.vy -= PHYS.GRAVITY * dt;
    st.y += st.vy * dt;
    st.airTime += dt;
    if (st.y <= gy) {
      st.y = gy;
      st.grounded = true;
      st.vy = vyGround;
      if (st.airTime > PHYS.MIN_AIR_TIME) {
        race?.emit({ type: 'land', racer: racerId, airTime: st.airTime });
        st.airTime = 0;
      }
    }
  }
}
