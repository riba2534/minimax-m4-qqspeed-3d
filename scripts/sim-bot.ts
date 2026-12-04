import { CAR_SPECS } from '../src/cars/specs';
import { BotDriver } from '../src/sim/bot';
import { PHYS } from '../src/sim/physics';
import { Race } from '../src/sim/race';
import { buildTrack } from '../src/sim/trackBuilder';
import type { RacerSetup } from '../src/sim/types';
import { DEV_TRACKS, TRACKS } from '../src/tracks';

/**
 * 无头跑一场：脚本车手用真实物理跑完比赛，AI 走行车线。
 * 用法：tsx scripts/sim-bot.ts <赛道 id> [--laps N] [--no-drift] [--no-nitro] [--items]
 * 退出码：0 正常跑完；1 玩家没跑完或中途复位；2 参数错误。
 */

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(name);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const id = argv.find((a) => !a.startsWith('--') && a !== opt('--laps')) ?? 'example';
const def = [...TRACKS, ...DEV_TRACKS].find((t) => t.id === id);
if (!def) {
  console.error(`没有赛道「${id}」。可选：${[...TRACKS, ...DEV_TRACKS].map((t) => t.id).join(', ')}`);
  process.exit(2);
}

const track = buildTrack(def);
const laps = Number(opt('--laps') ?? def.laps);
const mode = flag('--items') ? 'item' : 'speed';
const racers: RacerSetup[] = [0, 1, 2, 3, 4].map((i) => ({
  name: `AI${i}`,
  kind: 'ai',
  spec: CAR_SPECS[(i + 1) % CAR_SPECS.length]!,
  paint: '#fff',
  skill: 0.84 + i * 0.02,
}));
racers.push({ name: '玩家', kind: 'player', spec: CAR_SPECS[1]!, paint: '#fff' });

const race = new Race({ track, mode, laps, racers });
const p = race.player!;
const bot = new BotDriver({ drift: !flag('--no-drift'), nitro: !flag('--no-nitro') });
const DT = PHYS.DT;

const counts: Record<string, number> = {};
let resets = 0;
let wallHits = 0;
let wallHard = 0;
let driftTime = 0;
let maxSpeed = 0;
let airTime = 0;
const lapTimes: number[] = [];
let aiLapSum = 0;
let aiLapN = 0;

race.startCountdown();
for (let i = 0; i < 900 / DT; i++) {
  if (race.phase === 'racing') Object.assign(p.input, bot.update(p.state, track, DT));
  race.step(DT);
  for (const e of race.drainEvents()) {
    if (e.type === 'boost' && e.racer === p.id) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
    if (e.type === 'wallHit' && e.racer === p.id) {
      wallHits++;
      if (e.intensity > 12) wallHard++;
    }
    if (e.type === 'reset') resets++;
    if (e.type === 'lap') {
      if (e.racer === p.id) lapTimes.push(e.lapTime);
      else {
        aiLapSum += e.lapTime;
        aiLapN++;
      }
    }
  }
  if (race.phase === 'racing') {
    if (p.state.drifting) driftTime += DT;
    if (!p.state.grounded) airTime += DT;
    maxSpeed = Math.max(maxSpeed, p.state.speed);
  }
  if (race.phase === 'finished' && p.state.finishTime > 0 && race.clock - p.state.finishTime > 1) break;
}

const fmt = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
console.log(`=== ${def.name}（${id}） ${mode === 'item' ? '道具' : '竞速'} ${laps} 圈 ===`);
console.log(`赛道 ${track.length.toFixed(0)} m`);
console.log(`玩家：${p.state.finished ? `完赛，第 ${p.state.rank} 名，用时 ${fmt(p.state.finishTime)}` : '未完赛'}`);
console.log(`  单圈 ${lapTimes.map(fmt).join(' / ')}`);
console.log(`  极速 ${(maxSpeed * 3.6).toFixed(0)} km/h   漂移 ${driftTime.toFixed(1)} s   腾空 ${airTime.toFixed(1)} s`);
console.log(`  喷：${Object.entries(counts).map(([k, v]) => `${k}×${v}`).join('  ') || '无'}`);
console.log(`  撞墙 ${wallHits} 次（重撞 ${wallHard}）   复位 ${resets} 次`);
if (aiLapN) console.log(`AI 平均单圈 ${fmt(aiLapSum / aiLapN)}`);
console.log('名次：');
for (const s of race.snapshot().standings) {
  console.log(`  ${s.rank}. ${s.name.padEnd(6)} ${s.finished ? fmt(s.time) : '未完赛'}  ${s.isPlayer ? '← 玩家' : ''}`);
}

if (!p.state.finished || resets > 0) process.exit(1);
