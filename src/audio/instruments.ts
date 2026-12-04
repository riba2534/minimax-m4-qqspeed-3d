/**
 * 音乐里的乐器：鼓、贝斯、和弦、主旋律、琶音、特效。
 * 每个音都是临时节点，播完自己停；编曲数据在 songs.ts，调度在 music.ts。
 */
import { adEnv, adsrEnv, blip, burst, driveCurve, midiToFreq, mulberry32 } from './synth';

/** 一首歌内部的混音支路，外加延迟 / 混响的发送口 */
export interface MusicBus {
  drums: GainNode;
  bass: GainNode;
  chord: GainNode;
  lead: GainNode;
  arp: GainNode;
  /** 延迟发送 */
  dly: GainNode;
  /** 混响发送 */
  rev: GainNode;
  dispose(): void;
}

/** 延迟取附点八分音符，反馈带低通，听起来是「远一点」的回声 */
export function createMusicBus(ctx: BaseAudioContext, out: AudioNode, bpm: number): MusicBus {
  const master = ctx.createGain();
  master.connect(out);

  const pan = (v: number): AudioNode => {
    if (typeof ctx.createStereoPanner !== 'function') return master;
    const p = ctx.createStereoPanner();
    p.pan.value = v;
    p.connect(master);
    return p;
  };
  const bus = (gain: number, p: number): GainNode => {
    const g = ctx.createGain();
    g.gain.value = gain;
    g.connect(pan(p));
    return g;
  };
  const drums = bus(0.8, 0);
  const bass = bus(0.8, 0);
  const chord = bus(0.8, 0.14);
  const lead = bus(0.85, 0);
  const arp = bus(0.7, -0.28);

  const dly = ctx.createGain();
  const delay = ctx.createDelay(1);
  delay.delayTime.value = Math.min(0.9, (60 / bpm) * 0.75);
  const fbLP = ctx.createBiquadFilter();
  fbLP.type = 'lowpass';
  fbLP.frequency.value = 2800;
  const fb = ctx.createGain();
  fb.gain.value = 0.36;
  const dlyOut = ctx.createGain();
  dlyOut.gain.value = 0.55;
  dly.connect(delay).connect(fbLP).connect(fb).connect(delay);
  fbLP.connect(dlyOut).connect(master);

  const rev = ctx.createGain();
  const conv = ctx.createConvolver();
  conv.buffer = impulse(ctx, 1.5);
  const revOut = ctx.createGain();
  revOut.gain.value = 0.5;
  rev.connect(conv).connect(revOut).connect(master);

  return {
    drums,
    bass,
    chord,
    lead,
    arp,
    dly,
    rev,
    dispose(): void {
      master.disconnect();
      conv.disconnect();
      delay.disconnect();
    },
  };
}

/** 混响脉冲响应：指数衰减的立体声白噪声（固定种子） */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const rnd = mulberry32(0xa11ce + ch * 7919);
    for (let i = 0; i < len; i++) {
      d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
  }
  return buf;
}

interface Wave {
  type: OscillatorType;
  cents?: number;
  oct?: number;
  gain: number;
}

interface SynthOpts {
  freq: number;
  dur: number;
  vel: number;
  waves: Wave[];
  /** 滤波截止（Hz）和起音时额外抬高的量、回落时间常数 */
  cutoff: number;
  env?: number;
  envTau?: number;
  q?: number;
  /** ADSR */
  a: number;
  d: number;
  s: number;
  r: number;
  vibrato?: { rate: number; cents: number; delay: number };
  drive?: number;
  /** 效果发送：这个音额外送多少到延迟 / 混响 */
  sends?: Array<{ dest: AudioNode; gain: number }>;
}

/** 减法合成：几个振荡器 → 低通（带包络）→ 放大器（ADSR）→ 输出 */
function synth(ctx: BaseAudioContext, out: AudioNode, t: number, o: SynthOpts): void {
  const end = t + o.dur + o.r + 0.03;
  const flt = ctx.createBiquadFilter();
  flt.type = 'lowpass';
  flt.Q.value = o.q ?? 0.8;
  flt.frequency.setValueAtTime(o.cutoff + (o.env ?? 0), t);
  if (o.env) flt.frequency.setTargetAtTime(o.cutoff, t, o.envTau ?? 0.08);

  const g = ctx.createGain();
  adsrEnv(g.gain, t, o.vel, o.a, o.d, o.s, o.dur, o.r);

  let lfo: OscillatorNode | null = null;
  let lfoGain: GainNode | null = null;
  if (o.vibrato) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = o.vibrato.rate;
    lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0, t);
    lfoGain.gain.setValueAtTime(0, t + o.vibrato.delay);
    lfoGain.gain.linearRampToValueAtTime(o.vibrato.cents, t + o.vibrato.delay + 0.14);
    lfo.connect(lfoGain);
    lfo.start(t);
    lfo.stop(end);
  }

  for (const w of o.waves) {
    const osc = ctx.createOscillator();
    osc.type = w.type;
    osc.frequency.value = o.freq * 2 ** (w.oct ?? 0);
    osc.detune.value = w.cents ?? 0;
    if (lfoGain) lfoGain.connect(osc.detune);
    if (w.gain === 1) {
      osc.connect(flt);
    } else {
      const wg = ctx.createGain();
      wg.gain.value = w.gain;
      osc.connect(wg).connect(flt);
    }
    osc.start(t);
    osc.stop(end);
  }

  let node: AudioNode = flt;
  if (o.drive) {
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(o.drive);
    flt.connect(ws);
    node = ws;
  }
  node.connect(g).connect(out);
  for (const s of o.sends ?? []) {
    const sg = ctx.createGain();
    sg.gain.value = s.gain;
    g.connect(sg).connect(s.dest);
  }
}

export type BassStyle = 'bounce' | 'pulse' | 'gallop' | 'reese';
export type StabStyle = 'pluck' | 'super' | 'brass' | 'dark';
export type LeadStyle = 'soft' | 'saw' | 'square' | 'sharp';
export type ArpStyle = 'pulse' | 'saw' | 'pluck' | 'acid';

export function bass(ctx: BaseAudioContext, bus: MusicBus, t: number, midi: number, dur: number, vel: number, style: BassStyle): void {
  const f = midiToFreq(midi);
  const base = { freq: f, dur, vel: vel * 0.5 };
  if (style === 'bounce') {
    synth(ctx, bus.bass, t, { ...base, waves: [{ type: 'triangle', gain: 0.8 }, { type: 'sawtooth', gain: 0.3 }], cutoff: 600, env: 1400, envTau: 0.06, q: 1.5, a: 0.003, d: 0.12, s: 0.55, r: 0.05 });
  } else if (style === 'pulse') {
    synth(ctx, bus.bass, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.6 }, { type: 'square', oct: -1, gain: 0.35 }], cutoff: 420, env: 2200, envTau: 0.07, q: 3, a: 0.003, d: 0.1, s: 0.7, r: 0.04, drive: 1.5 });
  } else if (style === 'gallop') {
    synth(ctx, bus.bass, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.55 }, { type: 'square', cents: 5, gain: 0.3 }], cutoff: 500, env: 2600, envTau: 0.05, q: 2.5, a: 0.003, d: 0.08, s: 0.6, r: 0.03 });
  } else {
    synth(ctx, bus.bass, t, { ...base, waves: [{ type: 'sawtooth', cents: -14, gain: 0.45 }, { type: 'sawtooth', cents: 14, gain: 0.45 }, { type: 'sine', oct: -1, gain: 0.6 }], cutoff: 700, env: 900, envTau: 0.15, q: 1.2, a: 0.005, d: 0.2, s: 0.8, r: 0.06 });
  }
}

export function stab(ctx: BaseAudioContext, bus: MusicBus, t: number, midis: number[], dur: number, vel: number, style: StabStyle): void {
  for (const m of midis) {
    const base = { freq: midiToFreq(m), dur, vel: vel * 0.15 };
    if (style === 'pluck') {
      synth(ctx, bus.chord, t, { ...base, waves: [{ type: 'sawtooth', cents: -7, gain: 0.5 }, { type: 'square', cents: 7, gain: 0.25 }], cutoff: 900, env: 3500, envTau: 0.05, q: 1, a: 0.002, d: 0.12, s: 0.25, r: 0.08 });
    } else if (style === 'super') {
      synth(ctx, bus.chord, t, { ...base, waves: [{ type: 'sawtooth', cents: -12, gain: 0.4 }, { type: 'sawtooth', gain: 0.4 }, { type: 'sawtooth', cents: 12, gain: 0.4 }], cutoff: 1400, env: 3000, envTau: 0.07, q: 0.7, a: 0.004, d: 0.14, s: 0.35, r: 0.1 });
    } else if (style === 'brass') {
      synth(ctx, bus.chord, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.5 }, { type: 'sawtooth', cents: 7, gain: 0.4 }], cutoff: 800, env: 2800, envTau: 0.09, q: 0.8, a: 0.012, d: 0.15, s: 0.6, r: 0.08 });
    } else {
      synth(ctx, bus.chord, t, { ...base, waves: [{ type: 'sawtooth', cents: -9, gain: 0.5 }, { type: 'square', cents: 9, gain: 0.35 }], cutoff: 700, env: 1800, envTau: 0.1, q: 1, a: 0.004, d: 0.18, s: 0.4, r: 0.1 });
    }
  }
}

/** 铺底和弦：慢起音、长释放，垫在整小节下面 */
export function pad(ctx: BaseAudioContext, bus: MusicBus, t: number, midis: number[], dur: number, vel: number): void {
  for (const m of midis) {
    synth(ctx, bus.chord, t, {
      freq: midiToFreq(m),
      dur,
      vel: vel * 0.06,
      waves: [{ type: 'sawtooth', cents: -8, gain: 0.5 }, { type: 'sawtooth', cents: 8, gain: 0.5 }, { type: 'triangle', oct: -1, gain: 0.5 }],
      cutoff: 900,
      a: 0.08,
      d: 0.3,
      s: 0.8,
      r: 0.35,
      sends: [{ dest: bus.rev, gain: 0.25 }],
    });
  }
}

export function lead(ctx: BaseAudioContext, bus: MusicBus, t: number, midi: number, dur: number, vel: number, style: LeadStyle): void {
  const f = midiToFreq(midi);
  // 每个音单独发一份延迟和混响，回声跟着旋律走
  const base = { freq: f, dur, vel: vel * 0.28, sends: [{ dest: bus.dly, gain: 0.3 }, { dest: bus.rev, gain: 0.15 }] };
  if (style === 'soft') {
    synth(ctx, bus.lead, t, { ...base, waves: [{ type: 'triangle', gain: 0.6 }, { type: 'sawtooth', cents: 6, gain: 0.35 }, { type: 'square', oct: -1, gain: 0.15 }], cutoff: 2600, env: 1500, envTau: 0.1, a: 0.008, d: 0.2, s: 0.7, r: 0.1, vibrato: { rate: 5.5, cents: 14, delay: 0.18 } });
  } else if (style === 'saw') {
    synth(ctx, bus.lead, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.5 }, { type: 'sawtooth', cents: 9, gain: 0.4 }, { type: 'square', oct: -1, gain: 0.2 }], cutoff: 2200, env: 3000, envTau: 0.12, q: 1.2, a: 0.006, d: 0.18, s: 0.72, r: 0.1, vibrato: { rate: 5.8, cents: 18, delay: 0.16 }, drive: 1.2 });
  } else if (style === 'square') {
    synth(ctx, bus.lead, t, { ...base, waves: [{ type: 'square', gain: 0.45 }, { type: 'sawtooth', cents: -8, gain: 0.4 }, { type: 'square', oct: 1, gain: 0.12 }], cutoff: 3200, env: 2500, envTau: 0.1, a: 0.005, d: 0.15, s: 0.7, r: 0.08, vibrato: { rate: 6.2, cents: 16, delay: 0.14 } });
  } else {
    synth(ctx, bus.lead, t, { ...base, waves: [{ type: 'sawtooth', cents: -10, gain: 0.55 }, { type: 'sawtooth', cents: 10, gain: 0.45 }], cutoff: 2800, env: 4000, envTau: 0.06, q: 1.5, a: 0.004, d: 0.12, s: 0.65, r: 0.07, vibrato: { rate: 6.5, cents: 22, delay: 0.12 }, drive: 1.6 });
  }
}

export function arp(ctx: BaseAudioContext, bus: MusicBus, t: number, midi: number, dur: number, vel: number, style: ArpStyle): void {
  const f = midiToFreq(midi);
  const base = { freq: f, dur, vel: vel * 0.13, sends: [{ dest: bus.dly, gain: 0.35 }] };
  if (style === 'pulse') {
    synth(ctx, bus.arp, t, { ...base, waves: [{ type: 'square', gain: 0.6 }], cutoff: 2500, env: 2000, envTau: 0.04, a: 0.002, d: 0.07, s: 0.2, r: 0.05 });
  } else if (style === 'saw') {
    synth(ctx, bus.arp, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.6 }, { type: 'sawtooth', cents: 8, gain: 0.3 }], cutoff: 2000, env: 3000, envTau: 0.04, a: 0.002, d: 0.08, s: 0.25, r: 0.05 });
  } else if (style === 'pluck') {
    synth(ctx, bus.arp, t, { ...base, waves: [{ type: 'triangle', gain: 0.7 }, { type: 'square', gain: 0.25 }], cutoff: 3000, env: 2500, envTau: 0.03, a: 0.002, d: 0.09, s: 0.2, r: 0.06 });
  } else {
    synth(ctx, bus.arp, t, { ...base, waves: [{ type: 'sawtooth', gain: 0.7 }], cutoff: 900, env: 4500, envTau: 0.035, q: 4, a: 0.002, d: 0.07, s: 0.2, r: 0.04, drive: 2 });
  }
}

export function kick(ctx: BaseAudioContext, bus: MusicBus, t: number, vel: number, tight: boolean): void {
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(tight ? 150 : 165, t);
  osc.frequency.exponentialRampToValueAtTime(tight ? 50 : 48, t + (tight ? 0.07 : 0.11));
  const g = ctx.createGain();
  adEnv(g.gain, t, vel * 0.95, 0.0015, tight ? 0.24 : 0.34);
  osc.connect(g).connect(bus.drums);
  osc.start(t);
  osc.stop(t + (tight ? 0.28 : 0.38));
  burst(ctx, bus.drums, t, { dur: 0.014, gain: vel * 0.25, a: 0.001, filter: 'lowpass', f: 3500 });
}

export function snare(ctx: BaseAudioContext, bus: MusicBus, t: number, vel: number): void {
  burst(ctx, bus.drums, t, { dur: 0.19, gain: vel * 0.55, a: 0.001, filter: 'highpass', f: 1500 });
  blip(ctx, bus.drums, t, { type: 'triangle', f: 235, f1: 150, dur: 0.11, gain: vel * 0.4, a: 0.001 });
  burst(ctx, bus.rev, t, { dur: 0.16, gain: vel * 0.12, a: 0.001, filter: 'highpass', f: 1500 });
}

export function clap(ctx: BaseAudioContext, bus: MusicBus, t: number, vel: number): void {
  const o = { a: 0.001, filter: 'bandpass' as const, f: 1250, q: 1.6 };
  burst(ctx, bus.drums, t, { ...o, dur: 0.03, gain: vel * 0.4 });
  burst(ctx, bus.drums, t + 0.011, { ...o, dur: 0.03, gain: vel * 0.4 });
  burst(ctx, bus.drums, t + 0.022, { ...o, dur: 0.2, gain: vel * 0.45 });
  burst(ctx, bus.rev, t + 0.022, { ...o, dur: 0.18, gain: vel * 0.15 });
}

export function hat(ctx: BaseAudioContext, bus: MusicBus, t: number, vel: number, open: boolean): void {
  burst(ctx, bus.drums, t, { dur: open ? 0.3 : 0.045, gain: vel * 0.2, a: 0.001, filter: 'highpass', f: open ? 6500 : 8000 });
}

/** 镲片 + 低频冲击，段落开头用 */
export function crash(ctx: BaseAudioContext, bus: MusicBus, t: number, vel: number): void {
  burst(ctx, bus.drums, t, { dur: 1.8, gain: vel * 0.3, a: 0.002, filter: 'highpass', f: 4500 });
  burst(ctx, bus.drums, t, { dur: 1.0, gain: vel * 0.12, a: 0.002, filter: 'bandpass', f: 9000, q: 2 });
  blip(ctx, bus.drums, t, { f: 80, f1: 30, dur: 0.8, gain: vel * 0.5, a: 0.002 });
}

/** 上扬噪声：段尾把气氛推上去 */
export function riser(ctx: BaseAudioContext, bus: MusicBus, t: number, dur: number, vel: number): void {
  // 渐强到小节最后一刻才到顶，紧接着被下一小节的重拍盖住
  burst(ctx, bus.drums, t, { dur: 0.1, gain: vel * 0.3, a: dur, filter: 'bandpass', f: 500, f1: 9000, q: 1.5 });
}
