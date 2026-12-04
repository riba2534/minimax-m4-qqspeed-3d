import { Rng } from '../../../core/rng';
import type { SceneryContext, SceneryHandle, TrackTheme } from '../../types';
import type { Layout } from '../layout';
import { City } from './city';
import { Kit, TrackField } from './geo';
import { buildSky } from './sky';
import { buildStreet } from './street';
import { buildTunnel } from './tunnel';

/**
 * 霓虹都市的场景：近景（人行道、路灯、招牌、隧道、天桥）、中景（沿街楼、街区、地标塔）、
 * 远景（天际线、探照灯、空中车流）。全部程序生成，按材质合并成几十个网格。
 */
export function buildNeonScenery(ctx: SceneryContext, layout: Layout, theme: TrackTheme): SceneryHandle {
  const { track } = ctx;
  const kit = new Kit();
  const rng = new Rng(Math.floor(ctx.rng.next() * 0xffffffff));
  const density = ctx.quality === 'low' ? 0.5 : 1;
  const field = new TrackField(track);
  const sAt = (name: string, u: number): number => track.cpToS(layout.at(name, u));

  const m = theme.sky.sunDir;
  const ml = Math.hypot(m[0], m[2]) || 1;
  const city = new City(track, field, rng, density, [m[0] / ml, m[2] / ml]);
  city.build(sAt, theme.ground.y);

  // 街道和隧道的零件也拼进楼体那几份几何（灯管、招牌、屋顶设备），所以要等它们都加完再生成网格
  const street = buildStreet({ track, kit, sAt, density, groundY: theme.ground.y, wallH: theme.wall.height, city });
  buildTunnel(track, kit, rng, theme.ground.y, street.pools);
  street.finish();
  city.finalize(kit);
  const sky = buildSky(kit, city, rng, density);
  kit.finish(ctx.scene);

  let time = 0;
  return {
    update(dt: number): void {
      time += dt;
      street.update(dt);
      sky.update(dt);
      // 航空障碍灯：一起慢慢闪
      const k = Math.sin(time * 2.2) > 0.2 ? 2.6 : 0.35;
      city.beaconMat.color.setRGB(k, k * 0.045, k * 0.04);
    },
    dispose(): void {
      kit.dispose();
    },
  };
}
