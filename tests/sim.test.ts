import { describe, expect, it } from 'vitest';
import { CAR_SPECS } from '../src/cars/specs';
import { BotDriver } from '../src/sim/bot';
import { PHYS } from '../src/sim/physics';
import { Race } from '../src/sim/race';
import type { RacerSetup, VehicleState } from '../src/sim/types';
import { buildTrack } from '../src/sim/trackBuilder';
import { exampleTrack } from '../src/tracks/_example';

const track = buildTrack(exampleTrack);
const DT = PHYS.DT;
const spec = CAR_SPECS[1]!;

function soloRace(): Race {
  return new Race({ track, mode: 'speed', laps: 2, racers: [{ name: 'P', kind: 'player', spec, paint: '#fff' }] });
}

/** 推进到出发后，再跑 seconds 秒。input 每步调用一次。 */
function run(race: Race, seconds: number, input: (t: number) => void, onStep?: () => void): void {
  if (race.phase === 'grid') race.startCountdown();
  while (race.phase === 'grid' || race.phase === 'countdown') race.step(DT);
  for (let t = 0; t < seconds; t += DT) {
    input(t);
    race.step(DT);
    onStep?.();
  }
}

describe('赛道几何', () => {
  it('长度合理，起点前后是直道', () => {
    expect(track.length).toBeGreaterThan(1400);
    expect(track.length).toBeLessThan(2400);
    expect(Math.abs(track.curvatureAt(0))).toBeLessThan(1 / 300);
  });

  it('(s, d) → 世界坐标 → 投影，能还原出 (s, d)', () => {
    const p = { x: 0, y: 0, z: 0 };
    const out = { idx: -1, s: 0, d: 0 };
    for (const s of [0, 37.5, 400, 999.9, track.length - 3]) {
      for (const d of [-6, -2.5, 0, 4, 7]) {
        track.worldAt(s, d, p);
        track.project(p.x, p.z, -1, out);
        const ds = Math.abs(((out.s - s + track.length * 1.5) % track.length) - track.length / 2);
        expect(ds).toBeLessThan(1.2);
        expect(Math.abs(out.d - d)).toBeLessThan(0.3);
      }
    }
  });

  it('局部搜索与全局搜索结果一致', () => {
    const p = { x: 0, y: 0, z: 0 };
    const a = { idx: -1, s: 0, d: 0 };
    const b = { idx: -1, s: 0, d: 0 };
    track.worldAt(812, -3, p);
    track.project(p.x, p.z, -1, a);
    track.project(p.x, p.z, a.idx - 12, b);
    expect(b.s).toBeCloseTo(a.s, 3);
    expect(b.d).toBeCloseTo(a.d, 3);
  });

  it('飞坡抬高地面高度', () => {
    const ramp = track.ramps[0]!;
    expect(track.heightAt(ramp.s + ramp.len / 2)).toBeGreaterThan(1);
    expect(track.heightAt(ramp.s - 5)).toBeLessThan(0.2);
  });
});

describe('车辆手感', () => {
  it('起步加速，极速不超过基础极速', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    let vMax = 0;
    run(race, 5, () => Object.assign(p.input, bot.update(p.state, track, DT)), () => (vMax = Math.max(vMax, p.state.speed)));
    expect(p.state.speed).toBeGreaterThan(spec.topSpeed * 0.93);
    expect(vMax).toBeLessThanOrEqual(spec.topSpeed + 1e-6);
  });

  it('向右打方向，车向右转', () => {
    const race = soloRace();
    const p = race.player!;
    const h0 = p.state.heading;
    run(race, 0.4, () => {
      p.input.throttle = true;
      p.input.steer = 1;
    });
    expect(p.state.heading).toBeLessThan(h0 - 0.05);
  });

  it('漂移产生侧滑角并集气，松开后按 ↑ 触发小喷', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    run(race, 4.5, () => Object.assign(p.input, bot.update(p.state, track, DT)));
    const events: string[] = [];
    let maxSlip = 0;
    run(
      race,
      0.35,
      () => {
        p.input.throttle = true;
        p.input.steer = 1;
        p.input.drift = true;
        maxSlip = Math.max(maxSlip, Math.abs(p.state.slip));
      },
      () => events.push(...race.drainEvents().map((e) => e.type)),
    );
    expect(maxSlip).toBeGreaterThan(0.35);
    expect(p.state.nitroGauge).toBeGreaterThan(0.02);
    expect(events).toContain('driftStart');
    expect(events).not.toContain('wallHit');

    // 松开漂移，油门抬起再按下
    p.input.drift = false;
    p.input.steer = 0;
    p.input.throttle = false;
    race.step(DT);
    race.drainEvents();
    p.input.throttle = true;
    race.step(DT);
    const ev = race.drainEvents();
    expect(ev).toContainEqual({ type: 'boost', racer: p.id, kind: 'mini' });
    expect(p.state.boostTime).toBeGreaterThan(0);
  });

  it('小喷键：按住油门不放，按一下小喷键也能触发小喷', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    run(race, 4.5, () => Object.assign(p.input, bot.update(p.state, track, DT)));
    run(race, 0.35, () => {
      p.input.throttle = true;
      p.input.steer = 1;
      p.input.drift = true;
    });
    p.input.drift = false;
    p.input.steer = 0;
    race.step(DT);
    race.drainEvents();
    // 油门一直按着，只按小喷键
    p.input.boost = true;
    race.step(DT);
    expect(race.drainEvents()).toContainEqual({ type: 'boost', racer: p.id, kind: 'mini' });
    // 一直按着不放不会重复触发
    race.step(DT);
    expect(race.drainEvents().some((e) => e.type === 'boost')).toBe(false);
    p.input.boost = false;
  });

  it('漂移时间太短不算数，没有小喷', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    run(race, 4.5, () => Object.assign(p.input, bot.update(p.state, track, DT)));
    run(race, 0.1, () => {
      p.input.throttle = true;
      p.input.steer = -1;
      p.input.drift = true;
    });
    p.input.drift = false;
    p.input.steer = 0;
    p.input.throttle = false;
    race.step(DT);
    race.drainEvents();
    p.input.throttle = true;
    race.step(DT);
    expect(race.drainEvents().some((e) => e.type === 'boost')).toBe(false);
  });

  it('氮气：按一下开始加速，极速超过基础极速', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    run(race, 4.5, () => Object.assign(p.input, bot.update(p.state, track, DT)));
    p.state.nitroCount = 1;
    run(race, 2.5, () => {
      Object.assign(p.input, bot.update(p.state, track, DT));
      p.input.nitro = true;
    });
    expect(p.state.nitroTime).toBeGreaterThan(0);
    expect(p.state.speed).toBeGreaterThan(spec.topSpeed + 8);
    expect(p.state.nitroCount).toBe(0);
  });

  it('一直顶着墙也出不去', () => {
    const race = soloRace();
    const p = race.player!;
    let maxD = 0;
    run(
      race,
      6,
      () => {
        p.input.throttle = true;
        p.input.steer = 1;
      },
      () => {
        maxD = Math.max(maxD, Math.abs(p.state.d));
        expect(Number.isFinite(p.state.x + p.state.z + p.state.heading)).toBe(true);
      },
    );
    expect(maxD).toBeLessThanOrEqual(track.halfWidthAt(p.state.s) - PHYS.CAR_HALF_WIDTH + 0.05);
  });

  it('冲上飞坡会腾空并落地', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    const seen = new Set<string>();
    let maxY = 0;
    run(
      race,
      20,
      () => Object.assign(p.input, bot.update(p.state, track, DT)),
      () => {
        for (const e of race.drainEvents()) seen.add(e.type);
        maxY = Math.max(maxY, p.state.y);
      },
    );
    expect(seen.has('takeoff')).toBe(true);
    expect(seen.has('land')).toBe(true);
    expect(maxY).toBeGreaterThan(track.ramps[0]!.height);
  });
});

describe('比赛流程', () => {
  it('倒计时依次发出 3、2、1、出发', () => {
    const race = soloRace();
    race.startCountdown();
    const seen: number[] = [];
    let go = false;
    for (let i = 0; i < 4 / DT; i++) {
      race.step(DT);
      for (const e of race.drainEvents()) {
        if (e.type === 'countdown') seen.push(e.n);
        if (e.type === 'go') go = true;
      }
    }
    expect(seen).toEqual([3, 2, 1]);
    expect(go).toBe(true);
    expect(race.phase).toBe('racing');
  });

  it('倒计时期间车不动', () => {
    const race = soloRace();
    race.startCountdown();
    const x0 = race.player!.state.x;
    for (let i = 0; i < 2 / DT; i++) {
      race.player!.input.throttle = true;
      race.step(DT);
    }
    expect(race.player!.state.x).toBeCloseTo(x0, 6);
  });

  it('倒计时期间 AI 也原地不动，出发后才起步', () => {
    const racers: RacerSetup[] = [0, 1, 2].map((i) => ({
      name: `AI${i}`,
      kind: 'ai' as const,
      spec: CAR_SPECS[i]!,
      paint: '#fff',
      skill: 0.9,
    }));
    const race = new Race({ track, mode: 'speed', laps: 1, racers });
    race.startCountdown();
    const before = race.racers.map((r) => ({ x: r.state.x, z: r.state.z }));
    for (let i = 0; i < 2.5 / DT; i++) race.step(DT);
    expect(race.phase).toBe('countdown');
    race.racers.forEach((r, i) => {
      expect(r.state.speed).toBe(0);
      expect(r.state.x).toBe(before[i]!.x);
      expect(r.state.z).toBe(before[i]!.z);
    });
    for (let i = 0; i < 1 / DT; i++) race.step(DT);
    expect(race.phase).toBe('racing');
    for (let i = 0; i < 2 / DT; i++) race.step(DT);
    expect(race.racers.every((r) => r.state.speed > 10)).toBe(true);
  });

  it('AI 能跑完全程，排名按进度排序', () => {
    const racers: RacerSetup[] = [0, 1, 2, 3, 4, 5].map((i) => ({
      name: `AI${i}`,
      kind: 'ai' as const,
      spec: CAR_SPECS[i % CAR_SPECS.length]!,
      paint: '#fff',
      skill: 0.86 + i * 0.03,
    }));
    const race = new Race({ track, mode: 'speed', laps: 2, racers });
    race.startCountdown();
    for (let i = 0; i < 200 / DT && race.phase !== 'finished'; i++) race.step(DT);
    const snap = race.snapshot();
    expect(snap.standings).toHaveLength(6);
    expect(snap.standings.every((s) => s.finished)).toBe(true);
    expect(snap.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    // 水平高的 AI 应该更快
    expect(snap.standings[0]!.name).toBe('AI5');
    for (let i = 1; i < snap.standings.length; i++) {
      expect(snap.standings[i]!.time).toBeGreaterThanOrEqual(snap.standings[i - 1]!.time);
    }
  });

  it('脚本车手用真实物理能跑完两圈并拿到名次', () => {
    const racers: RacerSetup[] = [
      ...[0, 1, 2, 3, 4].map((i) => ({
        name: `AI${i}`,
        kind: 'ai' as const,
        spec: CAR_SPECS[i]!,
        paint: '#fff',
        skill: 0.8 + i * 0.02,
      })),
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'speed', laps: 2, racers });
    const p = race.player!;
    race.startCountdown();
    const bot = new BotDriver();
    let resets = 0;
    let finishRank = 0;
    for (let i = 0; i < 240 / DT && race.phase !== 'finished'; i++) {
      if (race.phase === 'racing') Object.assign(p.input, bot.update(p.state, track, DT));
      race.step(DT);
      for (const e of race.drainEvents()) {
        if (e.type === 'reset') resets++;
        if (e.type === 'finish' && e.racer === p.id) finishRank = e.rank;
      }
    }
    expect(race.phase).toBe('finished');
    expect(resets).toBe(0);
    expect(finishRank).toBeGreaterThan(0);
    expect(p.state.bestLap).toBeGreaterThan(20);
    expect(p.state.bestLap).toBeLessThan(90);
  });
});

describe('道具模式', () => {
  it('捡到道具并使用护盾', () => {
    const race = new Race({ track, mode: 'item', laps: 1, racers: [{ name: 'P', kind: 'player', spec, paint: '#fff' }] });
    const p = race.player!;
    race.startCountdown();
    const bot = new BotDriver({ drift: false, nitro: false });
    let picked: string | null = null;
    for (let i = 0; i < 60 / DT && !picked; i++) {
      if (race.phase === 'racing') Object.assign(p.input, bot.update(p.state, track, DT));
      race.step(DT);
      for (const e of race.drainEvents()) if (e.type === 'itemPickup') picked = e.item;
    }
    expect(picked).not.toBeNull();
    expect(p.item).toBe(picked);
    p.item = 'shield';
    p.input.item = true;
    race.step(DT);
    p.input.item = false;
    expect(p.state.shield).toBeGreaterThan(0);
    expect(race.drainEvents().some((e) => e.type === 'itemUse' && e.item === 'shield')).toBe(true);
  });

  it('追踪弹命中前一名，没有护盾就眩晕', () => {
    const racers: RacerSetup[] = [
      { name: 'A', kind: 'ai', spec, paint: '#fff', skill: 0.8 },
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'item', laps: 2, racers });
    const p = race.player!;
    const target = race.racers[0]!;
    race.startCountdown();
    for (let i = 0; i < 4 / DT; i++) race.step(DT);
    p.item = 'missile';
    p.input.item = true;
    race.step(DT);
    p.input.item = false;
    expect(race.items.projectiles).toHaveLength(1);
    let hit = false;
    for (let i = 0; i < 6 / DT && !hit; i++) {
      race.step(DT);
      hit = race.drainEvents().some((e) => e.type === 'itemHit' && e.racer === target.id);
    }
    expect(hit).toBe(true);
    expect(target.state.stun).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- 审查发现修复后的回归

/** 把一辆车直接放到赛道坐标 (s, d)，沿赛道方向给一个速度 */
function placeAt(r: { state: VehicleState }, s: number, d: number, speed: number): void {
  const st = r.state;
  const f = track.frameAt(s, { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 });
  st.s = s;
  st.d = d;
  st.idx = Math.floor(s / track.ds) % track.n;
  st.x = f.x + f.rx * d;
  st.z = f.z + f.rz * d;
  st.y = track.heightAt(s);
  st.heading = Math.atan2(f.tx, f.tz);
  st.velAng = st.heading;
  st.vx = f.tx * speed;
  st.vz = f.tz * speed;
  st.vy = 0;
  st.speed = speed;
  st.fwdSpeed = speed;
  st.grounded = true;
}

function toRacing(race: Race): void {
  race.startCountdown();
  while (race.phase !== 'racing') race.step(DT);
}

describe('计圈与名次', () => {
  it('过线后被顶回去再过线，不会把最快圈速改成极小值', () => {
    const race = soloRace();
    const p = race.player!;
    const bot = new BotDriver({ drift: false, nitro: false });
    let laps = 0;
    toRacing(race);
    for (let i = 0; i < 120 / DT && laps === 0; i++) {
      Object.assign(p.input, bot.update(p.state, track, DT));
      race.step(DT);
      laps += race.drainEvents().filter((e) => e.type === 'lap').length;
    }
    expect(laps).toBe(1);
    const best = p.state.bestLap;
    expect(best).toBeGreaterThan(20);

    // 往后顶 2 米（退到线后），再往前开过线
    const f = track.frameAt(p.state.s, { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 });
    p.displace(-f.tx * 2, -f.tz * 2, 0, 0);
    p.state.vx = 0;
    p.state.vz = 0;
    let again = 0;
    for (let i = 0; i < 3 / DT; i++) {
      p.input.throttle = true;
      p.input.steer = 0;
      race.step(DT);
      again += race.drainEvents().filter((e) => e.type === 'lap').length;
    }
    expect(again).toBe(0);
    expect(p.state.lap).toBe(1);
    expect(p.state.bestLap).toBe(best);
  });

  it('同一时刻冲线，冲得远的名次靠前', () => {
    const racers: RacerSetup[] = [
      { name: 'AI', kind: 'ai', spec, paint: '#fff', skill: 0.8 },
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'speed', laps: 2, racers });
    const ai = race.racers[0]!;
    const p = race.player!;
    toRacing(race);
    placeAt(ai, track.length - 0.25, 0, 50);
    placeAt(p, track.length - 0.1, 3, 50);
    ai.state.lap = 1;
    p.state.lap = 1;
    const finishes: { racer: number; rank: number }[] = [];
    for (let i = 0; i < 6 && finishes.length < 2; i++) {
      p.input.throttle = true;
      race.step(DT);
      for (const e of race.drainEvents()) if (e.type === 'finish') finishes.push({ racer: e.racer, rank: e.rank });
    }
    expect(finishes).toHaveLength(2);
    expect(finishes.find((f) => f.racer === p.id)!.rank).toBe(1);
    expect(finishes.find((f) => f.racer === ai.id)!.rank).toBe(2);
  });

  it('已完赛的车退出后，后面完赛的名次补上', () => {
    const racers: RacerSetup[] = [
      { name: 'R', kind: 'remote', spec, paint: '#fff' },
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'speed', laps: 2, racers, online: true, keepOrder: true });
    const r = race.racers[0]!;
    const p = race.player!;
    toRacing(race);
    race.remoteFinished(r.id, 80);
    expect(r.state.rank).toBe(1);
    expect(race.removeRacer(r.id)).toBe(true);
    placeAt(p, track.length - 2, 0, 45);
    p.state.lap = 1;
    let rank = 0;
    for (let i = 0; i < 60 && !rank; i++) {
      p.input.throttle = true;
      race.step(DT);
      for (const e of race.drainEvents()) if (e.type === 'finish' && e.racer === p.id) rank = e.rank;
    }
    expect(rank).toBe(1);
    expect(p.state.rank).toBe(1);
  });

  it('远端车的圈数不由本机推断，完赛时间以对方为准', () => {
    const racers: RacerSetup[] = [
      { name: 'R', kind: 'remote', spec, paint: '#fff' },
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'speed', laps: 2, racers, online: true, keepOrder: true });
    const r = race.racers[0]!;
    toRacing(race);
    // 远端车的 s 跳变（网络卡顿、暂停期间位置变了）不会让本机给它的圈数乱加
    r.state.s = track.length - 1;
    race.step(DT);
    r.state.s = 5;
    race.step(DT);
    expect(r.state.lap).toBe(-1);
    race.remoteFinished(r.id, null);
    expect(r.state.finished).toBe(true);
    race.remoteFinished(r.id, 123.4);
    expect(r.state.finishTime).toBe(123.4);
    race.remoteFinished(r.id, 120);
    expect(r.state.finishTime).toBe(120);
  });

  it('联机 AI 的走位与开赛前的等待时间无关', () => {
    const online = (waitSteps: number): Race => {
      const racers: RacerSetup[] = [0, 1, 2].map((i) => ({ name: `AI${i}`, kind: 'ai' as const, spec, paint: '#fff', skill: 0.85 }));
      const race = new Race({ track, mode: 'speed', laps: 2, racers, online: true, keepOrder: true, seed: 7 });
      for (let i = 0; i < waitSteps; i++) race.step(DT);
      toRacing(race);
      for (let i = 0; i < 30 / DT; i++) race.step(DT);
      return race;
    };
    const a = online(0);
    const b = online(360);
    for (let i = 0; i < 3; i++) {
      expect(a.racers[i]!.state.x).toBeCloseTo(b.racers[i]!.state.x, 6);
      expect(a.racers[i]!.state.z).toBeCloseTo(b.racers[i]!.state.z, 6);
    }
  });
});

describe('车辆', () => {
  it('停稳后继续按住刹车会倒车，再踩油门回到前进', () => {
    const race = soloRace();
    const p = race.player!;
    run(race, 2, () => {
      p.input.throttle = true;
    });
    // 刹车到快停住（再晚一点就直接开始倒车了）
    run(race, 0.95, () => {
      p.input.throttle = false;
      p.input.brake = true;
    });
    expect(p.state.fwdSpeed).toBeGreaterThan(0);
    expect(p.state.speed).toBeLessThan(3);
    run(race, 1.5, () => {
      p.input.brake = true;
    });
    expect(p.state.fwdSpeed).toBeLessThan(-3);
    expect(p.state.speed).toBeGreaterThan(3);
    run(race, 2, () => {
      p.input.brake = false;
      p.input.throttle = true;
    });
    expect(p.state.fwdSpeed).toBeGreaterThan(5);
  });

  it('完赛后巡航从当前车位接手，不会被拉回发车格', () => {
    const race = soloRace();
    const p = race.player!;
    toRacing(race);
    placeAt(p, track.length - 2, 6, 45);
    p.state.lap = 1;
    for (let i = 0; i < 60 && !p.state.finished; i++) {
      p.input.throttle = true;
      race.step(DT);
    }
    expect(p.state.finished).toBe(true);
    // 完赛后的第一个物理步：巡航接手时车位不能跳
    const before = p.state.d;
    expect(before).toBeGreaterThan(4);
    race.step(DT);
    expect(Math.abs(p.state.d - before)).toBeLessThan(0.3);
  });
});

describe('道具', () => {
  it('手里有道具时不吃道具箱', () => {
    const race = new Race({ track, mode: 'item', laps: 1, racers: [{ name: 'P', kind: 'player', spec, paint: '#fff' }] });
    const p = race.player!;
    const box = race.items.boxes[0]!;
    toRacing(race);
    placeAt(p, box.s, box.d, 0);
    p.item = 'shield';
    race.step(DT);
    expect(box.active).toBe(true);
    expect(p.item).toBe('shield');
    p.item = null;
    race.step(DT);
    expect(box.active).toBe(false);
    expect(p.item).not.toBeNull();
  });

  it('第一名用追踪弹、迷雾、闪电：前面没有车就不消耗', () => {
    for (const item of ['missile', 'fog', 'lightning'] as const) {
      const race = new Race({ track, mode: 'item', laps: 1, racers: [{ name: 'P', kind: 'player', spec, paint: '#fff' }] });
      const p = race.player!;
      toRacing(race);
      p.item = item;
      p.input.item = true;
      race.step(DT);
      p.input.item = false;
      expect(p.item).toBe(item);
      expect(race.drainEvents().some((e) => e.type === 'itemUse')).toBe(false);
      expect(race.items.projectiles).toHaveLength(0);
    }
  });

  it('有人退出后，追踪弹仍打锁定的那辆车，路上别的车不挡', () => {
    const racers: RacerSetup[] = [
      { name: 'X', kind: 'ai', spec, paint: '#fff', skill: 0.8 },
      { name: 'A', kind: 'ai', spec, paint: '#fff', skill: 0.8 },
      { name: 'B', kind: 'ai', spec, paint: '#fff', skill: 0.8 },
      { name: 'P', kind: 'player', spec, paint: '#fff' },
    ];
    const race = new Race({ track, mode: 'item', laps: 2, racers });
    const a = race.racers[1]!;
    const b = race.racers[2]!;
    const p = race.player!;
    toRacing(race);
    expect(race.removeRacer(0)).toBe(true);
    // B 最前（第 1），A 在玩家正前方偏右 5 米（第 2，玩家锁定它），玩家第 3
    placeAt(b, 330, -5, 30);
    placeAt(a, 304, 5, 30);
    placeAt(p, 300, 0, 0);
    for (const r of [a, b, p]) r.state.lap = 0;
    race.step(DT);
    expect(b.state.rank).toBe(1);
    expect(a.state.rank).toBe(2);
    expect(p.state.rank).toBe(3);
    p.item = 'missile';
    p.input.item = true;
    race.step(DT);
    p.input.item = false;
    let hit: number | null = null;
    for (let i = 0; i < 3 / DT && hit === null; i++) {
      race.step(DT);
      for (const e of race.drainEvents()) if (e.type === 'itemHit') hit = e.racer;
    }
    expect(hit).toBe(a.id);
    expect(b.state.stun).toBe(0);
  });
});
