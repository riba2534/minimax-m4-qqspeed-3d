import { describe, expect, it } from 'vitest';
import { CAR_SPECS } from '../src/cars/specs';
import { BotDriver } from '../src/sim/bot';
import { PHYS } from '../src/sim/physics';
import { Race } from '../src/sim/race';
import type { RacerSetup } from '../src/sim/types';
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
