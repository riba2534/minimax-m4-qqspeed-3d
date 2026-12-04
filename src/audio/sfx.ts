/**
 * 一次性音效：24 个，全部实时合成，各自的音色靠不同的波形 / 滤波 / 包络组合拉开。
 * 每个音效只是往 out 上挂几个会自己停掉的节点，播完由浏览器回收。
 */
import { blip, burst, chime, clamp } from './synth';
import type { SfxName } from './types';

type Play = (c: BaseAudioContext, o: AudioNode, t: number) => void;

interface SfxDef {
  play: Play;
  /** 离线渲染时长（秒） */
  sec: number;
  /** 响度校准：让同类音效的峰值落在各自该有的档位上 */
  level: number;
}

/** 铜管感的和弦音：锯齿波 + 低八度三角波 */
function brass(c: BaseAudioContext, o: AudioNode, t: number, f: number, dur: number, gain: number): void {
  blip(c, o, t, { type: 'sawtooth', f, dur, gain: gain * 0.45, a: 0.012 });
  blip(c, o, t, { type: 'sawtooth', f: f * 1.006, dur, gain: gain * 0.3, a: 0.012 });
  blip(c, o, t, { type: 'triangle', f: f * 0.5, dur: dur * 0.9, gain: gain * 0.5, a: 0.012 });
}

const SFX: Record<SfxName, SfxDef> = {
  // 倒计时「嘀」：短促、A5
  countdown: {
    sec: 0.6,
    level: 1.0,
    play(c, o, t) {
      blip(c, o, t, { f: 880, dur: 0.17, gain: 0.5, a: 0.002 });
      blip(c, o, t, { type: 'triangle', f: 1760, dur: 0.1, gain: 0.12, a: 0.002 });
      blip(c, o, t, { type: 'square', f: 440, dur: 0.06, gain: 0.05 });
    },
  },
  // 出发「嘀——」：高八度、带和声、拖长尾，尾巴上再带一股上扬的气流
  go: {
    sec: 2.2,
    level: 0.97,
    play(c, o, t) {
      blip(c, o, t, { f: 1760, dur: 1.7, gain: 0.5, a: 0.004 });
      blip(c, o, t, { f: 2640, dur: 1.2, gain: 0.14, a: 0.004 });
      blip(c, o, t, { type: 'triangle', f: 880, dur: 1.4, gain: 0.2, a: 0.004 });
      burst(c, o, t, { dur: 0.5, gain: 0.16, a: 0.01, filter: 'bandpass', f: 1500, f1: 6500, q: 1.2 });
    },
  },
  // 小喷：短、脆、上扬的「咻」
  miniBoost: {
    sec: 0.7,
    level: 1.0,
    play(c, o, t) {
      burst(c, o, t, { dur: 0.24, gain: 0.5, a: 0.004, filter: 'bandpass', f: 1800, f1: 5200, q: 0.9 });
      blip(c, o, t, { type: 'sawtooth', f: 320, f1: 980, dur: 0.16, gain: 0.14 });
      blip(c, o, t, { f: 140, f1: 60, dur: 0.12, gain: 0.35 });
    },
  },
  // 大喷：更长、更低，带一下低频冲击
  bigBoost: {
    sec: 1.0,
    level: 0.77,
    play(c, o, t) {
      burst(c, o, t, { dur: 0.55, gain: 0.55, a: 0.005, filter: 'bandpass', f: 900, f1: 4200, q: 0.8 });
      blip(c, o, t, { type: 'sawtooth', f: 180, f1: 720, dur: 0.36, gain: 0.2, drive: 2 });
      blip(c, o, t, { f: 120, f1: 45, dur: 0.3, gain: 0.6 });
      burst(c, o, t + 0.02, { dur: 0.3, gain: 0.22, filter: 'highpass', f: 5000 });
    },
  },
  // 氮气：先「轰」一声低频，再是长长的喷流和涡轮哨音
  nitro: {
    sec: 2.0,
    level: 0.89,
    play(c, o, t) {
      blip(c, o, t, { f: 95, f1: 38, dur: 0.75, gain: 0.8, a: 0.004 });
      blip(c, o, t, { type: 'sawtooth', f: 110, f1: 520, dur: 0.65, gain: 0.22, drive: 3 });
      burst(c, o, t, { dur: 1.4, gain: 0.5, a: 0.02, filter: 'bandpass', f: 1200, f1: 7000, q: 0.7 });
      burst(c, o, t, { dur: 1.0, gain: 0.2, a: 0.05, filter: 'highpass', f: 6000 });
      blip(c, o, t, { type: 'triangle', f: 2400, f1: 5200, dur: 0.55, gain: 0.06, a: 0.02 });
    },
  },
  // 加速带：电音琶音 + 一道扫频
  pad: {
    sec: 0.9,
    level: 1.8,
    play(c, o, t) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        blip(c, o, t + i * 0.045, { type: 'square', f: notes[i]!, dur: 0.13, gain: 0.14 });
      }
      burst(c, o, t, { dur: 0.45, gain: 0.35, a: 0.01, filter: 'bandpass', f: 700, f1: 5000, q: 1.5 });
      blip(c, o, t, { type: 'sawtooth', f: 110, f1: 440, dur: 0.3, gain: 0.15 });
    },
  },
  // 撞墙：闷响 + 碎裂噪声 + 一点金属
  wall: {
    sec: 0.9,
    level: 0.47,
    play(c, o, t) {
      blip(c, o, t, { f: 85, f1: 38, dur: 0.3, gain: 0.9, a: 0.002 });
      burst(c, o, t, { dur: 0.26, gain: 0.6, a: 0.002, filter: 'lowpass', f: 1800, f1: 250 });
      const metal = [523, 1187, 1873, 2741];
      for (let i = 0; i < metal.length; i++) {
        blip(c, o, t, { type: 'square', f: metal[i]!, dur: 0.1 + i * 0.03, gain: 0.06 });
      }
    },
  },
  // 落地：悬挂的「咚」+ 一小团尘土
  land: {
    sec: 0.8,
    level: 0.68,
    play(c, o, t) {
      blip(c, o, t, { f: 70, f1: 36, dur: 0.32, gain: 0.9, a: 0.003 });
      burst(c, o, t, { dur: 0.18, gain: 0.45, a: 0.003, filter: 'lowpass', f: 600, f1: 120 });
      blip(c, o, t, { type: 'triangle', f: 300, f1: 160, dur: 0.08, gain: 0.2 });
    },
  },
  // 腾空：渐强的上扬气流
  takeoff: {
    sec: 0.9,
    level: 0.9,
    play(c, o, t) {
      burst(c, o, t, { dur: 0.22, gain: 0.4, a: 0.28, filter: 'bandpass', f: 500, f1: 3200, q: 1.2 });
      blip(c, o, t, { f: 220, f1: 880, dur: 0.2, gain: 0.2, a: 0.2 });
    },
  },
  // 过圈：两声上行的提示音
  lap: {
    sec: 1.2,
    level: 0.9,
    play(c, o, t) {
      chime(c, o, t, 1318.5, 0.35, 0.4);
      chime(c, o, t + 0.11, 1760, 0.6, 0.45);
    },
  },
  // 最快圈：四音上行琶音，带闪粉
  bestLap: {
    sec: 1.6,
    level: 0.9,
    play(c, o, t) {
      const notes = [1046.5, 1318.5, 1568, 2093];
      for (let i = 0; i < notes.length; i++) chime(c, o, t + i * 0.07, notes[i]!, 0.5 + i * 0.12, 0.4);
      burst(c, o, t + 0.2, { dur: 0.5, gain: 0.1, a: 0.05, filter: 'highpass', f: 7000 });
    },
  },
  // 完赛：三个上行音接一个长和弦
  finish: {
    sec: 2.2,
    level: 1.04,
    play(c, o, t) {
      brass(c, o, t, 783.99, 0.16, 0.5);
      brass(c, o, t + 0.1, 1046.5, 0.16, 0.5);
      brass(c, o, t + 0.2, 1318.5, 0.16, 0.5);
      for (const f of [1046.5, 1318.5, 1568]) brass(c, o, t + 0.32, f, 1.3, 0.34);
      burst(c, o, t + 0.32, { dur: 0.9, gain: 0.12, filter: 'highpass', f: 6000 });
    },
  },
  // 胜利：大调号角，C–F–G–C
  win: {
    sec: 3.2,
    level: 0.98,
    play(c, o, t) {
      const prog: Array<[number, number[]]> = [
        [0, [523.25, 659.25, 783.99]],
        [0.2, [698.46, 880, 1046.5]],
        [0.4, [783.99, 987.77, 1174.66]],
        [0.62, [1046.5, 1318.5, 1568, 2093]],
      ];
      for (const [dt, fs] of prog) {
        for (const f of fs) brass(c, o, t + dt, f, dt >= 0.6 ? 1.9 : 0.24, 0.26);
      }
      const sparkle = [2093, 2637, 3136, 4186];
      for (let i = 0; i < sparkle.length; i++) chime(c, o, t + 0.8 + i * 0.09, sparkle[i]!, 0.5, 0.14);
      burst(c, o, t + 0.62, { dur: 1.4, gain: 0.12, filter: 'highpass', f: 6000 });
    },
  },
  // 失败：小调下行，音色发闷
  lose: {
    sec: 2.8,
    level: 0.74,
    play(c, o, t) {
      const notes: Array<[number, number, number]> = [
        [0, 880, 0.3],
        [0.22, 698.46, 0.3],
        [0.44, 587.33, 0.3],
        [0.66, 440, 1.4],
      ];
      for (const [dt, f, d] of notes) {
        blip(c, o, t + dt, { type: 'triangle', f, dur: d, gain: 0.5, a: 0.01 });
        blip(c, o, t + dt, { f: f * 0.5, dur: d, gain: 0.3, a: 0.01 });
      }
      for (const f of [146.83, 174.61, 220]) blip(c, o, t + 0.66, { type: 'triangle', f, dur: 1.5, gain: 0.2, a: 0.03 });
    },
  },
  // 捡到道具：清脆的三连音
  itemPickup: {
    sec: 1.0,
    level: 0.91,
    play(c, o, t) {
      const notes = [1318.5, 1661.2, 1975.5];
      for (let i = 0; i < notes.length; i++) {
        chime(c, o, t + i * 0.055, notes[i]!, 0.32 + i * 0.1, 0.36);
        blip(c, o, t + i * 0.055, { type: 'square', f: notes[i]! * 0.5, dur: 0.07, gain: 0.05 });
      }
    },
  },
  // 使用道具：先下坠再弹起，夹一道「嗖」
  itemUse: {
    sec: 1.0,
    level: 1.22,
    play(c, o, t) {
      blip(c, o, t, { type: 'triangle', f: 900, f1: 250, dur: 0.13, gain: 0.3 });
      blip(c, o, t + 0.08, { f: 300, f1: 1500, dur: 0.28, gain: 0.25, a: 0.02 });
      burst(c, o, t, { dur: 0.3, gain: 0.4, a: 0.1, filter: 'bandpass', f: 800, f1: 4500, q: 1.4 });
    },
  },
  // 被击中：爆炸 + 下滑的刺耳蜂鸣
  itemHit: {
    sec: 1.4,
    level: 0.25,
    play(c, o, t) {
      blip(c, o, t, { f: 120, f1: 32, dur: 0.75, gain: 0.9, a: 0.002 });
      burst(c, o, t, { dur: 0.6, gain: 0.6, a: 0.002, filter: 'lowpass', f: 4000, f1: 180, drive: 3 });
      burst(c, o, t + 0.05, { dur: 0.4, gain: 0.3, filter: 'bandpass', f: 2500, f1: 500, q: 1 });
      blip(c, o, t, { type: 'square', f: 420, f1: 70, dur: 0.42, gain: 0.15, drive: 2 });
    },
  },
  // 护盾挡下：金属「铛」，带一点能量低频
  shieldBlock: {
    sec: 1.4,
    level: 0.83,
    play(c, o, t) {
      const partials = [880, 1397, 2217, 3135, 4186];
      for (let i = 0; i < partials.length; i++) {
        blip(c, o, t, { f: partials[i]!, dur: 0.75 - i * 0.1, gain: 0.3 / (1 + i * 0.6), a: 0.001 });
      }
      burst(c, o, t, { dur: 0.15, gain: 0.3, filter: 'bandpass', f: 3000, q: 4 });
      blip(c, o, t, { f: 200, f1: 120, dur: 0.25, gain: 0.4 });
    },
  },
  // 超车：迅速上扬的「嗖」+ 两声上行
  overtake: {
    sec: 0.9,
    level: 1.42,
    play(c, o, t) {
      burst(c, o, t, { dur: 0.24, gain: 0.4, a: 0.04, filter: 'bandpass', f: 600, f1: 3600, q: 2 });
      blip(c, o, t, { type: 'sawtooth', f: 500, f1: 1500, dur: 0.2, gain: 0.1, a: 0.02 });
      chime(c, o, t + 0.05, 783.99, 0.2, 0.26);
      chime(c, o, t + 0.15, 1174.66, 0.4, 0.28);
    },
  },
  // 复位：下滑的「啵——」，落定一声轻响
  reset: {
    sec: 0.9,
    level: 0.72,
    play(c, o, t) {
      blip(c, o, t, { f: 900, f1: 180, dur: 0.36, gain: 0.4 });
      blip(c, o, t, { type: 'triangle', f: 450, f1: 90, dur: 0.36, gain: 0.2 });
      burst(c, o, t, { dur: 0.3, gain: 0.2, filter: 'bandpass', f: 2500, f1: 400, q: 1.5 });
      blip(c, o, t + 0.36, { type: 'square', f: 1200, dur: 0.03, gain: 0.08 });
    },
  },
  // 界面点击：短促的「嗒」
  uiClick: {
    sec: 0.3,
    level: 1.0,
    play(c, o, t) {
      blip(c, o, t, { f: 1500, dur: 0.06, gain: 0.32, a: 0.001 });
      blip(c, o, t, { type: 'square', f: 750, dur: 0.02, gain: 0.07, a: 0.001 });
      burst(c, o, t, { dur: 0.015, gain: 0.12, a: 0.001, filter: 'highpass', f: 4000 });
    },
  },
  // 界面返回：两级下行
  uiBack: {
    sec: 0.4,
    level: 1.18,
    play(c, o, t) {
      blip(c, o, t, { f: 880, f1: 660, dur: 0.09, gain: 0.3, a: 0.002 });
      blip(c, o, t + 0.06, { f: 587.33, dur: 0.12, gain: 0.26, a: 0.002 });
    },
  },
  // 界面悬停：很轻的一声
  uiHover: {
    sec: 0.2,
    level: 1.0,
    play(c, o, t) {
      blip(c, o, t, { f: 2100, dur: 0.035, gain: 0.14, a: 0.001 });
      blip(c, o, t, { f: 3150, dur: 0.02, gain: 0.05, a: 0.001 });
    },
  },
  // 开始：上扬气流 + 大三和弦
  uiStart: {
    sec: 1.6,
    level: 0.78,
    play(c, o, t) {
      burst(c, o, t, { dur: 0.3, gain: 0.4, a: 0.14, filter: 'bandpass', f: 400, f1: 5000, q: 1.2 });
      blip(c, o, t, { f: 200, f1: 1200, dur: 0.3, gain: 0.14, a: 0.1 });
      for (const f of [523.25, 659.25, 783.99, 1046.5]) {
        brass(c, o, t + 0.14, f, 0.9, 0.22);
        chime(c, o, t + 0.14, f * 2, 0.6, 0.1);
      }
    },
  },
};

/** 全部音效名（给开发页和测试用） */
export const SFX_NAMES = Object.keys(SFX) as SfxName[];

export function sfxSeconds(name: SfxName): number {
  return SFX[name].sec;
}

export function playSfx(
  ctx: BaseAudioContext,
  out: AudioNode,
  name: SfxName,
  t: number,
  opts?: { volume?: number; pan?: number },
): void {
  const def = SFX[name];
  if (!def) return;
  const vol = clamp(opts?.volume ?? 1, 0, 1.5) * def.level;
  if (vol <= 0) return;
  const pan = opts?.pan ?? 0;
  if (vol === 1 && pan === 0) {
    def.play(ctx, out, t);
    return;
  }
  const g = ctx.createGain();
  g.gain.value = vol;
  if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    g.connect(p).connect(out);
  } else {
    g.connect(out);
  }
  def.play(ctx, g, t);
}
