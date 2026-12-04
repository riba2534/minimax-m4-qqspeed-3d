/**
 * 四首原创曲子的编曲数据。
 * 记谱约定：
 * - 鼓和节奏模板：每小节 16 个字符，一个字符 = 一个十六分音符。x = 重音，o = 轻音，. = 不弹。
 * - 贝斯模板：r = 和弦根音，o = 高八度，f = 五度，. = 延长上一个音，- = 休止。
 * - 主旋律：每个小节一串「音名:步数」（步数 = 十六分音符个数），`|` 分隔小节，`-` 是休止。
 * 和弦、旋律、节奏都是为这个游戏新写的，没有引用任何现成歌曲。
 */
import type { ArpStyle, BassStyle, LeadStyle, StabStyle } from './instruments';
import type { MusicId } from './types';

export interface Section {
  /** 这一段占的小节范围 [起, 止)，从 0 起 */
  bars: [number, number];
  kick?: string;
  snare?: string;
  clap?: string;
  hat?: string;
  open?: string;
  /** 贝斯节奏模板 */
  bass?: string;
  /** 和弦节奏模板 */
  stab?: string;
  pad?: boolean;
  /** 琶音：和弦音的排列（0 根音 1 三音 2 五音 3 高八度根音 4 高八度三音 5 高八度五音），空 = 不弹 */
  arp?: number[];
  /** 主旋律 */
  lead?: string;
  /** 段尾加过门和上扬噪声 */
  fill?: boolean;
}

export interface SongDef {
  id: MusicId;
  title: string;
  bpm: number;
  /** 每小节一个和弦 */
  chords: string[];
  style: { bass: BassStyle; stab: StabStyle; lead: LeadStyle; arp: ArpStyle; tightKick: boolean };
  sections: Section[];
}

const FOUR = 'x...x...x...x...';
const BACK = '....x.......x...';
const HAT16 = 'xoxoxoxoxoxoxoxo';
const OFFBEAT = '..x...x...x...x.';

const ARP_A = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];
const ARP_B = [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 3, 2, 4, 2];
const ARP_C = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3];

/** 菜单曲《出发吧》：D 大调，128 BPM，明快的四拍子底鼓 + 反拍贝斯 */
const menu: SongDef = {
  id: 'menu',
  title: '出发吧',
  bpm: 128,
  chords: [
    'D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'A',
    'D', 'A', 'G', 'A', 'Bm', 'G', 'Em', 'A',
    'Bm', 'G', 'D', 'A', 'Bm', 'G', 'Em', 'A',
  ],
  style: { bass: 'bounce', stab: 'pluck', lead: 'soft', arp: 'pulse', tightKick: false },
  sections: [
    {
      bars: [0, 8],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r.o.r.o.r.o.r.o.',
      stab: 'x..x..x...x..x..',
      pad: true,
      fill: true,
      lead:
        'F#5:2 A5:2 D6:3 C#6:1 B5:2 A5:2 F#5:4|E5:2 A5:2 C#6:3 B5:1 A5:2 E5:2 A5:4|D5:2 F#5:2 B5:3 A5:1 F#5:2 D5:2 F#5:4|G5:2 B5:2 D6:3 B5:1 G5:2 A5:2 B5:2 D6:2|' +
        'F#5:2 A5:2 D6:3 E6:1 D6:2 A5:2 F#5:4|E5:2 A5:2 C#6:3 E6:1 C#6:2 A5:2 E5:4|G5:2 B5:2 D6:2 E6:2 D6:2 B5:2 G5:2 A5:2|A5:4 C#6:2 E6:2 A5:2 B5:2 C#6:4',
    },
    {
      bars: [8, 16],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r.o.r.o.r.o.r.o.',
      stab: 'x..x..x...x..x..',
      pad: true,
      arp: ARP_A,
      fill: true,
      lead:
        'A5:2 D6:2 F#6:3 E6:1 D6:2 A5:2 F#5:4|E5:2 A5:2 C#6:3 E6:1 C#6:2 A5:2 E5:4|G5:2 B5:2 D6:3 E6:1 D6:2 B5:2 G5:4|A5:2 C#6:2 E6:3 D6:1 C#6:2 B5:2 A5:4|' +
        'B5:2 D6:2 F#6:3 E6:1 D6:2 B5:2 F#5:4|G5:2 B5:2 D6:3 E6:1 D6:2 B5:2 G5:4|E5:2 G5:2 B5:2 D6:2 E6:2 D6:2 B5:2 G5:2|A5:2 B5:2 C#6:2 E6:2 A6:4 E6:2 C#6:2',
    },
    {
      bars: [16, 24],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r..or..or..or.fo',
      stab: OFFBEAT,
      pad: true,
      arp: ARP_C,
      fill: true,
      lead:
        'B5:6 A5:2 F#5:4 D5:4|G5:6 B5:2 D6:4 B5:4|A5:6 F#5:2 D5:4 F#5:4|E5:6 A5:2 C#6:4 E6:4|' +
        'F#6:6 E6:2 D6:4 B5:4|G6:6 F#6:2 D6:4 B5:4|E6:4 D6:2 B5:2 G5:4 B5:4|A5:2 B5:2 C#6:2 E6:2 A6:4 -:4',
    },
  ],
};

/** 比赛曲一《霓虹夜行》：E 小调，156 BPM，十六分音符滚动贝斯 + 3-3-2 切分的锯齿波主旋律 */
const race1: SongDef = {
  id: 'race1',
  title: '霓虹夜行',
  bpm: 156,
  chords: [
    'Em', 'C', 'G', 'D', 'Em', 'C', 'G', 'B',
    'Em', 'C', 'G', 'D', 'Am', 'C', 'G', 'B',
    'C', 'D', 'Em', 'Em', 'C', 'D', 'G', 'B',
    'C', 'D', 'Em', 'G', 'Am', 'B', 'C', 'D',
  ],
  style: { bass: 'pulse', stab: 'super', lead: 'saw', arp: 'saw', tightKick: false },
  sections: [
    {
      bars: [0, 8],
      kick: FOUR,
      snare: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'rrorrrorrrorfrro',
      stab: 'x..x..x...x..x..',
      pad: true,
      fill: true,
      lead:
        'E5:3 G5:3 B5:2 A5:3 G5:3 E5:2|E5:3 G5:3 C6:2 B5:3 G5:3 E5:2|D5:3 G5:3 B5:2 A5:3 G5:3 D5:2|D5:3 F#5:3 A5:2 D6:4 A5:2 F#5:2|' +
        'E5:3 G5:3 B5:2 A5:3 G5:3 E5:2|E5:3 G5:3 C6:2 B5:3 G5:3 E5:2|D5:3 G5:3 B5:2 D6:3 B5:3 G5:2|F#5:3 B5:3 D#6:2 F#6:4 D#6:2 B5:2',
    },
    {
      bars: [8, 16],
      kick: FOUR,
      snare: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'rrorrrorrrorfrro',
      stab: 'x..x..x...x..x..',
      pad: true,
      arp: ARP_B,
      fill: true,
      lead:
        'E6:3 D6:3 B5:2 A5:3 G5:3 E5:2|E6:3 D6:3 C6:2 B5:3 G5:3 E5:2|D6:3 B5:3 G5:2 A5:3 B5:3 D6:2|A5:3 F#5:3 D5:2 F#5:2 A5:2 D6:4|' +
        'C6:3 B5:3 A5:2 E5:3 A5:3 C6:2|E6:3 D6:3 C6:2 G5:3 C6:3 E6:2|D6:3 B5:3 G5:2 B5:3 D6:3 G6:2|F#6:4 D#6:2 B5:2 F#5:2 B5:2 D#6:4',
    },
    {
      bars: [16, 24],
      kick: FOUR,
      snare: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r..r..ro..r..rof',
      stab: OFFBEAT,
      pad: true,
      arp: ARP_C,
      fill: true,
      lead:
        'G5:6 E5:2 G5:4 C6:4|A5:6 F#5:2 A5:4 D6:4|B5:6 G5:2 B5:4 E6:4|E6:4 D6:2 B5:2 G5:4 B5:4|' +
        'G5:6 E5:2 G5:4 C6:4|A5:6 F#5:2 A5:4 D6:4|B5:6 G5:2 D6:4 B5:4|D#6:6 B5:2 F#5:4 B5:4',
    },
    {
      bars: [24, 32],
      kick: FOUR,
      snare: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r..r..ro..r..rof',
      stab: OFFBEAT,
      pad: true,
      arp: ARP_C,
      fill: true,
      lead:
        'C6:6 G5:2 E5:4 G5:4|D6:6 A5:2 F#5:4 A5:4|E6:6 B5:2 G5:4 B5:4|G6:6 D6:2 B5:4 D6:4|' +
        'A6:6 E6:2 C6:4 E6:4|B5:2 D#6:2 F#6:2 B6:2 F#6:2 D#6:2 B5:2 F#5:2|C6:2 E6:2 G6:2 E6:2 C6:2 E6:2 G6:2 C7:2|D6:2 F#6:2 A6:2 F#6:2 D6:4 D6:2 D6:2',
    },
  ],
};

/** 比赛曲二《海风弯道》：A 大调，140 BPM，明亮的上行旋律 + 奔马节奏的贝斯 */
const race2: SongDef = {
  id: 'race2',
  title: '海风弯道',
  bpm: 140,
  chords: [
    'A', 'F#m', 'D', 'E', 'A', 'F#m', 'D', 'E',
    'A', 'F#m', 'D', 'E', 'Bm', 'D', 'E', 'E',
    'D', 'E', 'C#m', 'F#m', 'D', 'E', 'A', 'A',
    'D', 'E', 'C#m', 'F#m', 'Bm', 'D', 'E', 'E',
  ],
  style: { bass: 'gallop', stab: 'brass', lead: 'square', arp: 'pluck', tightKick: false },
  sections: [
    {
      bars: [0, 8],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r.rr.orr.rr.or.f',
      stab: OFFBEAT,
      pad: true,
      fill: true,
      lead:
        'E6:3 D6:1 C#6:2 B5:2 A5:3 B5:1 C#6:4|A5:3 G#5:1 A5:2 C#6:2 F#5:3 A5:1 C#6:4|D6:3 C#6:1 B5:2 A5:2 F#5:3 A5:1 D6:4|E6:3 D6:1 B5:2 G#5:2 B5:3 E6:1 G#6:4|' +
        'E6:3 D6:1 C#6:2 B5:2 A5:3 B5:1 C#6:4|A5:3 G#5:1 A5:2 C#6:2 F#6:3 E6:1 C#6:4|D6:3 E6:1 F#6:2 E6:2 D6:3 A5:1 F#5:4|E5:2 G#5:2 B5:2 E6:2 G#6:4 B6:4',
    },
    {
      bars: [8, 16],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r.rr.orr.rr.or.f',
      stab: OFFBEAT,
      pad: true,
      fill: true,
      lead:
        'A6:3 G#6:1 F#6:2 E6:2 C#6:3 E6:1 A6:4|F#6:3 E6:1 C#6:2 A5:2 C#6:3 E6:1 F#6:4|D6:3 E6:1 F#6:2 A6:2 F#6:3 E6:1 D6:4|E6:3 F#6:1 G#6:2 B6:2 G#6:3 F#6:1 E6:4|' +
        'D6:3 C#6:1 B5:2 F#5:2 B5:3 D6:1 F#6:4|D6:3 C#6:1 B5:2 A5:2 F#5:3 A5:1 D6:4|E6:3 D6:1 B5:2 G#5:2 B5:2 E6:2 G#6:4|G#6:2 B6:2 G#6:2 E6:2 B6:4 -:4',
    },
    {
      bars: [16, 24],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r..or..or..or.fo',
      stab: 'x..x..x...x..x..',
      pad: true,
      arp: ARP_A,
      fill: true,
      lead:
        'F#5:2 A5:2 D6:4 A5:2 F#5:2 A5:4|G#5:2 B5:2 E6:4 B5:2 G#5:2 B5:4|E5:2 G#5:2 C#6:4 G#5:2 E5:2 G#5:4|F#5:2 A5:2 C#6:4 A5:2 F#5:2 C#6:4|' +
        'F#5:2 A5:2 D6:4 A5:2 F#5:2 A5:4|G#5:2 B5:2 E6:4 B5:2 G#5:2 B5:4|C#6:2 E6:2 A6:4 E6:2 C#6:2 E6:4|A5:2 C#6:2 E6:2 A6:2 E6:4 C#6:4',
    },
    {
      bars: [24, 32],
      kick: FOUR,
      snare: BACK,
      clap: BACK,
      hat: HAT16,
      open: OFFBEAT,
      bass: 'r..or..or..or.fo',
      stab: 'x..x..x...x..x..',
      pad: true,
      arp: ARP_A,
      fill: true,
      lead:
        'D6:3 C#6:1 B5:2 A5:2 F#5:3 A5:1 D6:4|E6:3 D6:1 B5:2 G#5:2 B5:3 E6:1 G#6:4|G#6:3 F#6:1 E6:2 C#6:2 G#5:3 C#6:1 E6:4|F#6:3 E6:1 C#6:2 A5:2 F#5:3 A5:1 C#6:4|' +
        'D6:3 C#6:1 B5:2 F#5:2 B5:3 D6:1 F#6:4|D6:3 C#6:1 B5:2 A5:2 F#5:3 A5:1 D6:4|E6:2 F#6:2 G#6:2 B6:2 G#6:2 F#6:2 E6:2 D6:2|E6:4 E6:2 G#6:2 B6:4 -:4',
    },
  ],
};

/** 比赛曲三《霜火峡谷》：F 小调（属和弦用大三和弦），174 BPM，鼓打贝斯的两步节奏 */
const race3: SongDef = {
  id: 'race3',
  title: '霜火峡谷',
  bpm: 174,
  chords: [
    'Fm', 'Fm', 'Db', 'Eb', 'Fm', 'Fm', 'Db', 'C',
    'Fm', 'Fm', 'Db', 'Eb', 'Bbm', 'Bbm', 'Db', 'C',
    'Db', 'Eb', 'Fm', 'Fm', 'Db', 'Eb', 'Ab', 'C',
    'Db', 'Eb', 'Fm', 'Ab', 'Bbm', 'Db', 'C', 'C',
  ],
  style: { bass: 'reese', stab: 'dark', lead: 'sharp', arp: 'acid', tightKick: true },
  sections: [
    {
      bars: [0, 8],
      kick: 'x.........x.....',
      snare: BACK,
      hat: HAT16,
      open: '......x.......x.',
      bass: 'r.....or..r...fo',
      stab: 'x.....x.....x...',
      pad: true,
      fill: true,
      lead:
        'F5:2 Ab5:2 C6:4 Bb5:2 Ab5:2 F5:2 G5:2|Ab5:6 F5:2 C5:2 F5:2 Ab5:2 C6:2|Db6:4 C6:2 Bb5:2 Ab5:4 F5:2 Ab5:2|G5:2 Bb5:2 Eb6:4 Bb5:2 G5:2 Eb5:2 G5:2|' +
        'F5:2 Ab5:2 C6:4 Bb5:2 Ab5:2 F5:2 G5:2|Ab5:6 C6:2 F6:4 Eb6:2 C6:2|Db6:4 C6:2 Bb5:2 Ab5:4 Db6:2 F6:2|E6:4 C6:2 G5:2 C6:2 E6:2 G6:4',
    },
    {
      bars: [8, 16],
      kick: 'x.........x.....',
      snare: BACK,
      hat: HAT16,
      open: '......x.......x.',
      bass: 'r.....or..r...fo',
      stab: 'x.....x.....x...',
      pad: true,
      arp: ARP_B,
      fill: true,
      lead:
        'F6:2 Eb6:2 C6:2 Ab5:2 F5:2 Ab5:2 C6:2 F6:2|Eb6:2 C6:2 Ab5:2 F5:2 Eb5:2 F5:2 Ab5:2 C6:2|Db6:2 Ab5:2 F5:2 Db5:2 Ab5:2 Db6:2 F6:2 Ab6:2|Eb6:2 Bb5:2 G5:2 Eb5:2 G5:2 Bb5:2 Eb6:2 G6:2|' +
        'Bb5:2 Db6:2 F6:4 Db6:2 Bb5:2 F5:2 Bb5:2|Db6:6 Bb5:2 F5:2 Bb5:2 Db6:2 F6:2|Ab6:4 F6:2 Db6:2 Ab5:4 Db6:2 F6:2|G6:4 E6:2 C6:2 E6:2 G6:2 C7:4',
    },
    {
      bars: [16, 24],
      kick: 'x.........x.....',
      snare: BACK,
      hat: 'x.x.x.x.x.x.x.x.',
      open: '......x.......x.',
      bass: 'r.......r...o...',
      pad: true,
      arp: ARP_C,
      fill: true,
      lead:
        'Ab5:8 F5:4 Db5:4|Bb5:8 G5:4 Eb5:4|C6:8 Ab5:4 F5:4|Ab5:4 C6:4 F6:8|' +
        'Ab5:8 F5:4 Db5:4|Bb5:8 G5:4 Eb5:4|C6:8 Ab5:4 Eb5:4|E5:4 G5:4 C6:4 E6:4',
    },
    {
      bars: [24, 32],
      kick: 'x.........x.....',
      snare: BACK,
      hat: 'x.x.x.x.x.x.x.x.',
      open: '......x.......x.',
      bass: 'r.......r...o...',
      pad: true,
      arp: ARP_C,
      fill: true,
      lead:
        'F6:6 Db6:2 Ab5:4 Db6:4|G6:6 Eb6:2 Bb5:4 Eb6:4|Ab6:6 F6:2 C6:4 F6:4|Eb6:4 C6:4 Ab5:4 C6:4|' +
        'Db6:4 Bb5:4 F5:4 Bb5:4|Ab5:2 Db6:2 F6:2 Ab6:2 F6:2 Db6:2 Ab5:2 F5:2|E5:2 G5:2 C6:2 E6:2 G6:2 E6:2 C6:2 G5:2|C6:2 E6:2 G6:2 C7:2 G6:2 E6:2 C6:2 E6:2',
    },
  ],
};

export const SONGS: Record<MusicId, SongDef> = { menu, race1, race2, race3 };

export const MUSIC_IDS = Object.keys(SONGS) as MusicId[];
