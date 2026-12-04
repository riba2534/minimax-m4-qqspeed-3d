import type { SceneryContext, SceneryHandle, TrackDef, TrackFeature, TrackTheme } from '../types';
import { buildLayout, SEGMENTS } from './layout';
import { buildNeonScenery } from './scenery';

const layout = buildLayout(SEGMENTS);
const at = layout.at;

/** 深夜的霓虹都市：主光很弱，靠自发光和泛光撑画面。 */
const THEME: TrackTheme = {
  sky: {
    zenith: 0x060a22,
    horizon: 0x52215f,
    nadir: 0x0a0614,
    sunDir: [-0.45, 0.5, -0.7],
    sunColor: 0x8fa6ff,
    sunSize: 0.014,
    stars: 0.4,
    clouds: 0.3,
    cloudColor: 0x2c2050,
  },
  fog: { color: 0x1b1032, near: 140, far: 1700 },
  light: { sun: 0x8f9cff, sunIntensity: 0.5, hemiSky: 0x4a3a8c, hemiGround: 0x30143c, hemiIntensity: 0.85 },
  road: { asphalt: '#14151c', line: '#e9e9f2', edge: '#ff3fa4', center: 'dashed' },
  curb: { a: '#ff2d95', b: '#e9e9f2' },
  wall: { base: '#171922', stripe: '#ff2d95', neon: 0x22e6ff, height: 1.1, style: 'neon' },
  slab: '#22242e',
  ground: { color: '#0b0c12', y: -0.6 },
  exposure: 1.15,
  bloom: { strength: 0.85, radius: 0.7, threshold: 0.6 },
};

const FEATURES: TrackFeature[] = [
  { type: 'boost', at: at('main', 0.45) },
  { type: 'boost', at: at('west1', 0.2) },
  { type: 'ramp', at: at('west1', 0.42), len: 24, height: 3, drop: 5 },
  { type: 'boost', at: at('tunnel', 0.5) },
  { type: 'boost', at: at('final', 0.45) },
  { type: 'itemRow', at: at('west1', 0.8) },
  { type: 'itemRow', at: at('south3', 0.5) },
  { type: 'itemRow', at: at('east1', 0.5) },
  { type: 'tunnel', at: at('tunnel', 0), len: 220 },
];

export const track: TrackDef = {
  id: 'neon-city',
  name: '霓虹都市',
  nameEn: 'NEON CITY',
  tagline: '难度 3 · 深夜高架与连续弯',
  difficulty: 3,
  laps: 2,
  theme: THEME,
  points: layout.points,
  features: FEATURES,
  buildScenery(ctx: SceneryContext): SceneryHandle {
    return buildNeonScenery(ctx, layout, THEME);
  },
};
