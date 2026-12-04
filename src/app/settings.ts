import type { Difficulty, GameMode, Quality } from '../sim/types';
import type { Settings, UISelections } from '../ui/types';

const KEY = 'qqspeed3d.settings.v1';
const SEL_KEY = 'qqspeed3d.selections.v1';

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium',
  master: 0.8,
  music: 0.6,
  sfx: 0.9,
  touch: false,
  showFps: false,
  name: '车手',
};

export const DEFAULT_SELECTIONS: UISelections = {
  mode: 'speed',
  trackId: 'sakura-avenue',
  carId: 'thunder',
  paint: '#ffcc00',
  difficulty: 'normal',
  laps: 2,
};

function readJson<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...fallback };
    const data = JSON.parse(raw) as Partial<T>;
    // 只接受类型正确的字段，避免旧版本留下的脏数据
    const out = { ...fallback } as Record<string, unknown>;
    for (const k of Object.keys(fallback)) {
      if (typeof data[k as keyof T] === typeof fallback[k as keyof T]) out[k] = data[k as keyof T];
    }
    return out as T;
  } catch {
    return { ...fallback };
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式下写不进去就算了
  }
}

/** 没有存档时按设备给默认画质：触屏设备、内存或核心数很少的机器从低画质起步 */
function guessQuality(): Quality {
  try {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const mem = (navigator as { deviceMemory?: number }).deviceMemory;
    const cores = navigator.hardwareConcurrency;
    if (coarse || (mem !== undefined && mem <= 4) || (cores !== undefined && cores <= 4)) return 'low';
  } catch {
    // 读不到设备信息就按默认
  }
  return DEFAULT_SETTINGS.quality;
}

export function loadSettings(): Settings {
  let stored = false;
  try {
    stored = localStorage.getItem(KEY) !== null;
  } catch {
    // 读不到就当没有存档
  }
  const s = readJson(KEY, { ...DEFAULT_SETTINGS, quality: stored ? DEFAULT_SETTINGS.quality : guessQuality() });
  if (!['low', 'medium', 'high'].includes(s.quality)) s.quality = DEFAULT_SETTINGS.quality;
  return s;
}

export function saveSettings(s: Settings): void {
  writeJson(KEY, s);
}

const MODES: GameMode[] = ['speed', 'item'];
const DIFFS: Difficulty[] = ['easy', 'normal', 'hard', 'master'];

export function loadSelections(): UISelections {
  const s = readJson(SEL_KEY, DEFAULT_SELECTIONS);
  if (!MODES.includes(s.mode)) s.mode = DEFAULT_SELECTIONS.mode;
  if (!DIFFS.includes(s.difficulty)) s.difficulty = DEFAULT_SELECTIONS.difficulty;
  s.laps = Math.max(1, Math.min(9, Math.round(s.laps)));
  return s;
}

export function saveSelections(s: UISelections): void {
  writeJson(SEL_KEY, s);
}
