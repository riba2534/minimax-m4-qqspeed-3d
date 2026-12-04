import type { SceneryContext, SceneryHandle, TrackDef } from '../types';
import { LAYOUT_FEATURES, LAYOUT_POINTS } from './layout';
import { buildScenery } from './scenery';
import { THEME } from './theme';

export const track: TrackDef = {
  id: 'frostfire-canyon',
  name: '霜火峡谷',
  nameEn: 'FROSTFIRE CANYON',
  tagline: '难度 4 · 冰火两重天',
  difficulty: 4,
  laps: 2,
  theme: THEME,
  points: LAYOUT_POINTS,
  features: LAYOUT_FEATURES,
  buildScenery(ctx: SceneryContext): SceneryHandle {
    return buildScenery(ctx);
  },
};
