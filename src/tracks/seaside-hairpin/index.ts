import type { TrackDef } from '../types';
import { features, points } from './layout';
import { THEME } from './theme';

/** 碧海发卡：落日时分的海岸公路，沿悬崖连续下降的四个发卡弯。 */
export const track: TrackDef = {
  id: 'seaside-hairpin',
  name: '碧海发卡',
  nameEn: 'SEASIDE HAIRPIN',
  tagline: '难度 2 · 落日海岸 · 悬崖连续发卡',
  difficulty: 2,
  laps: 2,
  theme: THEME,
  points,
  features,
  buildScenery() {
    return undefined;
  },
};
