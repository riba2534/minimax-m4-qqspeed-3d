/**
 * 落樱大道场景自检（只在开发时用）。
 *
 *   /dev/sakura-check.html?q=medium      q = low | medium | high
 *
 * 1. 沿赛道取几个机位，统计每帧主通道和阴影通道的 draw call / 三角形数
 *    （给 shadowMap.render 包一层，统计它自己画了多少）。
 * 2. 反复「起赛 → 回菜单」三轮：搭场景、渲染、销毁，打印销毁前后显存里的几何体 / 贴图数量。
 *    三轮的数字一样，说明 buildScenery 的 dispose 把加进去的东西都释放了。
 */
import * as THREE from 'three';
import { Rng, hashString } from '../src/core/rng';
import { Gfx } from '../src/render/gfx';
import { applyTheme } from '../src/render/sky';
import { buildTrackVisual } from '../src/render/trackMesh';
import { buildTrack } from '../src/sim/trackBuilder';
import type { Quality } from '../src/sim/types';
import { getTrackDef } from '../src/tracks';

const q = (new URLSearchParams(location.search).get('q') ?? 'medium') as Quality;
const def = getTrackDef('sakura-avenue');
if (!def) throw new Error('没有赛道 sakura-avenue');
const canvas = document.getElementById('c') as HTMLCanvasElement;
const info = document.getElementById('info') as HTMLDivElement;
const lines: string[] = [`落樱大道场景自检（${q}）`];
const focus = new THREE.Vector3();
const look = new THREE.Vector3();
const p = { x: 0, y: 0, z: 0 };
const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

// 起跑、拱廊、T1、桥、S 弯、后直道、发卡、末直道
const SPOTS = [-45, -130, 175, 300, 425, 760, 1290, 1600];
const gfx = new Gfx(canvas, q);
const track = buildTrack(def);

async function cycle(n: number, measure: boolean): Promise<void> {
  const env = applyTheme(gfx.scene, gfx.renderer, def!.theme, q);
  const tv = buildTrackVisual(track, def!.theme, q);
  gfx.scene.add(tv.group);
  const t0 = performance.now();
  const scenery = def!.buildScenery({
    scene: gfx.scene,
    track,
    quality: q,
    rng: new Rng(hashString(def!.id)),
    trackGroup: tv.group,
  });
  const buildMs = performance.now() - t0;

  // 阴影通道 = shadowMap.render 这一趟里画的东西
  const sm = gfx.renderer.shadowMap;
  const orig = sm.render.bind(sm);
  let sCalls = 0;
  let sTris = 0;
  sm.render = (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera): void => {
    const c0 = gfx.renderer.info.render.calls;
    const t1 = gfx.renderer.info.render.triangles;
    orig(lights, scene, camera);
    sCalls += gfx.renderer.info.render.calls - c0;
    sTris += gfx.renderer.info.render.triangles - t1;
  };
  const frame = async (s: number): Promise<void> => {
    track.worldAt(s, 0, p);
    track.worldAt(s + 28, 0, look);
    gfx.camera.position.set(p.x, p.y + 4, p.z);
    gfx.camera.lookAt(look.x, look.y + 1.6, look.z);
    focus.set(p.x, p.y, p.z);
    tv.update(0.016);
    scenery?.update?.(0.016, gfx.camera);
    env.update(gfx.camera, focus);
    gfx.render(0.016);
    await nextFrame();
  };

  if (measure) {
    let sumS = 0;
    let maxS = 0;
    let sumM = 0;
    for (const s of SPOTS) {
      sCalls = 0;
      sTris = 0;
      await frame(s);
      sCalls = 0;
      sTris = 0;
      await frame(s);
      const r = gfx.renderer.info.render;
      const mCalls = r.calls - sCalls;
      const mTris = r.triangles - sTris;
      sumS += sTris;
      maxS = Math.max(maxS, sTris);
      sumM += mTris;
      lines.push(`  s=${String(s).padStart(4)}  主通道 ${String(mCalls).padStart(3)} call / ${String(mTris).padStart(6)} 三角形   阴影通道 ${String(sCalls).padStart(3)} call / ${String(sTris).padStart(6)} 三角形`);
    }
    lines.push(`  平均：主通道 ${(sumM / SPOTS.length).toFixed(0)} 三角形，阴影通道 ${(sumS / SPOTS.length).toFixed(0)} 三角形（峰值 ${maxS}）`);
  } else {
    await frame(0);
    await frame(0);
  }
  sm.render = orig;

  const mem = gfx.renderer.info.memory;
  const kids = gfx.scene.children.length;
  const before = `几何体 ${mem.geometries} 贴图 ${mem.textures}`;
  scenery?.dispose();
  tv.dispose();
  env.dispose();
  gfx.render(0.016);
  lines.push(`第 ${n} 轮：搭建 ${buildMs.toFixed(0)} ms，场景子节点 ${kids}；销毁前 ${before} → 销毁后 几何体 ${mem.geometries} 贴图 ${mem.textures}`);
  info.textContent = lines.join('\n');
}

for (let n = 1; n <= 3; n++) await cycle(n, n === 1);
(window as unknown as { __ready: boolean }).__ready = true;
