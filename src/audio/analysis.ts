/**
 * 离线渲染结果的分析：峰值、RMS、是否削波、过零率、主频、频谱重心、音高轨迹、WAV 导出。
 * 只给开发页（dev/audio.html）和自测用，游戏本体不会打包进来。
 */

export interface Stats {
  peak: number;
  rms: number;
  /** 峰值 ≥ 0.999 视为削波 */
  clipped: boolean;
}

/** 区间 [from, to) 秒内的峰值 / RMS（左右声道取较大者） */
export function stats(buf: AudioBuffer, from = 0, to = buf.duration): Stats {
  const a = Math.max(0, Math.floor(from * buf.sampleRate));
  const b = Math.min(buf.length, Math.floor(to * buf.sampleRate));
  let peak = 0;
  let sum = 0;
  let n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = a; i < b; i++) {
      const v = d[i]!;
      const av = v < 0 ? -v : v;
      if (av > peak) peak = av;
      sum += v * v;
      n++;
    }
  }
  return { peak, rms: n > 0 ? Math.sqrt(sum / n) : 0, clipped: peak >= 0.999 };
}

/** 信号最后一次高于阈值的时刻（秒）：用来确认音效尾巴没被截断 */
export function audibleEnd(buf: AudioBuffer, threshold = 0.002): number {
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = buf.length - 1; i >= 0; i--) {
      if (Math.abs(d[i]!) > threshold) return (i + 1) / buf.sampleRate;
    }
  }
  return 0;
}

function mono(buf: AudioBuffer, from: number, to: number): Float32Array {
  const a = Math.max(0, Math.floor(from * buf.sampleRate));
  const b = Math.min(buf.length, Math.floor(to * buf.sampleRate));
  const out = new Float32Array(b - a);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = a; i < b; i++) out[i - a]! += d[i]! / buf.numberOfChannels;
  }
  return out;
}

/** 每秒过零次数 */
export function zeroCrossRate(buf: AudioBuffer, from = 0, to = buf.duration): number {
  const x = mono(buf, from, to);
  let n = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1]! < 0 !== x[i]! < 0) n++;
  }
  return x.length > 1 ? (n / (x.length - 1)) * buf.sampleRate : 0;
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * cr - im[b]! * ci;
        const xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export interface Spectrum {
  /** 每个频点的幅度 */
  mag: Float64Array;
  /** 频点间隔（Hz） */
  hz: number;
}

/** 加汉宁窗的幅度谱（补零到 2 的幂） */
export function spectrum(x: Float32Array, sampleRate: number): Spectrum {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
  fft(re, im);
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i]!, im[i]!);
  return { mag, hz: sampleRate / n };
}

function peakOf(s: Spectrum, fmin: number, fmax: number): { f: number; amp: number } {
  const lo = Math.max(1, Math.ceil(fmin / s.hz));
  const hi = Math.min(s.mag.length - 2, Math.floor(fmax / s.hz));
  let best = lo;
  for (let i = lo; i <= hi; i++) if (s.mag[i]! > s.mag[best]!) best = i;
  // 抛物线插值，把频率定得更准
  const a = Math.log(s.mag[best - 1]! + 1e-12);
  const b = Math.log(s.mag[best]! + 1e-12);
  const c = Math.log(s.mag[best + 1]! + 1e-12);
  const d = a - 2 * b + c;
  const off = d !== 0 ? (0.5 * (a - c)) / d : 0;
  return { f: (best + off) * s.hz, amp: s.mag[best]! };
}

/** 区间内幅度最大的频率分量（Hz） */
export function dominantFreq(buf: AudioBuffer, from = 0, to = buf.duration, fmin = 40, fmax = 5000): number {
  return peakOf(spectrum(mono(buf, from, to), buf.sampleRate), fmin, fmax).f;
}

/** 频率高于 f 的能量占比（0..1）：音色明暗的度量 */
export function highRatio(buf: AudioBuffer, f: number, from = 0, to = buf.duration): number {
  const s = spectrum(mono(buf, from, to), buf.sampleRate);
  let hi = 0;
  let all = 0;
  for (let i = 1; i < s.mag.length; i++) {
    const p = s.mag[i]! * s.mag[i]!;
    all += p;
    if (i * s.hz >= f) hi += p;
  }
  return all > 0 ? hi / all : 0;
}

/** 频谱重心（Hz）：音色明暗的粗略度量 */
export function centroid(buf: AudioBuffer, from = 0, to = buf.duration): number {
  const s = spectrum(mono(buf, from, to), buf.sampleRate);
  let num = 0;
  let den = 0;
  for (let i = 1; i < s.mag.length; i++) {
    const p = s.mag[i]! * s.mag[i]!;
    num += p * i * s.hz;
    den += p;
  }
  return den > 0 ? num / den : 0;
}

export interface PitchPoint {
  t: number;
  f: number;
  rms: number;
}

/** 沿时间逐窗取主频：看引擎音高怎么走 */
export function pitchTrack(
  buf: AudioBuffer,
  win = 0.093,
  hop = 0.046,
  fmin = 60,
  fmax = 1500,
): PitchPoint[] {
  const out: PitchPoint[] = [];
  for (let t = 0; t + win <= buf.duration; t += hop) {
    const x = mono(buf, t, t + win);
    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += x[i]! * x[i]!;
    out.push({ t: t + win / 2, f: peakOf(spectrum(x, buf.sampleRate), fmin, fmax).f, rms: Math.sqrt(sum / x.length) });
  }
  return out;
}

/** 16 位 PCM 的 WAV 文件 */
export function encodeWav(buf: AudioBuffer): Blob {
  const ch = buf.numberOfChannels;
  const n = buf.length;
  const bytes = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const text = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) bytes.setUint8(o + i, s.charCodeAt(i));
  };
  text(0, 'RIFF');
  bytes.setUint32(4, 36 + n * ch * 2, true);
  text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, ch, true);
  bytes.setUint32(24, buf.sampleRate, true);
  bytes.setUint32(28, buf.sampleRate * ch * 2, true);
  bytes.setUint16(32, ch * 2, true);
  bytes.setUint16(34, 16, true);
  text(36, 'data');
  bytes.setUint32(40, n * ch * 2, true);
  const data: Float32Array[] = [];
  for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c]![i]!));
      bytes.setInt16(o, Math.round(v * 32767), true);
      o += 2;
    }
  }
  return new Blob([bytes.buffer], { type: 'audio/wav' });
}
