import type * as THREE from 'three';
import type { SceneryContext, SceneryHandle, TrackDef } from '../types';
import { features, points } from './layout';
import { buildBirds, buildBoats, buildIslands, buildLighthouse } from './scenery/life';
import { buildHairpinSigns, buildLamps, buildPalms, buildRocks, buildVegetation, Placer } from './scenery/props';
import { buildSea } from './scenery/sea';
import { buildTerrain } from './scenery/terrain';
import { buildPierAndBeach, buildStartArea, buildTown } from './scenery/town';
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
    // 落日下路面要有反光：把路面材质调光滑一些。只改运行时参数，不动 trackMesh.ts
    const road = ctx.trackGroup.getObjectByName('road') as THREE.Mesh | undefined;
    const roadMat = road?.material as THREE.MeshStandardMaterial | undefined;
    if (roadMat?.isMeshStandardMaterial) {
      roadMat.roughness = 0.42;
      roadMat.envMapIntensity = 0.7;
    }

    const low = ctx.quality === 'low';
    const placer = new Placer(ctx.track, index, terrain, ctx.rng);
    buildPalms(placer, kit, low);
    buildLamps(placer, kit, low);
    buildRocks(placer, kit, low);
    buildVegetation(placer, kit, low);
    buildHairpinSigns(placer, kit);
    buildTown(placer, kit, low);
    buildStartArea(placer, kit, low);
    buildPierAndBeach(placer, kit, low);
    const lighthouse = buildLighthouse(terrain, kit);
    const boats = buildBoats(kit, low);
    const birds = buildBirds(kit, ctx.rng, low);
    buildIslands(kit);

    return {
      update(dt: number): void {
        sea.update(dt);
        lighthouse.update(dt);
        boats.update(dt);
        birds.update(dt);
      },
      dispose(): void {
        kit.dispose();
      },
    };
  },
};
