/**
 * 合成积木：噪声缓冲、包络、单音、噪声片段。
 * 只依赖 BaseAudioContext，所以实时播放和 OfflineAudioContext 离线渲染走的是同一套代码。
 */

/** 可复现的伪随机数：噪声每次都一样，离线报告才有可比性 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/** 2 秒白噪声（单声道，幅度 ±1），按上下文缓存 */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    const len = Math.floor(ctx.sampleRate * 2);
    buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const rnd = mulberry32(0x5eed1234);
    for (let i = 0; i < len; i++) d[i] = rnd() * 2 - 1;
    noiseCache.set(ctx, buf);
  }
  return buf;
}

/** 0 → peak（a 秒，线性）→ 指数衰减 d 秒到 −60 dB，再收尾到 0 */
export function adEnv(g: AudioParam, t: number, peak: number, a: number, d: number): void {
  // 指数斜坡不能到 0，峰值给 0 时也兜一个极小值
  const p = Math.max(peak, 1e-5);
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(p, t + a);
  g.exponentialRampToValueAtTime(p * 0.001, t + a + d);
  g.linearRampToValueAtTime(0, t + a + d + 0.006);
}

/** ADSR：线性起音、指数降到 sustain、保持到 dur、线性释放 r 秒 */
export function adsrEnv(
  g: AudioParam,
  t: number,
  peak: number,
  a: number,
  d: number,
  s: number,
  dur: number,
  r: number,
): void {
  const a1 = Math.min(a, dur * 0.5);
  const d1 = Math.min(d, Math.max(0.001, dur - a1));
  const top = Math.max(peak, 1e-5);
  const sus = top * Math.max(s, 0.001);
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(top, t + a1);
  g.exponentialRampToValueAtTime(sus, t + a1 + d1);
  g.setValueAtTime(sus, t + Math.max(dur, a1 + d1));
  g.linearRampToValueAtTime(0, t + Math.max(dur, a1 + d1) + r);
}

/** 指数滑音：v0 → v1，历时 d 秒（两端都必须为正） */
export function glide(p: AudioParam, t: number, v0: number, v1: number, d: number): void {
  p.setValueAtTime(v0, t);
  p.exponentialRampToValueAtTime(v1, t + d);
}

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

/** 过载曲线：tanh(k·x)，幅度归一到 ±1 */
export function driveCurve(k: number): Float32Array<ArrayBuffer> {
  let c = curveCache.get(k);
  if (!c) {
    const n = 2049;
    c = new Float32Array(n);
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / norm;
    }
    curveCache.set(k, c);
  }
  return c;
}

export interface BlipOpts {
  type?: OscillatorType;
  /** 起始频率 */
  f: number;
  /** 给了就做指数滑音 */
  f1?: number;
  /** 滑音时长，默认等于衰减时长 */
  glide?: number;
  /** 起音时长，默认 3 ms；给大一点就是「渐强」 */
  a?: number;
  /** 衰减到 −60 dB 的时长 */
  dur: number;
  /** 峰值 */
  gain: number;
  /** 颤音 */
  vibrato?: { rate: number; depth: number; delay?: number };
  /** 过载量（tanh 的 k），0 = 不过载 */
  drive?: number;
  /** 颤动：频率 Hz 与深度（占峰值比例） */
  flutter?: { rate: number; depth: number };
}

/** 一个带音高滑动和指数衰减的振荡器 */
export function blip(ctx: BaseAudioContext, out: AudioNode, t: number, o: BlipOpts): void {
  const a = o.a ?? 0.003;
  const end = t + a + o.dur + 0.03;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  glide(osc.frequency, t, o.f, o.f1 ?? o.f, o.glide ?? o.dur);
  const g = ctx.createGain();
  adEnv(g.gain, t, o.gain, a, o.dur);

  let node: AudioNode = osc;
  if (o.drive) {
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(o.drive);
    node.connect(ws);
    node = ws;
  }
  node.connect(g);
  addFlutter(ctx, g.gain, t, end, o.gain, o.flutter);
  g.connect(out);

  if (o.vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = o.vibrato.rate;
    const lg = ctx.createGain();
    lg.gain.setValueAtTime(0, t);
    lg.gain.setValueAtTime(0, t + (o.vibrato.delay ?? 0));
    lg.gain.linearRampToValueAtTime(o.f * o.vibrato.depth, t + (o.vibrato.delay ?? 0) + 0.12);
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(t);
    lfo.stop(end);
  }
  osc.start(t);
  osc.stop(end);
}

export interface BurstOpts {
  /** 衰减到 −60 dB 的时长 */
  dur: number;
  /** 强度：滤波后的噪声 RMS 约为它的一半 */
  gain: number;
  /** 起音时长，默认 2 ms */
  a?: number;
  filter?: BiquadFilterType;
  f?: number;
  /** 给了就做指数扫频 */
  f1?: number;
  q?: number;
  /** 过载量 */
  drive?: number;
  flutter?: { rate: number; depth: number };
}

/**
 * 一段带滤波扫频的噪声。
 * 窄带滤波会把白噪声削掉很多，所以按等效噪声带宽补偿，gain 才和实际响度对得上。
 */
export function burst(ctx: BaseAudioContext, out: AudioNode, t: number, o: BurstOpts): void {
  const a = o.a ?? 0.002;
  const end = t + a + o.dur + 0.03;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = true;

  let node: AudioNode = src;
  let norm = 1;
  if (o.filter) {
    const f0 = o.f ?? 1000;
    const f1 = o.f1 ?? f0;
    const q = o.q ?? 0.7;
    const flt = ctx.createBiquadFilter();
    flt.type = o.filter;
    flt.Q.value = q;
    glide(flt.frequency, t, f0, f1, a + o.dur);
    node.connect(flt);
    node = flt;
    norm = noiseNorm(ctx.sampleRate, o.filter, Math.sqrt(f0 * f1), q);
  }
  if (o.drive) {
    const ws = ctx.createWaveShaper();
    ws.curve = driveCurve(o.drive);
    node.connect(ws);
    node = ws;
  }
  const g = ctx.createGain();
  adEnv(g.gain, t, o.gain * norm, a, o.dur);
  node.connect(g);
  addFlutter(ctx, g.gain, t, end, o.gain * norm, o.flutter);
  g.connect(out);

  // 起点由时间决定：不同时刻的噪声互不相关；同一时刻在任何一次渲染里都取同一段（逐样本比对循环接缝才成立）
  const h = Math.sin(t * 12.9898 + 4.1414) * 43758.5453;
  src.start(t, (h - Math.floor(h)) * 1.7);
  src.stop(end);
}

/** 让白噪声（均方根 0.577）滤完后均方根约为 0.5 的补偿系数 */
function noiseNorm(sampleRate: number, type: BiquadFilterType, f: number, q: number): number {
  const nyq = sampleRate / 2;
  let enbw: number;
  if (type === 'bandpass') enbw = (Math.PI / 2) * (f / Math.max(q, 0.1));
  else if (type === 'lowpass') enbw = (Math.PI / 2) * f * Math.max(q, 0.707);
  else if (type === 'highpass') enbw = nyq - f;
  else enbw = nyq;
  return clamp(0.866 / Math.sqrt(clamp(enbw / nyq, 0.0005, 1)), 0.8, 14);
}

function addFlutter(
  ctx: BaseAudioContext,
  param: AudioParam,
  t: number,
  end: number,
  peak: number,
  flutter?: { rate: number; depth: number },
): void {
  if (!flutter) return;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = flutter.rate;
  const lg = ctx.createGain();
  lg.gain.value = peak * flutter.depth;
  lfo.connect(lg).connect(param);
  lfo.start(t);
  lfo.stop(end);
}

/** 带通滤波的音高感铃声：基音 + 两个衰减更快的泛音 */
export function chime(
  ctx: BaseAudioContext,
  out: AudioNode,
  t: number,
  f: number,
  dur: number,
  gain: number,
): void {
  blip(ctx, out, t, { f, dur, gain, a: 0.002 });
  blip(ctx, out, t, { f: f * 2, dur: dur * 0.6, gain: gain * 0.28, a: 0.002 });
  blip(ctx, out, t, { f: f * 3.01, dur: dur * 0.35, gain: gain * 0.12, a: 0.002 });
  blip(ctx, out, t, { type: 'triangle', f: f * 0.5, dur: dur * 0.5, gain: gain * 0.18, a: 0.002 });
}
