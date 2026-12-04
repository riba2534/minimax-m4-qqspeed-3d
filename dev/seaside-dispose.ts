/**
 * 碧海发卡场景的销毁自检（只在开发时用）。
 *
 *   /dev/seaside-dispose.html
 *
 * 反复「搭建 → 渲染几帧 → 销毁」三轮，打印每轮销毁前后显存里的几何体 / 贴图数量。
 * 数字不涨，说明 buildScenery 的 dispose 把加进去的东西都释放了。
 */
import * as THREE from 'three';
import { Rng, hashString } from '../src/core/rng';
import { Gfx } from '../src/render/gfx';
import { applyTheme } from '../src/render/sky';
import { buildTrackVisual } from '../src/render/trackMesh';
import { buildTrack } from '../src/sim/trackBuilder';
import { getTrackDef } from '../src/tracks';

const def = getTrackDef('seaside-hairpin');
if (!def) throw new Error('没有赛道 seaside-hairpin');
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info') as HTMLDivElement;
const lines: string[] = [];
const focus = new THREE.Vector3();

async function cycle(n: number): Promise<void> {
  const gfx = new Gfx(canvas, 'medium');
  const track = buildTrack(def!);
  const env = applyTheme(gfx.scene, gfx.renderer, def!.theme, 'medium');
  const tv = buildTrackVisual(track, def!.theme, 'medium');
  gfx.scene.add(tv.group);
  const t0 = performance.now();
  const scenery = def!.buildScenery({
    scene: gfx.scene,
    track,
    quality: 'medium',
    rng: new Rng(hashString(def!.id)),
    trackGroup: tv.group,
  });
  const buildMs = performance.now() - t0;
  for (let i = 0; i < 3; i++) {
    tv.update(0.016);
    scenery?.update?.(0.016, gfx.camera);
    env.update(gfx.camera, focus);
    gfx.render(0.016);
    await new Promise((r) => requestAnimationFrame(r));
  }
  const mem = gfx.renderer.info.memory;
  const calls = gfx.renderer.info.render.calls;
  const tris = gfx.renderer.info.render.triangles;
  const before = `几何体 ${mem.geometries} 贴图 ${mem.textures}`;
  const kids = gfx.scene.children.length;
  scenery?.dispose();
  tv.dispose();
  env.dispose();
  gfx.dispose();
  lines.push(`第 ${n} 轮：搭建 ${buildMs.toFixed(0)} ms，${calls} draw call，${(tris / 1000).toFixed(0)}k 三角形，场景子节点 ${kids}`);
  lines.push(`        销毁前 ${before} → 销毁后 几何体 ${mem.geometries} 贴图 ${mem.textures}`);
  info.textContent = lines.join('\n');
}

for (let n = 1; n <= 3; n++) await cycle(n);
(window as unknown as { __ready: boolean }).__ready = true;
