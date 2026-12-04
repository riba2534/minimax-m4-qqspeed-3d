/**
 * 总线：master → 软削波 → 输出；音乐、一次性音效、连续音（引擎 / 胎噪 / 氮气）三条独立支路。
 * 音量实时生效；暂停时压低音乐和连续音，并给音乐加一层低通（听感上是「被按了暂停」）。
 */
import { clamp } from './synth';

export interface Volumes {
  master: number;
  music: number;
  sfx: number;
}

export interface Bus {
  /** 一次性音效入口 */
  sfxIn: GainNode;
  /** 连续音入口（引擎、漂移胎噪、氮气），暂停时被压低 */
  contIn: GainNode;
  /** 音乐入口（每首歌自己的淡入淡出在这里之前） */
  musicIn: GainNode;
  setVolumes(v: Volumes): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

/** 软削波：|x| ≤ 0.8 完全线性，超过之后平滑压到 0.98 以内，所以输出永远不会削顶 */
const KNEE = 0.8;
const CEIL = 0.98;
/** 削波曲线定义在 ±2 的输入范围上，前面先乘 0.5 */
const PRE = 0.5;

let clipCurve: Float32Array<ArrayBuffer> | null = null;

function softClipCurve(): Float32Array<ArrayBuffer> {
  if (clipCurve) return clipCurve;
  const n = 4097;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) / PRE;
    const ax = Math.abs(x);
    const y = ax <= KNEE ? ax : KNEE + (CEIL - KNEE) * Math.tanh((ax - KNEE) / (CEIL - KNEE));
    c[i] = x < 0 ? -y : y;
  }
  clipCurve = c;
  return c;
}

export function createBus(
  ctx: BaseAudioContext,
  out: AudioNode = ctx.destination,
  initial: Volumes = { master: 1, music: 1, sfx: 1 },
): Bus {
  const master = ctx.createGain();
  master.gain.value = clamp(initial.master, 0, 1);
  const pre = ctx.createGain();
  pre.gain.value = PRE;
  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  master.connect(pre).connect(clip).connect(out);

  const sfxVol = ctx.createGain();
  sfxVol.gain.value = clamp(initial.sfx, 0, 1);
  sfxVol.connect(master);

  const sfxIn = ctx.createGain();
  sfxIn.connect(sfxVol);

  const contDuck = ctx.createGain();
  contDuck.connect(sfxVol);
  const contIn = ctx.createGain();
  contIn.connect(contDuck);

  const musicVol = ctx.createGain();
  musicVol.gain.value = clamp(initial.music, 0, 1);
  musicVol.connect(master);
  const musicDuck = ctx.createGain();
  musicDuck.connect(musicVol);
  const musicLP = ctx.createBiquadFilter();
  musicLP.type = 'lowpass';
  musicLP.frequency.value = 20000;
  // 低通 / 高通的 Q 单位是 dB，0 dB 就是不起峰
  musicLP.Q.value = 0;
  musicLP.connect(musicDuck);
  const musicIn = ctx.createGain();
  musicIn.connect(musicLP);

  const now = (): number => ctx.currentTime;

  return {
    sfxIn,
    contIn,
    musicIn,
    setVolumes(v: Volumes): void {
      const t = now();
      master.gain.setTargetAtTime(clamp(v.master, 0, 1), t, 0.02);
      musicVol.gain.setTargetAtTime(clamp(v.music, 0, 1), t, 0.02);
      sfxVol.gain.setTargetAtTime(clamp(v.sfx, 0, 1), t, 0.02);
    },
    setPaused(paused: boolean): void {
      const t = now();
      musicDuck.gain.setTargetAtTime(paused ? 0.4 : 1, t, 0.08);
      musicLP.frequency.setTargetAtTime(paused ? 900 : 20000, t, 0.08);
      contDuck.gain.setTargetAtTime(paused ? 0.25 : 1, t, 0.08);
    },
    dispose(): void {
      clip.disconnect();
      master.disconnect();
      sfxVol.disconnect();
      musicVol.disconnect();
    },
  };
}
