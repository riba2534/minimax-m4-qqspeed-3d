/**
 * 音频自检页：离线渲染 + 数据检查 + 实时试听。
 * 渲染完把报告写到 window.__audioReport，并把 window.__ready 设为 true。
 * 合成代码和游戏里实时播放用的是同一套（都走 src/audio 下的模块）。
 */
import { createAudio } from '../src/audio';
import {
  audibleEnd,
  centroid,
  dominantFreq,
  encodeWav,
  highRatio,
  pitchTrack,
  stats,
  zeroCrossRate,
} from '../src/audio/analysis';
import { createBus, type Bus, type Volumes } from '../src/audio/bus';
import { DriftVoice, EngineVoice, firingHz, NitroVoice } from '../src/audio/engine';
import { compileSong, EV, getSong, MusicPlayer, type CompiledSong } from '../src/audio/music';
import { playSfx, SFX_NAMES, sfxSeconds } from '../src/audio/sfx';
import { MUSIC_IDS, SONGS, type SongDef } from '../src/audio/songs';
import type { EngineParams, MusicId, SfxName } from '../src/audio/types';

const SR = 44100;
/** 游戏默认设置里的音量 */
const VOL: Volumes = { master: 0.8, music: 0.6, sfx: 0.9 };
const FULL: Volumes = { master: 1, music: 1, sfx: 1 };
/** 离线渲染里声音的起点 */
const T0 = 0.05;

interface Item {
  id: string;
  kind: string;
  label: string;
  dur: number;
  peak: number;
  rms: number;
  clipped: boolean;
  note: string;
}

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

interface Report {
  ok: boolean;
  sampleRate: number;
  volumes: Volumes;
  items: Item[];
  checks: Check[];
  errors: string[];
  renderMs: number;
}

const items: Item[] = [];
const checks: Check[] = [];
const errors: string[] = [];
const wavUrls = new Map<string, string>();

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const r1 = (v: number): number => Math.round(v * 10) / 10;
const r4 = (v: number): number => Math.round(v * 10000) / 10000;

async function render(
  seconds: number,
  build: (ctx: OfflineAudioContext, bus: Bus) => void,
  volumes: Volumes = VOL,
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * SR), SR);
  const bus = createBus(ctx, ctx.destination, volumes);
  build(ctx, bus);
  return ctx.startRendering();
}

function record(
  id: string,
  kind: string,
  label: string,
  buf: AudioBuffer,
  from = 0,
  to = buf.duration,
  note = '',
  into: Item[] = items,
  wav = true,
): Item {
  const s = stats(buf, from, to);
  const item: Item = { id, kind, label, dur: r3(buf.duration), peak: r3(s.peak), rms: r3(s.rms), clipped: s.clipped, note };
  into.push(item);
  if (wav) wavUrls.set(id, URL.createObjectURL(encodeWav(buf)));
  return item;
}

function check(name: string, pass: boolean, detail: string): void {
  checks.push({ name, pass, detail });
}

/** 页面状态栏，顺便当作进度标记：渲染卡在哪一段，从外面一眼能看到 */
function progress(text: string): void {
  const e = document.getElementById('status');
  if (e) e.textContent = text;
}

async function guard(name: string, fn: () => Promise<void>): Promise<void> {
  progress(`正在离线渲染：${name}……`);
  // 让出一帧，状态栏先画出来
  await new Promise((r) => setTimeout(r, 0));
  try {
    await fn();
  } catch (e) {
    errors.push(`${name}：${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---------------------------------------------------------------- 总线

async function busChecks(): Promise<void> {
  const tone = async (dest: 'sfxIn' | 'musicIn' | 'contIn', vol: Volumes, amp: number, paused = false): Promise<number> => {
    const buf = await render(1.3, (ctx, bus) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = 440;
      const g = ctx.createGain();
      g.gain.value = amp;
      osc.connect(g).connect(bus[dest]);
      osc.start(0);
      if (paused) bus.setPaused(true);
    }, vol);
    return stats(buf, paused ? 0.9 : 0.2, 1.2).peak;
  };
  const full = await tone('sfxIn', FULL, 0.25);
  check('总线满音量时是线性的（0.25 进，0.25 出）', Math.abs(full - 0.25) < 0.003, `实测峰值 ${r4(full)}`);
  const sfx = await tone('sfxIn', VOL, 0.25);
  check('音效支路：0.25 × 音效 0.9 × 总 0.8 = 0.18', Math.abs(sfx - 0.18) < 0.003, `实测峰值 ${r4(sfx)}`);
  const mus = await tone('musicIn', VOL, 0.25);
  check('音乐支路：0.25 × 音乐 0.6 × 总 0.8 = 0.12', Math.abs(mus - 0.12) < 0.003, `实测峰值 ${r4(mus)}`);
  const hot = await tone('sfxIn', FULL, 1.5);
  check('过载输入（1.5）被软削波压住，不会削顶', hot <= 0.981 && hot > 0.9, `实测峰值 ${r4(hot)}`);
  const duckC = await tone('contIn', FULL, 0.25, true);
  const duckM = await tone('musicIn', FULL, 0.25, true);
  check(
    '暂停时连续音压到约 25%、音乐压到约 40%',
    Math.abs(duckC - 0.0625) < 0.003 && duckM < 0.12 && duckM > 0.095,
    `连续音 ${r4(duckC)}（应为 0.0625），音乐 ${r4(duckM)}（应为 0.1105：0.25 × 0.4，440 Hz 过 900 Hz 低通）`,
  );
}

// ---------------------------------------------------------------- 音效

const sfxInfo = new Map<SfxName, { item: Item; end: number; f: number; c: number }>();

async function sfxChecks(): Promise<void> {
  for (const name of SFX_NAMES) {
    const sec = sfxSeconds(name) + 0.1;
    const buf = await render(sec, (ctx, bus) => playSfx(ctx, bus.sfxIn, name, T0));
    const item = record(`sfx:${name}`, 'sfx', name, buf, 0, sec);
    const end = Math.max(0, audibleEnd(buf) - T0);
    const f = dominantFreq(buf, 0, Math.min(sec, end + 0.05), 40, 8000);
    const c = centroid(buf, 0, Math.min(sec, end + 0.05));
    item.note = `可闻 ${r3(end)} s，主频 ${r1(f)} Hz，重心 ${r0(c)} Hz`;
    sfxInfo.set(name, { item, end, f, c });
    check(
      `音效 ${name}：有声、不削波、尾巴没被截断`,
      item.rms > 0.003 && !item.clipped && end < sec - 0.01,
      `峰值 ${item.peak}，RMS ${item.rms}，可闻 ${r3(end)} s / 渲染 ${r3(sec)} s`,
    );
  }

  const a = sfxInfo.get('countdown')!;
  const b = sfxInfo.get('go')!;
  check(
    '倒计时「嘀」和出发「嘀——」明显不同',
    b.end > a.end * 3 && b.f > a.f * 1.5,
    `倒计时 ${r3(a.end)} s / ${r1(a.f)} Hz，出发 ${r3(b.end)} s / ${r1(b.f)} Hz`,
  );

  const m = sfxInfo.get('miniBoost')!;
  const g = sfxInfo.get('bigBoost')!;
  const n = sfxInfo.get('nitro')!;
  const p = sfxInfo.get('pad')!;
  check(
    '小喷 / 大喷 / 氮气一个比一个长',
    m.end < g.end && g.end < n.end,
    `小喷 ${r3(m.end)} s，大喷 ${r3(g.end)} s，氮气 ${r3(n.end)} s`,
  );
  const fs = [m.f, g.f, n.f, p.f];
  const distinct = fs.every((f, i) => fs.every((o, j) => i === j || Math.abs(f - o) / Math.max(f, o) > 0.03));
  check(
    '小喷 / 大喷 / 氮气 / 加速带的主频各不相同',
    distinct,
    `小喷 ${r1(m.f)} Hz，大喷 ${r1(g.f)} Hz，氮气 ${r1(n.f)} Hz，加速带 ${r1(p.f)} Hz`,
  );
}

function r0(v: number): number {
  return Math.round(v);
}

// ---------------------------------------------------------------- 引擎

const base: EngineParams = { speed01: 0, throttle: true, boosting: false, airborne: false, active: true };

async function engineChecks(): Promise<void> {
  // 每个挡位取两个车速，再加怠速和超速
  const speeds = [0, 0.08, 0.12, 0.19, 0.25, 0.33, 0.4, 0.48, 0.56, 0.65, 0.75, 0.85, 0.98, 1.1, 1.25];
  const rows: Array<{ s: number; gear: number; f: number; zcr: number; rms: number; peak: number; want: number }> = [];
  for (const s of speeds) {
    let gear = 0;
    let rpm = 0;
    const buf = await render(1.6, (ctx, bus) => {
      const eng = new EngineVoice(ctx, bus.contIn);
      eng.update({ ...base, speed01: s }, 0);
      gear = eng.gear;
      rpm = eng.rpm;
    });
    const st = stats(buf, 0.5, 1.5);
    const f = dominantFreq(buf, 0.5, 1.5, 40, 2000);
    const zcr = zeroCrossRate(buf, 0.5, 1.5);
    const want = firingHz(rpm);
    const item = record(`engine:${s}`, 'engine', `引擎 speed01=${s}`, buf, 0.5, 1.5, `${gear + 1} 挡，主频 ${r1(f)} Hz，过零率 ${r0(zcr)}/s`);
    rows.push({ s, gear, f, zcr, rms: st.rms, peak: st.peak, want });
    void item;
  }
  check(
    '引擎各车速档都有声、不削波',
    rows.every((r) => r.rms > 0.004 && r.peak < 0.9),
    `RMS ${rows.map((r) => r3(r.rms)).join(' / ')}`,
  );
  const inGear = rows.every((r, i) => i === 0 || r.gear !== rows[i - 1]!.gear || (r.f > rows[i - 1]!.f && r.zcr > rows[i - 1]!.zcr));
  check(
    '同一挡位内，音高随车速上升（主频和过零率都升高）',
    inGear,
    rows.map((r) => `${r.s}:${r1(r.f)}Hz`).join('  '),
  );
  const tracking = rows.every((r) => Math.abs(r.f - r.want) / r.want < 0.03);
  check(
    '实测主频和转速模型算出的点火频率一致（±3%）',
    tracking,
    rows.map((r) => `${r1(r.f)}/${r1(r.want)}`).join('  '),
  );

  // 油门 / 加速 / 腾空
  const variants: Array<[string, Partial<EngineParams>]> = [
    ['油门', {}],
    ['松油门', { throttle: false }],
    ['加速', { boosting: true }],
    ['腾空', { airborne: true }],
  ];
  const vr: Array<{ name: string; rms: number; hi: number; peak: number }> = [];
  for (const [name, v] of variants) {
    const buf = await render(1.8, (ctx, bus) => {
      const eng = new EngineVoice(ctx, bus.contIn);
      eng.update({ ...base, speed01: 0.8, ...v }, 0);
    });
    const st = stats(buf, 0.7, 1.7);
    const hi = highRatio(buf, 1500, 0.7, 1.7);
    record(`engine:${name}`, 'engine', `引擎 0.8 · ${name}`, buf, 0.7, 1.7, `1.5 kHz 以上能量占比 ${r3(hi)}`);
    vr.push({ name, rms: st.rms, hi, peak: st.peak });
  }
  const [thr, off, boost, air] = vr as [typeof vr[0], typeof vr[0], typeof vr[0], typeof vr[0]];
  check(
    '油门影响音色和音量：踩着比松着更响、更亮',
    thr!.rms > off!.rms * 1.5 && thr!.hi > off!.hi * 2,
    `踩：RMS ${r3(thr!.rms)}、高频占比 ${r3(thr!.hi)}；松：RMS ${r3(off!.rms)}、高频占比 ${r3(off!.hi)}`,
  );
  check(
    '加速时更亮更响',
    boost!.rms > thr!.rms * 1.1 && boost!.hi > thr!.hi * 1.3,
    `加速：RMS ${r3(boost!.rms)}、高频占比 ${r3(boost!.hi)}；不加速：RMS ${r3(thr!.rms)}、高频占比 ${r3(thr!.hi)}`,
  );
  check(
    '腾空时略微发空：低频被切掉，音量略降',
    air!.rms < thr!.rms && air!.hi > thr!.hi,
    `腾空：RMS ${r3(air!.rms)}、高频占比 ${r3(air!.hi)}；贴地：RMS ${r3(thr!.rms)}、高频占比 ${r3(thr!.hi)}`,
  );

  // 加速全过程：0 → 1.0 用 9 秒，之后开加速冲到 1.25
  const sec = 12;
  const shifts: Array<{ t: number; speed: number; gear: number }> = [];
  const buf = await render(sec, (ctx, bus) => {
    const eng = new EngineVoice(ctx, bus.contIn);
    let last = 0;
    for (let i = 0; i < sec * 60; i++) {
      const t = i / 60;
      const speed = t < 9 ? t / 9 : Math.min(1.25, 1 + (t - 9) * 0.17);
      eng.update({ ...base, speed01: speed, boosting: t >= 9 }, t);
      if (eng.gear !== last) {
        shifts.push({ t: r3(t), speed: r3(speed), gear: eng.gear });
        last = eng.gear;
      }
    }
  });
  const track = pitchTrack(buf);
  const at = (t: number): number => {
    let best = track[0]!;
    for (const p of track) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    return best.f;
  };
  const peak = (t0: number, t1: number): number => Math.max(...track.filter((p) => p.t >= t0 && p.t <= t1).map((p) => p.f));
  const valley = (t0: number, t1: number): number => Math.min(...track.filter((p) => p.t >= t0 && p.t <= t1).map((p) => p.f));
  const drops = shifts.map((s) => ({ ...s, before: peak(s.t - 0.3, s.t + 0.05), after: valley(s.t, s.t + 0.5) }));
  const item = record('engine:run', 'engine', '引擎加速全过程 0 → 1.25', buf, 0, sec, `换挡 ${shifts.length} 次`);
  void item;
  check(
    '加速过程中有 5 次换挡，每次换挡音高明显回落',
    shifts.length === 5 && drops.every((d) => d.before / d.after > 1.3),
    drops.map((d) => `${d.t}s@${d.speed}→${d.gear + 1}挡 ${r1(d.before)}→${r1(d.after)}Hz`).join('；'),
  );
  const fStart = at(0.2);
  const fEnd = at(sec - 0.2);
  check('加速结束时音高远高于起步时', fEnd > fStart * 2, `起步 ${r1(fStart)} Hz，结束 ${r1(fEnd)} Hz`);
  const rise = shifts.every((s, i) => at(s.t - 0.12) > (i === 0 ? fStart : at(shifts[i - 1]!.t + 0.35)));
  check('每个挡位里音高都在爬升', rise, shifts.map((s) => `${r1(at(s.t - 0.12))}Hz`).join(' → '));
}

// ---------------------------------------------------------------- 胎噪 / 氮气

async function loopChecks(): Promise<void> {
  const out: Array<{ i: number; rms: number; c: number; peak: number }> = [];
  for (const i of [0, 0.5, 1]) {
    const buf = await render(1.3, (ctx, bus) => {
      const v = new DriftVoice(ctx, bus.contIn);
      v.set(i, 0);
    });
    const st = stats(buf, 0.4, 1.2);
    const c = centroid(buf, 0.4, 1.2);
    record(`drift:${i}`, 'drift', `漂移胎噪 ${i}`, buf, 0.4, 1.2, `重心 ${r0(c)} Hz`);
    out.push({ i, rms: st.rms, c, peak: st.peak });
  }
  check(
    '漂移胎噪：0 时无声，强度越大越响',
    out[0]!.rms < 1e-4 && out[1]!.rms > 0.004 && out[2]!.rms > out[1]!.rms * 1.5 && out.every((o) => o.peak < 0.9),
    out.map((o) => `${o.i}: RMS ${r3(o.rms)}`).join('，'),
  );

  // 从 0 突然拉到 1：10 ms 内的响度应远低于稳定值（没有爆音）
  const jump = await render(1.2, (ctx, bus) => {
    const v = new DriftVoice(ctx, bus.contIn);
    v.set(0, 0);
    v.set(1, 0.3);
  });
  const first = stats(jump, 0.3, 0.31).rms;
  const steady = stats(jump, 0.8, 1.1).rms;
  const peakJump = stats(jump, 0.29, 0.45).peak;
  check(
    '漂移胎噪强度突变时不爆音',
    first < steady * 0.6 && peakJump < steady * 4,
    `突变后 10 ms 的 RMS ${r4(first)}，稳定后 ${r4(steady)}，过渡段峰值 ${r3(peakJump)}`,
  );

  const nOff = await render(1.3, (ctx, bus) => {
    const v = new NitroVoice(ctx, bus.contIn);
    v.set(false, 0);
  });
  const nOn = await render(1.3, (ctx, bus) => {
    const v = new NitroVoice(ctx, bus.contIn);
    v.set(true, 0);
  });
  const offRms = stats(nOff, 0.4, 1.2).rms;
  const onSt = stats(nOn, 0.4, 1.2);
  record('nitro:off', 'nitro', '氮气喷射 关', nOff, 0.4, 1.2);
  record('nitro:on', 'nitro', '氮气喷射 开', nOn, 0.4, 1.2, `重心 ${r0(centroid(nOn, 0.4, 1.2))} Hz`);
  const nFirst = stats(nOn, 0, 0.01).rms;
  check(
    '氮气喷射：关时无声，开时有声且起得平滑',
    offRms < 1e-4 && onSt.rms > 0.004 && onSt.peak < 0.9 && nFirst < onSt.rms * 0.6,
    `关 ${r4(offRms)}，开 RMS ${r3(onSt.rms)} / 峰值 ${r3(onSt.peak)}，起音 10 ms 的 RMS ${r4(nFirst)}`,
  );
}

// ---------------------------------------------------------------- 音乐

/** 循环接缝的逐样本比对用 22.05 kHz 就够，省一半渲染时间 */
const SEAM_SR = 22050;
/** 每 16 步（一小节）挂一个挂起点，调度下一小节的音符 */
const CHUNK = 16;
const SUSPEND_MARGIN = 0.02;

/**
 * 离线渲染一段音乐。分小节调度：像实时播放那样只提前挂一小节的音符，
 * 渲染时不会同时挂着整首歌的节点，速度和歌曲长度基本无关。
 */
export function renderSong(
  song: CompiledSong,
  from: number,
  to: number,
  when: number,
  dest: (ctx: OfflineAudioContext) => AudioNode,
  sampleRate = SR,
): Promise<AudioBuffer> {
  const len = when + (to - from) * song.stepDur + 0.2;
  const ctx = new OfflineAudioContext(2, Math.ceil(len * sampleRate), sampleRate);
  const p = new MusicPlayer(ctx, dest(ctx), song);
  p.fadeIn(when, 0);
  p.schedule(from, Math.min(to, from + CHUNK), when);
  for (let s = from + CHUNK; s < to; s += CHUNK) {
    const at = when + (s - from) * song.stepDur;
    // 挂起点留一点提前量：suspend 会向上取整到渲染块边界，正好卡在这一小节第一个音上的话，那个音就迟到了
    ctx.suspend(at - SUSPEND_MARGIN).then(() => {
      p.schedule(s, Math.min(to, s + CHUNK), at);
      void ctx.resume();
    });
  }
  return ctx.startRendering();
}

export function residual(x: AudioBuffer, y: AudioBuffer, z: AudioBuffer, from: number, to: number): number {
  let m = 0;
  const sr = x.sampleRate;
  const a = Math.floor(from * sr);
  const b = Math.min(x.length, Math.floor(to * sr));
  for (let ch = 0; ch < x.numberOfChannels; ch++) {
    const dx = x.getChannelData(ch);
    const dy = y.getChannelData(ch);
    const dz = z.getChannelData(ch);
    for (let i = a; i < b; i++) {
      const v = Math.abs(dx[i]! - dy[i]! - dz[i]!);
      if (v > m) m = v;
    }
  }
  return m;
}

/** 整首歌里贝斯没有在响的步位数（既没有起音，也没被前面的音延长） */
function bassGaps(song: CompiledSong): number {
  let gaps = 0;
  for (let bar = 0; bar < song.steps / 16; bar++) {
    const sounding = new Array<boolean>(16).fill(false);
    for (let i = 0; i < 16; i++) {
      for (const e of song.events[bar * 16 + i]!) {
        if (e.k !== EV.BASS) continue;
        for (let j = i; j < Math.min(16, i + Math.ceil(e.len)); j++) sounding[j] = true;
      }
    }
    gaps += sounding.filter((on) => !on).length;
  }
  return gaps;
}

async function renderSongChecks(id: MusicId, limitBars: number): Promise<{ items: Item[]; checks: Check[] }> {
  const song = getSong(id);
  const totalBars = song.def.chords.length;
  const bars = limitBars > 0 ? Math.min(limitBars, totalBars) : totalBars;
  const steps = bars * 16;
  const loop = steps * song.stepDur;
  const T = T0 + loop;
  const own: Item[] = [];
  const out: Check[] = [];
  const direct = (ctx: OfflineAudioContext): AudioNode => ctx.destination;

  const [full, y, z, x] = await Promise.all([
    // 1) 走完整总线连播两遍：量峰值 / RMS，以及循环点前后 50 ms 的 RMS
    renderSong(song, 0, 2 * steps, T0, (ctx) => createBus(ctx, ctx.destination, VOL).musicIn),
    // 2) 纯线性路径：第一遍的尾巴 + 第二遍 == 连着播两遍。相等就说明循环点没有任何断开、重叠或咔哒声
    renderSong(song, 0, steps, T0, direct, SEAM_SR),
    renderSong(song, steps, 2 * steps, T, direct, SEAM_SR),
    renderSong(song, 0, 2 * steps, T0, direct, SEAM_SR),
  ]);

  const item = record(
    `music:${id}`,
    'music',
    `${song.def.title}（${id}）`,
    full,
    T0,
    T0 + 2 * loop,
    `${song.def.bpm} BPM，${bars} 小节，循环 ${r3(loop)} s`,
    own,
  );
  const before = stats(full, T - 0.05, T).rms;
  const after = stats(full, T, T + 0.05).rms;
  const firstAfter = stats(full, T0, T0 + 0.05).rms;
  const res = residual(x, y, z, T - 0.05, T + 0.05);
  const gaps = bassGaps(song);
  out.push({
    name: `${id}：贝斯在每小节 16 个步位上都有音`,
    pass: gaps === 0,
    detail: `全曲 ${totalBars} 小节共 ${totalBars * 16} 个步位，空缺 ${gaps} 个`,
  });
  const ratio = Math.max(before, after) / Math.max(1e-6, Math.min(before, after));
  out.push({
    name: `${id}：有声、不削波`,
    pass: item.rms > 0.01 && !item.clipped,
    detail: `峰值 ${item.peak}，RMS ${item.rms}（默认音量）`,
  });
  out.push({
    // 循环从重拍开始（底鼓 + 镲 + 和弦），后面比前面响是正常的；这里看的是没有断音、量级没差太远
    name: `${id}：循环点前后 50 ms 的 RMS 在同一量级，第二遍开头和第一遍开头一致`,
    pass: after > 0.005 && ratio < 4 && Math.abs(after - firstAfter) / firstAfter < 0.25,
    detail: `循环点前 ${r4(before)}，后 ${r4(after)}（比值 ${r3(ratio)}）；第二遍开头 ${r4(after)}，第一遍开头 ${r4(firstAfter)}`,
  });
  out.push({
    name: `${id}：循环点无缝（两遍连播 = 第一遍尾巴 + 第二遍）`,
    pass: res < 1e-3,
    detail: `循环点 ±50 ms 内最大残差 ${res.toExponential(2)}`,
  });
  return { items: own, checks: out };
}

async function musicChecks(limitBars: number): Promise<void> {
  // 四首歌同时渲染（各自独立的离线上下文）
  const results = await Promise.all(MUSIC_IDS.map((id) => renderSongChecks(id, limitBars)));
  for (const r of results) {
    items.push(...r.items);
    checks.push(...r.checks);
  }
}

// ---------------------------------------------------------------- 健壮性

function robustChecks(): void {
  const w = window as unknown as Record<string, unknown>;
  const saved = [w.AudioContext, w.webkitAudioContext];
  const p: EngineParams = { speed01: 0.5, throttle: true, boosting: false, airborne: false, active: true };
  try {
    w.AudioContext = undefined;
    w.webkitAudioContext = undefined;
    const a = createAudio();
    a.unlock();
    a.setVolumes(VOL);
    a.playMusic('menu');
    a.setEngine(p);
    a.setDrift(0.5);
    a.setNitro(true);
    a.sfx('go', { volume: 0.5, pan: -0.3 });
    a.setPaused(true);
    a.dispose();
    check('拿不到 AudioContext 时所有方法安静地不做事', true, 'unlock / setVolumes / playMusic / setEngine / setDrift / setNitro / sfx / setPaused / dispose 都没有抛异常');
  } catch (e) {
    check('拿不到 AudioContext 时所有方法安静地不做事', false, String(e));
  } finally {
    w.AudioContext = saved[0];
    w.webkitAudioContext = saved[1];
  }

  // 模板长度断言：故意把各条模板写短 / 写长，编译必须报错
  const broken: Array<[string, Partial<SongDef['sections'][number]>]> = [
    ['底鼓', { kick: 'x...x...x...x..' }],
    ['小军鼓', { snare: '....x.......x..' }],
    ['拍手', { clap: '....x.......x..' }],
    ['踩镲', { hat: 'xoxoxoxoxoxoxox' }],
    ['开镲', { open: '..x...x...x...x' }],
    ['贝斯', { bass: 'r.rr.orr.rr.or.' }],
    ['和弦', { stab: '..x...x...x...x' }],
  ];
  const caught = broken.filter(([, patch]) => {
    const bad: SongDef = { ...SONGS.race2, sections: [{ ...SONGS.race2.sections[0]!, ...patch }] };
    try {
      compileSong(bad);
      return false;
    } catch {
      return true;
    }
  });
  check(
    '节奏模板不是 16 个字符时编译直接报错',
    caught.length === broken.length,
    `底鼓 / 小军鼓 / 拍手 / 踩镲 / 开镲 / 贝斯 / 和弦共 ${broken.length} 条，${caught.length} 条被拦下`,
  );

  try {
    const a = createAudio();
    a.setVolumes(VOL);
    a.playMusic('race1');
    a.setEngine(p);
    a.setDrift(1);
    a.setNitro(true);
    a.sfx('wall');
    a.setPaused(false);
    a.playMusic(null);
    a.dispose();
    a.sfx('go');
    a.playMusic('menu');
    check('解锁之前和 dispose 之后调用任何方法都不抛异常', true, '（含 dispose 之后再调用）');
  } catch (e) {
    check('解锁之前和 dispose 之后调用任何方法都不抛异常', false, String(e));
  }
}

// ---------------------------------------------------------------- 页面

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`页面缺少 #${id}`);
  return e as T;
}

function show(): void {
  const ok = errors.length === 0 && checks.every((c) => c.pass);
  const status = el('status');
  const failed = checks.filter((c) => !c.pass).length;
  status.className = ok ? 'ok' : 'bad';
  status.textContent = ok
    ? `全部通过：${checks.length} 项检查，${items.length} 个离线片段`
    : `有 ${failed} 项检查没过，${errors.length} 个错误`;

  const ul = el('checks');
  ul.innerHTML = '';
  for (const c of checks) {
    const li = document.createElement('li');
    li.className = c.pass ? 'ok' : 'bad';
    li.textContent = `${c.pass ? '✓' : '✗'} ${c.name} —— ${c.detail}`;
    ul.appendChild(li);
  }
  for (const e of errors) {
    const li = document.createElement('li');
    li.className = 'bad';
    li.textContent = `✗ ${e}`;
    ul.appendChild(li);
  }

  const tbody = el('items');
  tbody.innerHTML = '';
  for (const it of items) {
    const tr = document.createElement('tr');
    const url = wavUrls.get(it.id);
    tr.innerHTML =
      `<td>${it.label}</td><td class="num">${it.dur}</td><td class="num">${it.peak}</td><td class="num">${it.rms}</td>` +
      `<td class="${it.clipped ? 'bad' : 'ok'}">${it.clipped ? '是' : '否'}</td><td>${it.note}</td>` +
      `<td>${url ? `<a href="${url}" download="${it.id.replace(':', '-')}.wav">下载</a>` : ''}</td>`;
    tbody.appendChild(tr);
  }
}

function live(): void {
  const audio = createAudio();
  audio.setVolumes(VOL);
  const unlock = (): void => audio.unlock();
  const button = (parent: HTMLElement, text: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = text;
    b.addEventListener('click', () => {
      unlock();
      fn();
    });
    parent.appendChild(b);
    return b;
  };

  const musicRow = el('live-music');
  const musicButtons = new Map<string, HTMLButtonElement>();
  const setMusic = (id: MusicId | null): void => {
    audio.playMusic(id);
    for (const [k, b] of musicButtons) b.classList.toggle('on', k === id);
  };
  for (const id of MUSIC_IDS) {
    const b = button(musicRow, `${getSong(id).def.title}（${id}）`, () => setMusic(id));
    musicButtons.set(id, b);
  }
  button(musicRow, '停止音乐', () => setMusic(null));

  const sfxRow = el('live-sfx');
  for (const name of SFX_NAMES) button(sfxRow, name, () => audio.sfx(name));

  const speed = el<HTMLInputElement>('live-speed');
  const speedV = el('live-speed-v');
  const on = (id: string): boolean => el<HTMLInputElement>(id).checked;
  const engine = (): void => {
    speedV.textContent = Number(speed.value).toFixed(2);
    audio.setEngine({
      speed01: Number(speed.value),
      throttle: on('live-throttle'),
      boosting: on('live-boost'),
      airborne: on('live-air'),
      active: on('live-active'),
    });
  };
  for (const id of ['live-speed', 'live-throttle', 'live-boost', 'live-air', 'live-active']) {
    el<HTMLInputElement>(id).addEventListener('input', engine);
  }
  el<HTMLInputElement>('live-drift').addEventListener('input', (e) => audio.setDrift(Number((e.target as HTMLInputElement).value)));
  el<HTMLInputElement>('live-nitro').addEventListener('input', (e) => audio.setNitro((e.target as HTMLInputElement).checked));
  el<HTMLInputElement>('live-paused').addEventListener('input', (e) => audio.setPaused((e.target as HTMLInputElement).checked));
  const vols = (): void => {
    audio.setVolumes({
      master: Number(el<HTMLInputElement>('live-master').value),
      music: Number(el<HTMLInputElement>('live-music-vol').value),
      sfx: Number(el<HTMLInputElement>('live-sfx-vol').value),
    });
  };
  for (const id of ['live-master', 'live-music-vol', 'live-sfx-vol']) el<HTMLInputElement>(id).addEventListener('input', vols);
}

async function main(): Promise<void> {
  const started = performance.now();
  const limitBars = Number(new URLSearchParams(location.search).get('bars') ?? 0);
  try {
    live();
  } catch (e) {
    errors.push(`试听面板：${e instanceof Error ? e.message : String(e)}`);
  }
  // ?only=bus,sfx,engine,loops,music 可以只跑其中几组（调试用）
  const only = (new URLSearchParams(location.search).get('only') ?? '').split(',').filter(Boolean);
  const want = (name: string): boolean => only.length === 0 || only.includes(name);
  if (want('bus')) await guard('总线', busChecks);
  if (want('sfx')) await guard('音效', sfxChecks);
  if (want('engine')) await guard('引擎', engineChecks);
  if (want('loops')) await guard('胎噪 / 氮气', loopChecks);
  if (want('music')) await guard('音乐', () => musicChecks(limitBars));
  robustChecks();
  show();
  const report: Report = {
    ok: errors.length === 0 && checks.every((c) => c.pass),
    sampleRate: SR,
    volumes: VOL,
    items,
    checks,
    errors,
    renderMs: Math.round(performance.now() - started),
  };
  (window as unknown as { __audioReport: Report }).__audioReport = report;
  (window as unknown as { __ready: boolean }).__ready = true;
}

void main();
