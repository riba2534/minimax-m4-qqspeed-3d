/**
 * 连续音：引擎、漂移胎噪、氮气喷射。
 * 三个声部都在创建时把节点一次搭好，之后每帧只改 AudioParam 的目标值，不新建节点。
 * update / set 的第二个参数是生效时刻：实时播放传 currentTime，离线渲染传未来的时刻。
 */
import type { EngineParams } from './types';
import { burst, clamp, mulberry32, noiseBuffer } from './synth';

/** 转速 1.0 时一个工作循环的频率（Hz）；点火频率是它的 4 倍 */
const F_MAX = 62;
/** 转速每降 1.0，音高降 1.8 个八度 */
const OCTAVES = 1.8;
/** 引擎整体响度（进总线之前） */
const ENGINE_LEVEL = 0.42;
const DRIFT_LEVEL = 0.34;
const NITRO_LEVEL = 0.3;

/**
 * 变速箱：各挡的最高车速（speed01）和转速范围。
 * 每个挡位里转速从 lo 爬到 hi，换挡时回落到下一挡的 lo；挡位越高，lo / hi 都略高一点，
 * 所以音高整体随车速往上走，同时每次换挡都有明显的回落。第 6 挡没有上限，氮气 / 小喷的超速都落在它里面。
 */
const GEARS = [
  { top: 0.15, lo: 0.5, hi: 0.9 },
  { top: 0.28, lo: 0.55, hi: 0.93 },
  { top: 0.43, lo: 0.6, hi: 0.96 },
  { top: 0.6, lo: 0.64, hi: 0.99 },
  { top: 0.8, lo: 0.68, hi: 1.02 },
  { top: 1.02, lo: 0.72, hi: 1.05 },
];
export const GEAR_TOP = GEARS.map((g) => g.top);
/** 原地怠速的转速 */
const IDLE = 0.12;
/** 起步时油门踩到底的最低转速 */
const LAUNCH = 0.42;
/** 腾空时高通切在点火频率附近：车底没有负载，引擎声只剩「空壳」 */
const AIR_HP = 380;
/** 转速上限：第 6 挡一路拉上去也不超过它 */
const RPM_MAX = 1.4;

/** 车速 → 目标转速（不含油门修正） */
export function rpmFor(speed01: number, gear: number): number {
  const g = GEARS[gear]!;
  if (gear === 0) return IDLE + (g.hi - IDLE) * (speed01 / g.top);
  const prev = GEARS[gear - 1]!.top;
  return clamp(g.lo + ((g.hi - g.lo) * (speed01 - prev)) / (g.top - prev), 0, RPM_MAX);
}

/** 转速 → 点火频率（Hz）：每个工作循环 4 次点火 */
export function firingHz(rpm: number): number {
  return F_MAX * 4 * 2 ** ((rpm - 1) * OCTAVES);
}

/**
 * 引擎波形：一个工作循环 = 4 次点火，所以 4 的倍数次谐波最强；
 * 偶数次谐波（曲轴每转一圈）弱一些，奇数次谐波（各缸点火不均匀）再弱一些，让声音带点「突突」的颗粒感。
 * 点火谐波用正弦相位（脉冲感），其余用固定种子打乱相位（降低峰值、更有噪声感）。
 */
function engineWave(ctx: BaseAudioContext): PeriodicWave {
  const n = 64;
  const re = new Float32Array(n + 1);
  const im = new Float32Array(n + 1);
  const rnd = mulberry32(77);
  for (let k = 1; k <= n; k++) {
    const order = k % 4 === 0 ? 1 : k % 2 === 0 ? 0.34 : 0.16;
    const amp = order / Math.pow(k, 0.8);
    const phi = k % 4 === 0 ? 0 : rnd() * Math.PI * 2;
    re[k] = amp * Math.cos(phi);
    im[k] = amp * Math.sin(phi);
  }
  return ctx.createPeriodicWave(re, im);
}

/** 点火脉冲：各次谐波同相，叠成很窄的尖峰，用来给排气噪声做幅度调制 */
function pulseWave(ctx: BaseAudioContext): PeriodicWave {
  const n = 32;
  const re = new Float32Array(n + 1);
  const im = new Float32Array(n + 1);
  for (let k = 1; k <= n; k++) re[k] = 1 / n;
  return ctx.createPeriodicWave(re, im);
}

/** 只在目标值变了的时候才写 AudioParam，免得每帧都往时间线上塞事件 */
class Smooth {
  private last: number[] = [];
  constructor(private params: AudioParam[]) {
    this.last = params.map((p) => p.value);
  }
  set(i: number, v: number, t: number, tc: number): void {
    const cur = this.last[i]!;
    if (Math.abs(v - cur) <= 1e-3 * Math.max(1, Math.abs(v))) return;
    this.last[i] = v;
    this.params[i]!.setTargetAtTime(v, t, tc);
  }
}

function startAll(nodes: AudioScheduledSourceNode[], t = 0): void {
  for (const n of nodes) n.start(t);
}

export class EngineVoice {
  /** 当前挡位（0 起） */
  gear = 0;
  /** 平滑后的转速，1.0 = 红线 */
  rpm = 0.12;

  private oscA: OscillatorNode;
  private oscB: OscillatorNode;
  private firing: OscillatorNode;
  private rasp: OscillatorNode;
  private pulse: OscillatorNode;
  private whine: OscillatorNode;
  private noise: AudioBufferSourceNode;
  private body: BiquadFilterNode;
  private air: BiquadFilterNode;
  private brightGain: GainNode;
  private exhaust: BiquadFilterNode;
  private raspGain: GainNode;
  private exhaustGain: GainNode;
  private whineGain: GainNode;
  private out: GainNode;
  private sm: Smooth;
  private sources: AudioScheduledSourceNode[];
  private lastT = -1;
  private shiftAt = -10;
  private started = false;

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
  ) {
    const wave = engineWave(ctx);
    this.oscA = ctx.createOscillator();
    this.oscA.setPeriodicWave(wave);
    this.oscB = ctx.createOscillator();
    this.oscB.setPeriodicWave(wave);
    this.oscB.detune.value = 5;
    this.firing = ctx.createOscillator();
    this.firing.type = 'triangle';
    this.rasp = ctx.createOscillator();
    this.rasp.type = 'sawtooth';
    this.pulse = ctx.createOscillator();
    this.pulse.setPeriodicWave(pulseWave(ctx));
    this.whine = ctx.createOscillator();
    this.whine.type = 'triangle';

    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    this.oscA.connect(mix);
    this.oscB.connect(mix);

    const firingGain = ctx.createGain();
    firingGain.gain.value = 0.3;
    this.firing.connect(firingGain);

    this.raspGain = ctx.createGain();
    this.raspGain.gain.value = 0.05;
    this.rasp.connect(this.raspGain);

    // 排气噪声：白噪声被点火脉冲调幅，再过带通
    this.noise = ctx.createBufferSource();
    this.noise.buffer = noiseBuffer(ctx);
    this.noise.loop = true;
    const exhaustAmp = ctx.createGain();
    exhaustAmp.gain.value = 0.45;
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.55;
    this.pulse.connect(pulseDepth).connect(exhaustAmp.gain);
    this.exhaust = ctx.createBiquadFilter();
    this.exhaust.type = 'bandpass';
    this.exhaust.Q.value = 0.8;
    this.exhaustGain = ctx.createGain();
    this.exhaustGain.gain.value = 0.1;
    this.noise.connect(exhaustAmp).connect(this.exhaust).connect(this.exhaustGain);

    // 车身：低通决定音色明暗；腾空时高通切掉低频，听起来「发空」
    this.body = ctx.createBiquadFilter();
    this.body.type = 'lowpass';
    this.body.Q.value = 0.9;
    this.air = ctx.createBiquadFilter();
    this.air.type = 'highpass';
    this.air.Q.value = 0.7;
    this.air.frequency.value = 25;
    mix.connect(this.body);
    firingGain.connect(this.body);
    this.raspGain.connect(this.body);
    this.exhaustGain.connect(this.body);
    this.body.connect(this.air);

    // 涡轮哨音：只在加速时出现
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.air);

    // 加速时把 1.4 kHz 以上的部分再叠一层：音色明显变亮、变尖
    const bright = ctx.createBiquadFilter();
    bright.type = 'highpass';
    bright.frequency.value = 1400;
    this.brightGain = ctx.createGain();
    this.brightGain.gain.value = 0;
    this.body.connect(bright).connect(this.brightGain).connect(this.air);

    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.air.connect(this.out).connect(dest);

    this.sources = [this.oscA, this.oscB, this.firing, this.rasp, this.pulse, this.whine, this.noise];
    startAll(this.sources);

    this.sm = new Smooth([
      this.oscA.frequency,
      this.oscB.frequency,
      this.firing.frequency,
      this.rasp.frequency,
      this.pulse.frequency,
      this.whine.frequency,
      this.body.frequency,
      this.air.frequency,
      this.exhaust.frequency,
      this.raspGain.gain,
      this.exhaustGain.gain,
      this.whineGain.gain,
      this.out.gain,
      this.brightGain.gain,
    ]);
  }

  /** 每帧调用：p 是当前状态，t 是生效时刻 */
  update(p: EngineParams, t: number): void {
    const s = clamp(p.speed01, 0, 1.6);
    const dt = this.lastT < 0 ? 0 : clamp(t - this.lastT, 0, 0.1);
    this.lastT = t;

    // 挡位：升挡看当前挡的极速；降挡留 2% 回差，免得在边界上来回跳
    let gear = this.gear;
    while (gear < GEAR_TOP.length - 1 && s > GEAR_TOP[gear]! + 0.004) gear++;
    while (gear > 0 && s < GEAR_TOP[gear - 1]! - 0.02) gear--;
    if (gear !== this.gear) {
      const up = gear > this.gear;
      this.gear = gear;
      this.shiftAt = t;
      if (up && p.active && p.throttle) {
        // 升挡时排气管「噗」的一声
        burst(this.ctx, this.out, t, { dur: 0.06, gain: 0.3, filter: 'bandpass', f: 650, q: 1.1 });
      }
    }

    let target = rpmFor(s, gear);
    // 起步：踩着油门时离合器打滑，转速先顶在一个不低的值上，再随车速爬升
    if (p.throttle && gear === 0) target = Math.max(target, LAUNCH);
    // 松油门：转速略降
    if (!p.throttle) target -= 0.06;

    if (!this.started) {
      this.rpm = target;
      this.started = true;
    } else {
      // 升转慢一点、降转快一点：换挡后的回落要干脆
      const tau = target > this.rpm ? 0.09 : 0.05;
      this.rpm += (target - this.rpm) * (1 - Math.exp(-dt / tau));
    }

    const rpm = this.rpm;
    const load = p.throttle ? 1 : 0.45;
    const f = F_MAX * 2 ** ((rpm - 1) * OCTAVES);
    const fire = f * 4;

    // 换挡瞬间收一下油：先掉到一半，100 ms 内回来
    const since = t - this.shiftAt;
    const cut = since < 0.1 ? 0.5 + 0.5 * Math.max(0, since) : 1;

    let gain = (0.5 + 0.5 * clamp(rpm, 0, 1.2)) * (0.25 + 0.75 * load) * cut;
    // 油门决定音色：踩着是亮、糙的，拉起油门只剩低沉的闷响
    let cutoff = 320 + 3600 * Math.pow(clamp(rpm, 0, 1.3), 1.4) * Math.pow(load, 1.5);
    if (p.boosting) {
      gain += 0.25;
      cutoff += 2400;
    }
    if (p.airborne) {
      gain *= 0.8;
      cutoff *= 0.75;
    }

    const tc = 0.025;
    this.sm.set(0, f, t, tc);
    this.sm.set(1, f, t, tc);
    this.sm.set(2, fire, t, tc);
    this.sm.set(3, fire, t, tc);
    this.sm.set(4, fire, t, tc);
    this.sm.set(5, 700 + 2600 * clamp(s, 0, 1.4), t, 0.05);
    this.sm.set(6, cutoff, t, 0.04);
    this.sm.set(7, p.airborne ? AIR_HP : 25, t, 0.12);
    this.sm.set(8, 500 + 1700 * clamp(rpm, 0, 1.3), t, 0.04);
    this.sm.set(9, p.boosting ? 0.3 : p.throttle ? 0.18 : 0.03, t, 0.05);
    this.sm.set(10, p.boosting ? 0.55 : p.throttle ? 0.4 : 0.1, t, 0.05);
    this.sm.set(11, p.boosting ? 0.035 : 0, t, 0.15);
    this.sm.set(12, p.active ? gain * ENGINE_LEVEL : 0, t, p.active ? 0.05 : 0.2);
    this.sm.set(13, p.boosting ? 0.8 : 0, t, 0.08);
  }

  dispose(): void {
    for (const n of this.sources) {
      try {
        n.stop();
      } catch {
        // 已经停了
      }
    }
    this.out.disconnect();
  }
}

/** 漂移胎噪：宽带的摩擦声 + 一条窄带的尖叫，尖叫带 30 Hz 左右的抖动（胎面打滑的颗粒感） */
export class DriftVoice {
  private sources: AudioScheduledSourceNode[] = [];
  private out: GainNode;
  private rub: BiquadFilterNode;
  private squeal: BiquadFilterNode;
  private chatter: OscillatorNode;
  private sm: Smooth;

  constructor(ctx: BaseAudioContext, dest: AudioNode) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx);
    noise.loop = true;

    this.rub = ctx.createBiquadFilter();
    this.rub.type = 'bandpass';
    this.rub.Q.value = 1.1;
    const rubGain = ctx.createGain();
    rubGain.gain.value = 0.9;
    noise.connect(this.rub).connect(rubGain);

    this.squeal = ctx.createBiquadFilter();
    this.squeal.type = 'bandpass';
    this.squeal.Q.value = 7;
    const squealGain = ctx.createGain();
    squealGain.gain.value = 2.2;
    noise.connect(this.squeal).connect(squealGain);

    this.chatter = ctx.createOscillator();
    this.chatter.frequency.value = 26;
    const chatterDepth = ctx.createGain();
    chatterDepth.gain.value = 0.9;
    this.chatter.connect(chatterDepth).connect(squealGain.gain);

    this.out = ctx.createGain();
    this.out.gain.value = 0;
    rubGain.connect(this.out);
    squealGain.connect(this.out);
    this.out.connect(dest);

    this.sources = [noise, this.chatter];
    startAll(this.sources);
    this.sm = new Smooth([this.out.gain, this.rub.frequency, this.squeal.frequency, this.chatter.frequency]);
  }

  /** intensity 0..1 */
  set(intensity: number, t: number): void {
    const i = clamp(intensity, 0, 1);
    this.sm.set(0, i * DRIFT_LEVEL, t, i > 0 ? 0.04 : 0.09);
    this.sm.set(1, 700 + 900 * i, t, 0.05);
    this.sm.set(2, 1500 + 1100 * i, t, 0.05);
    this.sm.set(3, 22 + 20 * i, t, 0.05);
  }

  dispose(): void {
    for (const n of this.sources) {
      try {
        n.stop();
      } catch {
        // 已经停了
      }
    }
    this.out.disconnect();
  }
}

/** 氮气喷射：高频嘶声 + 中频轰鸣 + 低频震动，外加一点涡轮哨音 */
export class NitroVoice {
  private sources: AudioScheduledSourceNode[] = [];
  private out: GainNode;
  private sm: Smooth;

  constructor(ctx: BaseAudioContext, dest: AudioNode) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx);
    noise.loop = true;

    const hiss = ctx.createBiquadFilter();
    hiss.type = 'highpass';
    hiss.frequency.value = 2400;
    const hissGain = ctx.createGain();
    hissGain.gain.value = 0.5;
    noise.connect(hiss).connect(hissGain);

    const roar = ctx.createBiquadFilter();
    roar.type = 'bandpass';
    roar.frequency.value = 620;
    roar.Q.value = 0.7;
    const roarGain = ctx.createGain();
    roarGain.gain.value = 0.75;
    noise.connect(roar).connect(roarGain);

    const rumble = ctx.createBiquadFilter();
    rumble.type = 'lowpass';
    rumble.frequency.value = 150;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.9;
    noise.connect(rumble).connect(rumbleGain);

    // 轰鸣带一点抖动，像气流不稳
    const flutter = ctx.createOscillator();
    flutter.frequency.value = 13;
    const flutterDepth = ctx.createGain();
    flutterDepth.gain.value = 0.3;
    flutter.connect(flutterDepth).connect(roarGain.gain);

    const toneA = ctx.createOscillator();
    toneA.type = 'sawtooth';
    toneA.frequency.value = 1900;
    const toneB = ctx.createOscillator();
    toneB.type = 'sawtooth';
    toneB.frequency.value = 1911;
    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'bandpass';
    toneFilter.frequency.value = 1900;
    toneFilter.Q.value = 5;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.09;
    toneA.connect(toneFilter);
    toneB.connect(toneFilter);
    toneFilter.connect(toneGain);

    this.out = ctx.createGain();
    this.out.gain.value = 0;
    hissGain.connect(this.out);
    roarGain.connect(this.out);
    rumbleGain.connect(this.out);
    toneGain.connect(this.out);
    this.out.connect(dest);

    this.sources = [noise, flutter, toneA, toneB];
    startAll(this.sources);
    this.sm = new Smooth([this.out.gain]);
  }

  set(on: boolean, t: number): void {
    this.sm.set(0, on ? NITRO_LEVEL : 0, t, on ? 0.07 : 0.2);
  }

  dispose(): void {
    for (const n of this.sources) {
      try {
        n.stop();
      } catch {
        // 已经停了
      }
    }
    this.out.disconnect();
  }
}
