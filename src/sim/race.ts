import { clamp } from '../core/math';
import { Rng } from '../core/rng';
import { AIVehicle, RemoteVehicle } from './autopilot';
import { ItemSystem } from './items';
import { PHYS } from './physics';
import type { RaceContext, Racer } from './racer';
import type { Track } from './track';
import type { GameMode, HudSnapshot, RaceEvent, RacePhase, RacerSetup, Standing } from './types';
import { PlayerVehicle } from './vehicle';

export interface RaceConfig {
  track: Track;
  mode: GameMode;
  laps: number;
  /** 单机：第一个 kind 为 player 的条目是本机玩家，其余按顺序排在前面发车 */
  racers: RacerSetup[];
  /** 联机：保持传入顺序发车，所有客户端的排位才一致 */
  keepOrder?: boolean;
  /** 联机：AI 只和 AI 互动，各客户端算出来的 AI 走位才一致 */
  online?: boolean;
  seed?: number;
}

/** 排名顺序：已完赛的按完赛时间先后（同时冲线按冲线先后），其余按跑过的路程 */
function compareRacers(a: Racer, b: Racer): number {
  const sa = a.state;
  const sb = b.state;
  if (sa.finished !== sb.finished) return sa.finished ? -1 : 1;
  if (sa.finished) return sa.finishTime - sb.finishTime || sa.rank - sb.rank;
  return sb.progress - sa.progress;
}

/**
 * 一场比赛的全部规则：倒计时、推进每辆车、碰撞、计圈、排名、道具、完赛。
 * 纯逻辑，不碰渲染。每帧调 step(dt)，再用 drainEvents() 取走这一帧发生的事件。
 */
export class Race implements RaceContext {
  readonly track: Track;
  readonly mode: GameMode;
  readonly totalLaps: number;
  readonly online: boolean;
  readonly racers: Racer[] = [];
  readonly player: PlayerVehicle | null;
  readonly items: ItemSystem;
  readonly rng: Rng;

  phase: RacePhase = 'grid';
  /** 总时钟，含倒计时 */
  clock = 0;
  /** 比赛时钟，出发后才走 */
  time = 0;
  /** 倒计时剩余秒数，3 → 0 */
  countdown = 3;

  private events: RaceEvent[] = [];
  private prevS: number[] = [];
  /** 每辆车自上次计圈以来沿赛道累计跑了多少米（倒退会减）。用来分辨「真的跑完一圈」和「刚过线又被顶回去再过线」 */
  private lapDist: number[] = [];
  private finishCount = 0;
  private standings: Standing[] = [];
  /** 排名用的排序缓冲，避免每步都新建数组 */
  private order: Racer[] = [];
  private stepCount = 0;
  /** 出发时比赛时钟的起点：联机迟到出发时用来对齐服务器的开赛时刻 */
  private startOffset = 0;
  /** 有车完赛或退赛：下一步立刻重算排名 */
  private standingsDirty = true;
  private prevPlayerRank = 0;
  private countShown = 3;

  constructor(cfg: RaceConfig) {
    this.track = cfg.track;
    this.mode = cfg.mode;
    this.totalLaps = Math.max(1, cfg.laps);
    this.online = cfg.online ?? false;
    this.rng = new Rng(cfg.seed ?? 20261204);

    const playerSetup = cfg.racers.find((r) => r.kind === 'player');
    const others = cfg.racers.filter((r) => r.kind !== 'player');
    const ordered = playerSetup && !cfg.keepOrder ? [...others, playerSetup] : cfg.racers;
    let player: PlayerVehicle | null = null;
    ordered.forEach((s, id) => {
      let r: Racer;
      if (s.kind === 'player') {
        player = new PlayerVehicle(id, s.name, s.spec, s.paint);
        r = player;
      } else if (s.kind === 'remote') {
        r = new RemoteVehicle(id, s.name, s.spec, s.paint);
      } else {
        r = new AIVehicle(id, s.name, s.spec, s.paint, s.skill ?? 0.9, id * 7919 + 13);
      }
      r.placeOnGrid(this.track, id);
      r.state.lap = -1;
      r.state.progress = r.state.lap * this.track.length + r.state.s;
      this.racers.push(r);
      this.prevS.push(r.state.s);
      this.lapDist.push(0);
    });
    this.player = player;
    this.items = new ItemSystem(this);
    this.updateStandings();
  }

  emit(ev: RaceEvent): void {
    this.events.push(ev);
  }

  /** 把一辆车移出比赛（联机时有人退出了房间）。本机玩家不能移出。 */
  removeRacer(id: number): boolean {
    const i = this.racers.findIndex((r) => r.id === id);
    if (i < 0 || this.racers[i]!.kind === 'player') return false;
    const leaving = this.racers[i]!;
    this.racers.splice(i, 1);
    this.prevS.splice(i, 1);
    this.lapDist.splice(i, 1);
    // 已经完赛的退出：后面完赛的人名次往前补一位
    if (leaving.state.finished) this.finishCount = Math.max(0, this.finishCount - 1);
    this.standingsDirty = true;
    return true;
  }

  /** 取走自上次调用以来累积的事件 */
  drainEvents(): RaceEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  startCountdown(): void {
    if (this.phase !== 'grid') return;
    this.phase = 'countdown';
    this.countdown = 3;
    this.emit({ type: 'countdown', n: 3 });
  }

  /**
   * 联机：按服务器的开赛时刻对齐倒计时和比赛时钟。remaining 是距开赛还有多少秒，已经过了就是负数。
   * 标签页在后台时本地时钟会停，回来后倒计时直接跳到剩下的时间。
   */
  syncStart(remaining: number): void {
    if (this.phase !== 'countdown' || remaining >= this.countdown) return;
    this.countdown = Math.max(remaining, 0.05);
    this.startOffset = Math.max(0, 0.05 - remaining);
  }

  step(dt: number): void {
    this.clock += dt;
    this.stepCount++;
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 1e-6) {
        this.countdown = 0;
        this.phase = 'racing';
        this.time = this.startOffset;
        this.emit({ type: 'go' });
        this.player?.onGo(this);
      } else {
        const n = Math.ceil(this.countdown - 1e-6);
        if (n !== this.countShown) {
          this.countShown = n;
          this.emit({ type: 'countdown', n });
        }
      }
    }
    if (this.phase === 'racing' || this.phase === 'finished') this.time += dt;

    // 道具键的边沿要在玩家车更新 prevItem 之前读
    const p = this.player;
    const wantItem = !!p && p.input.item && !p.state.prevItem && this.phase === 'racing';

    for (const r of this.racers) r.step(dt, this);

    this.collide();
    this.updateLaps();
    this.items.step(dt);
    if (p && wantItem && this.mode === 'item') this.items.use(p);

    // 橡皮筋：AI 领先玩家太多就放慢，落后太多就追一追
    if (p && !this.online) {
      for (const r of this.racers) {
        if (r.kind !== 'ai') continue;
        const gap = r.state.progress - p.state.progress;
        (r as AIVehicle).rubber = 1 - clamp(gap / 450, -0.08, 0.08);
      }
    }
    // 排名不必每步都重算：30 Hz 足够；有车完赛或退赛时立刻重算
    if (this.standingsDirty || this.stepCount % 4 === 0) this.updateStandings();
  }

  /** 车与车的圆形碰撞。AI 之间不处理（它们靠横向避让）。 */
  private collide(): void {
    const rs = this.racers;
    const R = PHYS.CAR_RADIUS * 2;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]!;
        const b = rs[j]!;
        if (a.kind === 'ai' && b.kind === 'ai') continue;
        if (a.kind === 'remote' && b.kind === 'remote') continue;
        if (this.online && (a.kind === 'ai' || b.kind === 'ai')) continue;
        const as = a.state;
        const bs = b.state;
        const dx = bs.x - as.x;
        const dz = bs.z - as.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= R * R || d2 < 1e-6 || Math.abs(as.y - bs.y) > 2) continue;
        const dist = Math.sqrt(d2);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = R - dist;
        const ma = a.spec.weight;
        const mb = b.spec.weight;
        // 玩家撞 AI 时自己让得多一些
        let wa = mb / (ma + mb);
        let wb = ma / (ma + mb);
        if (a.kind === 'player' && b.kind !== 'player') {
          wa = 0.75;
          wb = 0.25;
        } else if (b.kind === 'player' && a.kind !== 'player') {
          wa = 0.25;
          wb = 0.75;
        }
        a.displace(-nx * overlap * wa, -nz * overlap * wa, 0, 0);
        b.displace(nx * overlap * wb, nz * overlap * wb, 0, 0);
        const rel = (bs.vx - as.vx) * nx + (bs.vz - as.vz) * nz;
        if (rel < 0) {
          const imp = (-(1 + 0.3) * rel) / (1 / ma + 1 / mb);
          const dva = Math.min(imp / ma, PHYS.COLLISION_MAX_DV);
          const dvb = Math.min(imp / mb, PHYS.COLLISION_MAX_DV);
          a.displace(0, 0, -dva * nx, -dva * nz);
          b.displace(0, 0, dvb * nx, dvb * nz);
        }
      }
    }
  }

  private updateLaps(): void {
    const L = this.track.length;
    const racing = this.phase !== 'grid' && this.phase !== 'countdown';
    let finishedNow: { r: Racer; over: number }[] | null = null;
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i]!;
      const st = r.state;
      const ds = st.s - this.prevS[i]!;
      this.prevS[i] = st.s;
      if (r.kind === 'remote') {
        // 远端车的圈数和完赛由对方的位姿、事件直接给出（见 RaceView），这里只跟住它的 s
        continue;
      }
      // 沿赛道实际移动了多少米：过线时 s 会回绕，要把那一圈补回来
      let moved = ds;
      if (ds < -L / 2) {
        moved = ds + L;
        st.lap++;
        const dist = (this.lapDist[i] = this.lapDist[i]! + moved);
        // 真的跑完一圈才计圈：刚过线被顶回去再过线、倒车过线再回来，都不算
        if (st.lap > 0 && !st.finished && dist > L * 0.9) {
          const lapTime = this.time - st.lapStart;
          st.lastLap = lapTime;
          const best = st.bestLap === 0 || lapTime < st.bestLap;
          if (best) st.bestLap = lapTime;
          st.lapStart = this.time;
          this.lapDist[i] = 0;
          this.emit({ type: 'lap', racer: r.id, lap: st.lap, lapTime, best });
        }
      } else if (ds > L / 2) {
        moved = ds - L;
        st.lap--;
        this.lapDist[i] = this.lapDist[i]! + moved;
      } else {
        this.lapDist[i] = this.lapDist[i]! + moved;
      }
      st.progress = st.lap * L + st.s;
      if (!st.finished && st.lap >= this.totalLaps && racing) {
        (finishedNow ??= []).push({ r, over: st.s });
      }
    }
    if (finishedNow) {
      // 同一时刻冲线的车，谁冲得远谁名次靠前
      finishedNow.sort((a, b) => b.over - a.over);
      for (const { r } of finishedNow) this.markFinished(r, this.time);
    }
  }

  /** 记一辆车完赛：名次按冲线先后，时间用给定的（远端车用对方报的） */
  private markFinished(r: Racer, time: number): void {
    const st = r.state;
    if (st.finished) return;
    st.finished = true;
    st.finishTime = time;
    st.rank = ++this.finishCount;
    if (r.kind === 'remote') {
      st.lap = Math.max(st.lap, this.totalLaps);
      st.progress = st.lap * this.track.length + st.s;
    }
    this.standingsDirty = true;
    this.emit({ type: 'finish', racer: r.id, time, rank: st.rank });
    if (r === this.player) this.phase = 'finished';
  }

  /**
   * 联机：远端车报告完赛。time 是对方报的完赛时间；还没收到对方的完赛事件时传 null，先按本机时钟记。
   */
  remoteFinished(id: number, time: number | null): void {
    const r = this.racers.find((x) => x.id === id);
    if (!r || r.kind !== 'remote') return;
    const st = r.state;
    const t = time !== null && Number.isFinite(time) && time > 0 ? time : null;
    if (st.finished) {
      // 对方的完赛时间以他那边为准
      if (t !== null && t !== st.finishTime) {
        st.finishTime = t;
        this.standingsDirty = true;
      }
      return;
    }
    this.markFinished(r, t ?? this.time);
  }

  private updateStandings(): void {
    const L = this.track.length;
    const order = this.order;
    order.length = 0;
    for (const r of this.racers) order.push(r);
    order.sort(compareRacers);
    const standings: Standing[] = [];
    for (let k = 0; k < order.length; k++) {
      const r = order[k]!;
      const st = r.state;
      st.rank = k + 1;
      let time = st.finishTime;
      if (!st.finished) {
        // 还没跑完的车：按当前平均速度估一个完赛时间
        const avg = clamp(st.progress / Math.max(this.time, 1), 25, 70);
        time = this.time + Math.max(0, this.totalLaps * L - st.progress) / avg;
      }
      standings.push({
        id: r.id,
        name: r.name,
        rank: k + 1,
        lap: clamp(st.lap + 1, 1, this.totalLaps),
        progress: st.progress,
        finished: st.finished,
        time,
        isPlayer: r.kind === 'player',
        paint: r.paint,
      });
    }
    this.standings = standings;
    this.standingsDirty = false;

    const p = this.player;
    if (p) {
      const rank = p.state.rank;
      if (this.prevPlayerRank > 0 && rank < this.prevPlayerRank && this.phase === 'racing') {
        this.emit({ type: 'overtake', racer: p.id, from: this.prevPlayerRank, to: rank });
      }
      this.prevPlayerRank = rank;
    }
  }

  /** HUD 每帧要的数据 */
  snapshot(): HudSnapshot {
    const p = this.player;
    const st = p?.state;
    return {
      phase: this.phase,
      countdown: this.phase === 'countdown' ? Math.max(1, Math.ceil(this.countdown - 1e-6)) : 0,
      time: this.time,
      speedKmh: st ? Math.abs(st.fwdSpeed) * 3.6 : 0,
      nitroGauge: st?.nitroGauge ?? 0,
      nitroCount: st?.nitroCount ?? 0,
      nitroActive: (st?.nitroTime ?? 0) > 0,
      boostActive: (st?.boostTime ?? 0) > 0,
      drifting: st?.drifting ?? false,
      airborne: st ? !st.grounded : false,
      lap: st ? clamp(st.lap + 1, 1, this.totalLaps) : 1,
      totalLaps: this.totalLaps,
      rank: st?.rank ?? 0,
      total: this.racers.length,
      lapTime: st ? this.time - st.lapStart : 0,
      bestLap: st?.bestLap ?? 0,
      lastLap: st?.lastLap ?? 0,
      wrongWay: p?.wrongWay ?? false,
      item: p?.item ?? null,
      shield: (st?.shield ?? 0) > 0,
      stunned: (st?.stun ?? 0) > 0,
      fogged: (st?.fog ?? 0) > 0,
      shocked: (st?.shock ?? 0) > 0,
      spectating: !p,
      standings: this.standings,
    };
  }
}
