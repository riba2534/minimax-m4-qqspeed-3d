import { analyzeTrack, buildTrack } from '../src/sim/trackBuilder';
import type { Track } from '../src/sim/track';
import { DEV_TRACKS, TRACKS } from '../src/tracks';

/**
 * 赛道体检：node / tsx scripts/track-check.ts [赛道 id | all]
 * 打印长度、最小弯道半径、坡度、自相交、起点直道、预计圈速和一张俯视字符画。
 * 有 error 级问题时退出码为 1。
 */

function asciiMap(track: Track): string {
  const b = track.bounds;
  const pad = 45;
  const minX = b.minX - pad;
  const maxX = b.maxX + pad;
  const minZ = b.minZ - pad;
  const maxZ = b.maxZ + pad;
  const W = 78;
  const H = Math.max(14, Math.min(44, Math.round(((maxZ - minZ) / (maxX - minX)) * (W / 2))));
  const grid: string[][] = Array.from({ length: H }, () => Array<string>(W).fill(' '));
  const cx = (x: number): number => Math.round(((x - minX) / (maxX - minX)) * (W - 1));
  const cz = (z: number): number => Math.round(((z - minZ) / (maxZ - minZ)) * (H - 1));
  const put = (x: number, z: number, ch: string): void => {
    const gx = cx(x);
    const gz = cz(z);
    if (gx >= 0 && gx < W && gz >= 0 && gz < H) grid[gz]![gx] = ch;
  };
  let yMin = Infinity;
  for (let i = 0; i < track.n; i++) yMin = Math.min(yMin, track.py[i]!);
  for (let i = 0; i < track.n; i++) put(track.px[i]!, track.pz[i]!, track.py[i]! - yMin > 4 ? '=' : '#');
  const p = { x: 0, y: 0, z: 0 };
  for (const f of track.features) {
    if (f.type === 'boost') {
      track.worldAt(f.s + f.len / 2, f.d, p);
      put(p.x, p.z, 'B');
    } else if (f.type === 'ramp') {
      track.worldAt(f.s + f.len, 0, p);
      put(p.x, p.z, 'R');
    } else if (f.type === 'itemRow') {
      track.worldAt(f.s, 0, p);
      put(p.x, p.z, 'I');
    }
  }
  for (let i = 0; i < track.cpCount; i++) put(track.px[Math.round(track.cpS[i]! / track.ds) % track.n]!, track.pz[Math.round(track.cpS[i]! / track.ds) % track.n]!, i.toString(36));
  track.worldAt(0, 0, p);
  put(p.x, p.z, 'S');
  const frame = grid.map((row) => row.join(''));
  frame.push('图例：# 地面路段  = 高架路段  S 起点  B 加速带  R 飞坡  I 道具箱  0-9a-z 控制点下标');
  frame.push('方向：x 向右，z 向下（与俯视图一致）');
  return frame.join('\n');
}

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const all = [...TRACKS, ...DEV_TRACKS];
const ids = args.length && args[0] !== 'all' ? args : all.map((t) => t.id);
let errors = 0;

for (const id of ids) {
  const def = all.find((t) => t.id === id);
  if (!def) {
    console.error(`没有赛道「${id}」。可选：${all.map((t) => t.id).join(', ')}`);
    process.exit(2);
  }
  const track = buildTrack(def);
  const r = analyzeTrack(track, id);
  console.log(`\n=== ${def.name}（${id}） 难度 ${def.difficulty}  圈数 ${def.laps} ===`);
  console.log(`长度 ${r.length.toFixed(0)} m   采样 ${track.n} 点   控制点 ${track.cpCount} 个`);
  console.log(`最小弯道半径 ${r.minRadius.toFixed(1)} m（cp ${r.minRadiusAt.toFixed(1)}）   最大坡度 ${(r.maxSlope * 100).toFixed(1)}%`);
  console.log(`半宽 ${r.halfWidth.min.toFixed(1)}–${r.halfWidth.max.toFixed(1)} m   高程 ${r.elevation.min.toFixed(1)}–${r.elevation.max.toFixed(1)} m   起点直道 ${r.startStraight.toFixed(0)} m`);
  console.log(`AI 预计圈速 ${r.estLap.toFixed(1)} s   加速带 ${track.boosts.length}   飞坡 ${track.ramps.length}`);
  console.log(asciiMap(track));
  if (r.issues.length === 0) console.log('体检：通过');
  for (const i of r.issues) {
    console.log(`${i.level === 'error' ? '✗ 错误' : '! 提醒'}：${i.message}`);
    if (i.level === 'error') errors++;
  }
}
process.exit(errors ? 1 : 0);
