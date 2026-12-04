/**
 * 步进音序器：把 songs.ts 里的编曲编译成「每一步要弹什么」，再按时间提前调度。
 * 实时播放靠定时器往前看一小段时间（lookahead），离线渲染直接按步区间调度，两边走同一个 scheduleStep。
 */
import {
  arp,
  bass,
  clap,
  crash,
  createMusicBus,
  hat,
  kick,
  lead,
  pad,
  riser,
  snare,
  stab,
  type MusicBus,
} from './instruments';
import { SONGS, type Section, type SongDef } from './songs';
import type { MusicId } from './types';

const STEPS = 16;

/** 音符种类 */
export const EV = {
  KICK: 0,
  SNARE: 1,
  CLAP: 2,
  HAT: 3,
  OPEN: 4,
  CRASH: 5,
  RISER: 6,
  BASS: 7,
  STAB: 8,
  PAD: 9,
  LEAD: 10,
  ARP: 11,
} as const;

export interface Note {
  k: number;
  /** MIDI 音高（鼓除外） */
  n: number;
  /** 时值（步） */
  len: number;
  vel: number;
}

export interface CompiledSong {
  def: SongDef;
  /** 一个十六分音符的秒数 */
  stepDur: number;
  /** 循环总步数 */
  steps: number;
  loopSec: number;
  /** 每一步要触发的音符 */
  events: Note[][];
}

const PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

interface Chord {
  root: number;
  third: number;
}

function parseChord(name: string): Chord {
  const m = /^([A-G])([#b]?)(.*)$/.exec(name);
  if (!m) throw new Error(`看不懂的和弦：${name}`);
  const root = (PITCH[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return { root, third: m[3]!.startsWith('m') ? 3 : 4 };
}

/** 贝斯：C2–B2 */
function bassNote(c: Chord): number {
  return 36 + c.root;
}

/** 和弦切分：根音落在 E3–D#4 之间，三音、五音往上叠 */
function stabNotes(c: Chord): number[] {
  const r = c.root >= 4 ? 48 + c.root : 60 + c.root;
  return [r, r + c.third, r + 7];
}

function padNotes(c: Chord): number[] {
  const s = stabNotes(c);
  return [s[0]!, s[1]!, s[2]!, s[0]! + 12];
}

/** 琶音：C5–B5 起 */
function arpNotes(c: Chord): number[] {
  const r = 72 + c.root;
  return [r, r + c.third, r + 7, r + 12, r + 12 + c.third, r + 19];
}

function parseNote(name: string): number {
  const m = /^([A-G])([#b]?)(\d)$/.exec(name);
  if (!m) throw new Error(`看不懂的音名：${name}`);
  return 12 * (Number(m[3]) + 1) + PITCH[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

/** 一小节旋律 → [起始步, 音高, 步数][]；步数不对就报错，免得写错谱子悄悄少半拍 */
function parseLeadBar(text: string, title: string, bar: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  let pos = 0;
  for (const tok of text.trim().split(/\s+/)) {
    const [name, lenText] = tok.split(':');
    const len = lenText ? Number(lenText) : 1;
    if (!name || !Number.isInteger(len) || len <= 0) throw new Error(`「${title}」第 ${bar + 1} 小节有写错的音符：${tok}`);
    if (name !== '-') out.push([pos, parseNote(name), len]);
    pos += len;
  }
  if (pos !== STEPS) throw new Error(`「${title}」第 ${bar + 1} 小节是 ${pos} 步，应为 ${STEPS} 步`);
  return out;
}

/**
 * 节奏模板字段和它们的中文名。
 * 用映射类型从 Section 推出来：以后 Section 加了新的模板字段，这里不补上就会类型报错，断言不会漏掉。
 */
type TemplateKey = Exclude<
  NonNullable<{ [K in keyof Section]: NonNullable<Section[K]> extends string ? K : never }[keyof Section]>,
  'lead'
>;
const TEMPLATE_NAMES: Record<TemplateKey, string> = {
  kick: '底鼓',
  snare: '小军鼓',
  clap: '拍手',
  hat: '踩镲',
  open: '开镲',
  bass: '贝斯',
  stab: '和弦',
};

export function compileSong(def: SongDef): CompiledSong {
  const bars = def.chords.length;
  const steps = bars * STEPS;
  const events: Note[][] = Array.from({ length: steps }, () => []);
  const put = (bar: number, step: number, n: Note): void => {
    events[bar * STEPS + step]!.push(n);
  };
  const sectionOf = (bar: number): Section | undefined =>
    def.sections.find((s) => bar >= s.bars[0] && bar < s.bars[1]);

  // 段落必须首尾相接地铺满整首歌：漏掉一段的话，那一段会被悄悄丢掉
  let covered = 0;
  for (const sec of def.sections) {
    if (sec.bars[0] !== covered) throw new Error(`「${def.title}」第 ${sec.bars[0] + 1} 段和上一段没有接上`);
    covered = sec.bars[1];
    // 节奏模板按下标 0..15 读：短了会被当成休止悄悄吞掉，长了永远读不到，所以长度不对就直接报错
    for (const key of Object.keys(TEMPLATE_NAMES) as TemplateKey[]) {
      const tpl = sec[key];
      if (tpl !== undefined && tpl.length !== STEPS) {
        throw new Error(`「${def.title}」第 ${sec.bars[0] + 1} 段的${TEMPLATE_NAMES[key]}模板是 ${tpl.length} 个字符，应为 ${STEPS} 个`);
      }
    }
  }
  if (covered !== bars) throw new Error(`「${def.title}」段落共 ${covered} 小节，和弦只有 ${bars} 小节`);

  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    if (!sec) throw new Error(`「${def.title}」第 ${bar + 1} 小节不属于任何段落`);
    const chord = parseChord(def.chords[bar]!);
    const fill = sec.fill === true && bar === sec.bars[1] - 1;
    const leadBars = sec.lead ? sec.lead.split('|') : [];
    if (leadBars.length !== sec.bars[1] - sec.bars[0]) {
      throw new Error(`「${def.title}」第 ${sec.bars[0] + 1} 段的主旋律有 ${leadBars.length} 小节，应为 ${sec.bars[1] - sec.bars[0]}`);
    }

    const hits = (pattern: string | undefined, k: number, vel = 1): void => {
      if (!pattern) return;
      for (let i = 0; i < STEPS; i++) {
        const ch = pattern[i];
        if (ch === 'x' || ch === 'o') put(bar, i, { k, n: 0, len: 1, vel: vel * (ch === 'x' ? 1 : 0.55) });
      }
    };
    hits(sec.kick, EV.KICK);
    hits(sec.snare, EV.SNARE);
    hits(sec.clap, EV.CLAP);
    hits(sec.hat, EV.HAT, 0.9);
    hits(sec.open, EV.OPEN);
    if (bar === sec.bars[0]) put(bar, 0, { k: EV.CRASH, n: 0, len: 1, vel: 1 });
    if (fill) {
      // 过门：最后一拍的小军鼓滚奏，底鼓补一下，再加一道上扬噪声
      const roll = [0.5, 0.65, 0.8, 1];
      for (let i = 0; i < 4; i++) put(bar, 12 + i, { k: EV.SNARE, n: 0, len: 1, vel: roll[i]! });
      put(bar, 14, { k: EV.KICK, n: 0, len: 1, vel: 0.9 });
      put(bar, 0, { k: EV.RISER, n: 0, len: STEPS, vel: 1 });
    }

    if (sec.bass) {
      let start = -1;
      let off = 0;
      for (let i = 0; i <= STEPS; i++) {
        const ch = i < STEPS ? sec.bass[i] : '-';
        if (start >= 0 && ch !== '.') {
          put(bar, start, { k: EV.BASS, n: bassNote(chord) + off, len: i - start, vel: start % 4 === 0 ? 1 : 0.85 });
          start = -1;
        }
        if (ch === 'r' || ch === 'o' || ch === 'f') {
          start = i;
          off = ch === 'o' ? 12 : ch === 'f' ? 7 : 0;
        }
      }
    }

    if (sec.stab) {
      for (let i = 0; i < STEPS; i++) {
        if (sec.stab[i] !== 'x') continue;
        for (const n of stabNotes(chord)) put(bar, i, { k: EV.STAB, n, len: 1.6, vel: i % 4 === 0 ? 1 : 0.85 });
      }
    }

    if (sec.pad) {
      for (const n of padNotes(chord)) put(bar, 0, { k: EV.PAD, n, len: STEPS, vel: 1 });
    }

    if (sec.arp && sec.arp.length > 0) {
      const tones = arpNotes(chord);
      for (let i = 0; i < STEPS; i++) {
        const n = tones[sec.arp[i % sec.arp.length]! % tones.length]!;
        put(bar, i, { k: EV.ARP, n, len: 1, vel: i % 4 === 0 ? 1 : 0.72 });
      }
    }

    const leadBar = leadBars[bar - sec.bars[0]];
    if (leadBar !== undefined) {
      for (const [step, n, len] of parseLeadBar(leadBar, def.title, bar)) {
        put(bar, step, { k: EV.LEAD, n, len, vel: 1 });
      }
    }
  }

  const stepDur = 60 / def.bpm / 4;
  return { def, stepDur, steps, loopSec: steps * stepDur, events };
}

const cache = new Map<MusicId, CompiledSong>();

export function getSong(id: MusicId): CompiledSong {
  let song = cache.get(id);
  if (!song) {
    song = compileSong(SONGS[id]);
    cache.set(id, song);
  }
  return song;
}

/** 整首歌进总线之前的总电平（按离线报告校准：满音量时峰值约 0.8） */
const MUSIC_LEVEL = 0.7;
const FADE = 0.3;
/** 定时器间隔和往前看的时长：定时器被节流到 1 秒（标签页在后台）时看远一点 */
const TICK_MS = 25;
const LOOKAHEAD = 0.16;
const LOOKAHEAD_HIDDEN = 1.6;

export class MusicPlayer {
  readonly song: CompiledSong;
  private bus: MusicBus;
  private gain: GainNode;
  private step = 0;
  private nextTime = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private ctx: BaseAudioContext,
    dest: AudioNode,
    song: CompiledSong,
  ) {
    this.song = song;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(dest);
    this.bus = createMusicBus(ctx, this.gain, song.def.bpm);
  }

  /** 按顺序调度 [from, to) 步，第一步在 when 时刻。离线渲染直接调它 */
  schedule(from: number, to: number, when: number): void {
    for (let i = from; i < to; i++) this.scheduleStep(i, when + (i - from) * this.song.stepDur);
  }

  scheduleStep(step: number, t: number): void {
    const evs = this.song.events[step % this.song.steps]!;
    for (const e of evs) this.play(e, t);
  }

  /** 淡入到正常电平。离线渲染时在调度之前调用（fade = 0 即一开始就是满电平） */
  fadeIn(when: number, fade = FADE): void {
    const g = this.gain.gain;
    g.setValueAtTime(0, when);
    g.linearRampToValueAtTime(MUSIC_LEVEL, when + fade);
  }

  /** 实时播放：从 when 开始，定时器驱动 */
  start(when: number, fade = FADE): void {
    this.fadeIn(when, fade);
    this.nextTime = when;
    this.timer = setInterval(this.tick, TICK_MS);
    this.tick();
  }

  /** 淡出后停止调度并释放节点 */
  stop(fade = FADE): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stopTimer !== null) return;
    const t = this.ctx.currentTime;
    const g = this.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + fade);
    this.stopTimer = setTimeout(() => this.dispose(), fade * 1000 + 600);
  }

  dispose(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    this.gain.disconnect();
    this.bus.dispose();
  }

  private tick = (): void => {
    // 上下文没在跑（还没解锁、被系统打断）时时间不走，不用调度
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const ahead = typeof document !== 'undefined' && document.hidden ? LOOKAHEAD_HIDDEN : LOOKAHEAD;
    if (this.nextTime < now + 0.005) {
      // 掉队了（主线程卡过、标签页被冻结）：按节拍跳过，不补播。已经迟到的音宁可不弹，也不让它半截响起来
      const skip = Math.ceil((now + 0.03 - this.nextTime) / this.song.stepDur);
      this.step += skip;
      this.nextTime += skip * this.song.stepDur;
    }
    while (this.nextTime < now + ahead) {
      this.scheduleStep(this.step, this.nextTime);
      this.step++;
      this.nextTime += this.song.stepDur;
    }
  };

  private play(e: Note, t: number): void {
    const { ctx, bus, song } = this;
    const d = song.stepDur;
    const style = song.def.style;
    switch (e.k) {
      case EV.KICK:
        kick(ctx, bus, t, e.vel, style.tightKick);
        break;
      case EV.SNARE:
        snare(ctx, bus, t, e.vel);
        break;
      case EV.CLAP:
        clap(ctx, bus, t, e.vel);
        break;
      case EV.HAT:
        hat(ctx, bus, t, e.vel, false);
        break;
      case EV.OPEN:
        hat(ctx, bus, t, e.vel, true);
        break;
      case EV.CRASH:
        crash(ctx, bus, t, e.vel);
        break;
      case EV.RISER:
        riser(ctx, bus, t, e.len * d, e.vel);
        break;
      case EV.BASS:
        bass(ctx, bus, t, e.n, e.len * d * 0.86, e.vel, style.bass);
        break;
      case EV.STAB:
        stab(ctx, bus, t, [e.n], e.len * d, e.vel, style.stab);
        break;
      case EV.PAD:
        pad(ctx, bus, t, [e.n], e.len * d, e.vel);
        break;
      case EV.LEAD:
        lead(ctx, bus, t, e.n, e.len * d * 0.92, e.vel, style.lead);
        break;
      case EV.ARP:
        arp(ctx, bus, t, e.n, e.len * d * 0.9, e.vel, style.arp);
        break;
    }
  }
}
