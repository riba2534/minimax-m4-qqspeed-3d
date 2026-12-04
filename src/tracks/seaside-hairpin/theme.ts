import type { TrackTheme } from '../types';

/**
 * 落日海岸主题。
 * 太阳压得很低（约 6° 仰角），在西南偏西的海面上：滨海直道向西开时落日在左前方，
 * 护栏在路面上拖出长影；天光偏蓝紫，日光偏橙，阴影里是冷的。
 */
export const THEME: TrackTheme = {
  sky: {
    zenith: 0x1a2a66,
    horizon: 0xff9d6b,
    nadir: 0x4a3350,
    sunDir: [-0.82, 0.105, 0.57],
    sunColor: 0xffb25e,
    sunSize: 0.05,
    stars: 0.22,
    clouds: 0.5,
    cloudColor: 0xffb49a,
  },
  fog: { color: 0xe9977a, near: 160, far: 3400 },
  light: { sun: 0xffae6a, sunIntensity: 3.4, hemiSky: 0x7480d8, hemiGround: 0x9a6048, hemiIntensity: 1.25 },
  road: { asphalt: '#4a4858', line: '#fff1d0', edge: '#ffe2a8', center: 'dashed' },
  curb: { a: '#ff6a3d', b: '#fff6ea' },
  wall: { base: '#f3f5f7', stripe: '#16c2bd', neon: 0x38f2e2, height: 1.2, style: 'barrier' },
  slab: '#b7a590',
  // 地面高度只影响桥墩；这条赛道的地形自己贴着路面走，桥墩都埋在地下
  ground: { color: '#8d7a5c', y: -2 },
  exposure: 1.08,
  bloom: { strength: 0.7, radius: 0.7, threshold: 0.8 },
};
