import { damp, mod } from '../core/math';
import type { Race } from './race';
import type { Racer } from './racer';
import type { Hazard, ItemBox, ItemId, Projectile } from './types';

export const ITEM_NAMES: Record<ItemId, string> = {
  missile: '追踪弹',
  shield: '护盾',
  oil: '油渍',
  lightning: '闪电',
  magnet: '磁铁',
  fog: '迷雾',
};

export const ITEM_DESC: Record<ItemId, string> = {
  missile: '锁定前一名，命中后打转',
  shield: '挡下一次攻击',
  oil: '丢在身后，碾到的车打转',
  lightning: '让前面所有车减速',
  magnet: '短时间加速',
  fog: '让前一名眼前起雾',
};

/** 排名越靠后，越容易拿到进攻型道具：[领先, 中游, 落后] 三档权重 */
const WEIGHTS: Record<ItemId, [number, number, number]> = {
  missile: [1, 3, 3],
  shield: [3, 2, 1],
  oil: [3, 2, 0.5],
  lightning: [0, 1, 3],
  magnet: [0, 2, 3],
  fog: [1.5, 1, 0.5],
};

const BOX_RESPAWN = 4;
const BOX_RADIUS = 2.6;
const HAZARD_TTL = 25;
const MISSILE_TTL = 6;

/** 道具模式：道具箱、飞行物、地面陷阱，以及 AI 的道具决策 */
export class ItemSystem {
  readonly boxes: ItemBox[] = [];
  readonly hazards: Hazard[] = [];
  readonly projectiles: Projectile[] = [];
  private nextId = 1;
  private aiTimers = new Map<number, number>();

  constructor(private race: Race) {
    if (race.mode !== 'item') return;
    for (const f of race.track.features) {
      if (f.type !== 'itemRow') continue;
      for (const b of f.boxes) {
        const p = race.track.worldAt(b.s, b.d, { x: 0, y: 0, z: 0 });
        this.boxes.push({ id: this.nextId++, s: b.s, d: b.d, x: p.x, y: p.y + 1.2, z: p.z, active: true, respawn: 0 });
      }
    }
  }

  step(dt: number): void {
    const race = this.race;
    if (race.mode !== 'item') return;
    const L = race.track.length;

    // 道具箱：复活 + 拾取
    for (const box of this.boxes) {
      if (!box.active) {
        box.respawn -= dt;
        if (box.respawn <= 0) box.active = true;
        continue;
      }
      for (const r of race.racers) {
        const st = r.state;
        // 手里已经有道具的车不碰箱子，留给后面的人
        if (st.finished || r.item) continue;
        const dx = st.x - box.x;
        const dz = st.z - box.z;
        if (dx * dx + dz * dz < BOX_RADIUS * BOX_RADIUS) {
          box.active = false;
          box.respawn = BOX_RESPAWN;
          if (!r.item) {
            r.item = this.roll(st.rank || race.racers.length, race.racers.length);
            race.emit({ type: 'itemPickup', racer: r.id, box: box.id, item: r.item });
            if (r.kind === 'ai') this.aiTimers.set(r.id, race.rng.range(1.5, 6));
          }
          break;
        }
      }
    }

    // 追踪弹
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]!;
      p.ttl -= dt;
      p.s = mod(p.s + p.speed * dt, L);
      // 目标是赛车 id，不是数组下标（有人退出后两者不再对应）
      const target = p.target >= 0 ? race.racers.find((r) => r.id === p.target) : undefined;
      if (target) p.d = damp(p.d, target.state.d, 8, dt);
      race.track.worldAt(p.s, p.d, p);
      let hit: Racer | null = null;
      if (target) {
        // 锁定了目标就只打目标：路上有别的车挡着也穿过去。命中范围放宽一些，近距离偏在一侧的目标才跟得上
        const gap = mod(target.state.s - p.s + L / 2, L) - L / 2;
        if (Math.abs(gap) < 4.5 && Math.abs(target.state.d - p.d) < 4) hit = target;
      } else {
        // 目标已经退出比赛：沿直线飞，碰到谁算谁
        for (const r of race.racers) {
          if (r.id === p.owner) continue;
          const gap = mod(r.state.s - p.s + L / 2, L) - L / 2;
          if (Math.abs(gap) < 3.5 && Math.abs(r.state.d - p.d) < 2.6) {
            hit = r;
            break;
          }
        }
      }
      if (hit) {
        this.hit(hit, 'missile', p.owner);
        this.projectiles.splice(i, 1);
      } else if (p.ttl <= 0) {
        this.projectiles.splice(i, 1);
      }
    }

    // 油渍
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i]!;
      h.ttl -= dt;
      let hit: Racer | null = null;
      for (const r of race.racers) {
        if (r.id === h.owner) continue;
        const dx = r.state.x - h.x;
        const dz = r.state.z - h.z;
        if (dx * dx + dz * dz < 2.1 * 2.1) {
          hit = r;
          break;
        }
      }
      if (hit) {
        this.hit(hit, 'oil', h.owner);
        this.hazards.splice(i, 1);
      } else if (h.ttl <= 0) {
        this.hazards.splice(i, 1);
      }
    }

    // AI 用道具
    for (const r of race.racers) {
      if (r.kind !== 'ai' || !r.item || r.state.finished) continue;
      const t = (this.aiTimers.get(r.id) ?? 0) - dt;
      if (t > 0) {
        this.aiTimers.set(r.id, t);
        continue;
      }
      if (this.sensible(r)) this.use(r);
      else this.aiTimers.set(r.id, 1);
    }
  }

  /** AI 判断现在用这个道具是否划算 */
  private sensible(r: Racer): boolean {
    const race = this.race;
    const item = r.item;
    if (!item) return false;
    switch (item) {
      case 'shield':
        return true;
      case 'missile':
      case 'fog':
        return r.state.rank > 1;
      case 'lightning':
        return r.state.rank > 2;
      case 'magnet':
        return Math.abs(race.track.curvatureAt(r.state.s + 60)) < 1 / 90;
      case 'oil':
        return race.racers.some((o) => {
          if (o.id === r.id) return false;
          const gap = mod(r.state.s - o.state.s + race.track.length / 2, race.track.length) - race.track.length / 2;
          return gap > 0 && gap < 60;
        });
    }
  }

  /** 排在前面、还没完赛的那辆车（追踪弹和迷雾的目标）。自己是第一名时没有 */
  private ahead(r: Racer): Racer | undefined {
    return this.race.racers.find((o) => o.id !== r.id && !o.state.finished && o.state.rank === r.state.rank - 1);
  }

  /** 使用手里的道具。成功返回 true。 */
  use(r: Racer): boolean {
    const race = this.race;
    const item = r.item;
    if (!item || r.state.finished || r.state.stun > 0) return false;
    const st = r.state;
    const L = race.track.length;
    // 需要目标的道具：前面没有车就用不了，道具留在手里
    if ((item === 'missile' || item === 'fog') && !this.ahead(r)) return false;
    if (item === 'lightning' && !race.racers.some((o) => o.id !== r.id && !o.state.finished && o.state.rank < st.rank)) return false;
    r.item = null;
    this.aiTimers.delete(r.id);

    switch (item) {
      case 'shield':
        st.shield = 8;
        break;
      case 'magnet':
        st.magnet = 3.5;
        race.emit({ type: 'boost', racer: r.id, kind: 'magnet' });
        break;
      case 'oil': {
        const s = mod(st.s - 7, L);
        const p = race.track.worldAt(s, st.d, { x: 0, y: 0, z: 0 });
        this.hazards.push({ id: this.nextId++, kind: 'oil', owner: r.id, s, d: st.d, x: p.x, y: p.y, z: p.z, ttl: HAZARD_TTL });
        break;
      }
      case 'missile': {
        const target = this.ahead(r);
        const speed = Math.max(95, st.speed + 35);
        const p: Projectile = {
          id: this.nextId++,
          kind: 'missile',
          owner: r.id,
          target: target ? target.id : -1,
          s: mod(st.s + 3, L),
          d: st.d,
          x: st.x,
          y: st.y,
          z: st.z,
          ttl: MISSILE_TTL,
          speed,
        };
        this.projectiles.push(p);
        break;
      }
      case 'lightning':
        for (const o of race.racers) {
          if (o.id === r.id || o.state.rank >= st.rank || o.state.finished) continue;
          if (o.state.shield > 0) {
            o.state.shield = 0;
            race.emit({ type: 'shieldBlock', racer: o.id });
          } else {
            o.state.shock = 4.5;
            race.emit({ type: 'itemHit', racer: o.id, item, by: r.id });
          }
        }
        break;
      case 'fog': {
        const target = this.ahead(r);
        if (target) target.state.fog = 5;
        break;
      }
    }
    race.emit({ type: 'itemUse', racer: r.id, item });
    return true;
  }

  private hit(target: Racer, item: ItemId, by: number): void {
    const st = target.state;
    if (st.shield > 0) {
      st.shield = 0;
      this.race.emit({ type: 'shieldBlock', racer: target.id });
      return;
    }
    st.stun = item === 'missile' ? 1.3 : 1.0;
    this.race.emit({ type: 'itemHit', racer: target.id, item, by });
  }

  private roll(rank: number, total: number): ItemId {
    const ratio = total > 1 ? (rank - 1) / (total - 1) : 0;
    const tier = ratio < 0.34 ? 0 : ratio < 0.67 ? 1 : 2;
    let sum = 0;
    for (const id of Object.keys(WEIGHTS) as ItemId[]) sum += WEIGHTS[id][tier];
    let x = this.race.rng.next() * sum;
    for (const id of Object.keys(WEIGHTS) as ItemId[]) {
      x -= WEIGHTS[id][tier];
      if (x <= 0) return id;
    }
    return 'shield';
  }
}
