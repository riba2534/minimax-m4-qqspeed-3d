import type { TrackTheme } from '../types';

/**
 * 极地夜晚：天空深蓝近黑、星星拉满，雾偏冷蓝。
 * 主光（月光）很弱，画面主要靠熔岩、水晶、极光这些自发光和泛光撑起来，
 * 所以曝光和泛光都给得比白天赛道高。
 */
export const THEME: TrackTheme = {
  sky: {
    zenith: 0x02040c,
    horizon: 0x0b1a36,
    nadir: 0x04070f,
    // 月亮在起点直道前进方向的左上方
    sunDir: [-0.35, 0.5, -0.8],
    sunColor: 0xcfe0ff,
    sunSize: 0.02,
    stars: 1,
    clouds: 0.1,
    cloudColor: 0x16264a,
  },
  fog: { color: 0x0a1630, near: 140, far: 1700 },
  light: { sun: 0x9db8ff, sunIntensity: 0.95, hemiSky: 0x3a5fa8, hemiGround: 0x2a160d, hemiIntensity: 1.15 },
  road: { asphalt: '#363e50', line: '#bfe9ff', edge: '#58d6ff', center: 'dashed' },
  curb: { a: '#27c4f5', b: '#e6f6ff' },
  wall: { base: '#121824', stripe: '#1c5f86', neon: 0x58d8ff, height: 1.2, style: 'barrier' },
  slab: '#19202e',
  // 谷底高度：桥墩从这里立起来，地面网格也在这个高度附近
  ground: { color: '#1a2740', y: -3 },
  exposure: 1.2,
  bloom: { strength: 1.15, radius: 0.8, threshold: 0.62 },
};
