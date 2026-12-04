import type { SceneryContext, SceneryHandle, TrackDef } from '../types';
import { features, points } from './layout';
import { buildSea } from './scenery/sea';
import { buildTerrain } from './scenery/terrain';
import { buildTunnel } from './scenery/tunnel';
import { THEME } from './theme';
import { Kit, TrackIndex } from './scenery/util';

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
  buildScenery(ctx: SceneryContext): SceneryHandle {
    const kit = new Kit('seaside-hairpin-scenery');
    ctx.scene.add(kit.root);
    const index = new TrackIndex(ctx.track);
    const terrain = buildTerrain(ctx.track, index, ctx.quality, kit);
    const sea = buildSea(terrain, kit);
    buildTunnel(ctx.track, terrain, kit);
    return {
      update(dt: number): void {
        sea.update(dt);
      },
      dispose(): void {
        kit.dispose();
      },
    };
  },
};
