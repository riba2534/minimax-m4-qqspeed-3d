/**
 * 碧海发卡的场景自检（Node 里跑，不需要浏览器）：
 *
 *   pnpm exec tsx dev/seaside-stats.ts
 *
 * 1. 加速带离起点线多远；
 * 2. 路灯灯头离行车面（含飞坡）最低多少、灯头尖有没有伸进路面；
 * 3. 棕榈叶子最低点离行车面多少；
 * 4. 沿赛道每 10 m 一个机位（和 dev/track.html 的 fly 视角一致），用 three 的 Frustum
 *    逐个物件做视锥裁剪，统计主通道平均提交的三角形数和 draw call。
 *
 * 贴图都是 canvas 画的，Node 里没有 canvas：用一个什么都返回自己的假 2D 上下文顶替。
 */
import * as THREE from 'three';
import { Rng, hashString } from '../src/core/rng';
import { buildTrackVisual } from '../src/render/trackMesh';
import { buildTrack } from '../src/sim/trackBuilder';
import type { Quality } from '../src/sim/types';
import { getTrackDef } from '../src/tracks';
import { lampSpots, palmSpots, palmGeometries, Placer } from '../src/tracks/seaside-hairpin/scenery/props';
import { buildTerrain } from '../src/tracks/seaside-hairpin/scenery/terrain';
import { TrackIndex, type Kit } from '../src/tracks/seaside-hairpin/scenery/util';

const fakeCtx: unknown = new Proxy({}, { get: () => (): unknown => fakeCtx });
(globalThis as { document?: unknown }).document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
};

const def = getTrackDef('seaside-hairpin');
if (!def) throw new Error('没有赛道 seaside-hairpin');
const track = buildTrack(def);
const L = track.length;

console.log(`赛道 ${L.toFixed(0)} m`);
for (const f of track.boosts) {
  const before = (L - f.s) % L;
  console.log(`加速带 s=${f.s.toFixed(1)}：${before < L / 2 ? `起点前 ${before.toFixed(1)} m` : `起点后 ${f.s.toFixed(1)} m`}`);
}

// ---------------------------------------------------------------- 物件离行车面多高
const index = new TrackIndex(track);
const dummyKit = { root: new THREE.Group(), own: <T>(x: T): T => x, add: <T>(x: T): T => x, dispose: () => {} };
const terrain = buildTerrain(track, index, 'medium', dummyKit as unknown as Kit);
const proj = { idx: 0, s: 0, d: 0 };
for (const low of [false, true]) {
  const placer = new Placer(track, index, terrain, new Rng(hashString(def.id)));
  const lamps = lampSpots(placer, low);
  let minH = Infinity;
  let minTip = Infinity;
  let minAt = '';
  for (const l of lamps) {
    // 灯头：本地中心 (1.5, 6.86, 0)，长 0.95、底面在 6.80；实例落在 y - 0.1，整体缩放 sc
    const bottom = l.y - 0.1 + 6.8 * l.sc - track.heightAt(l.s);
    const tipX = l.x + Math.cos(l.yaw) * 1.975 * l.sc;
    const tipZ = l.z - Math.sin(l.yaw) * 1.975 * l.sc;
    track.project(tipX, tipZ, -1, proj);
    const tip = Math.abs(proj.d) - track.halfWidthAt(proj.s);
    if (bottom < minH) {
      minH = bottom;
      minAt = `s=${l.s.toFixed(0)}`;
    }
    minTip = Math.min(minTip, tip);
  }
  console.log(`${low ? 'low' : 'medium'} 路灯 ${lamps.length} 盏：灯头离行车面最低 ${minH.toFixed(2)} m（${minAt}），灯头尖离路边最近 ${minTip.toFixed(2)} m`);

  const palms = palmSpots(placer, low);
  const leaves = palmGeometries().leaves;
  leaves.computeBoundingBox();
  const leafMin = leaves.boundingBox!.min.y;
  let minLeaf = Infinity;
  let minLeafAt = '';
  for (const t of palms) {
    if (t.s < 0) continue;
    const h = t.y - 0.2 + leafMin * t.sy - track.heightAt(t.s);
    if (h < minLeaf) {
      minLeaf = h;
      minLeafAt = `s=${t.s.toFixed(0)}`;
    }
  }
  console.log(`${low ? 'low' : 'medium'} 棕榈 ${palms.length} 棵：叶子最低点离行车面 ${minLeaf.toFixed(2)} m（${minLeafAt}）`);
}

// ---------------------------------------------------------------- 主通道三角形统计
const cam = new THREE.PerspectiveCamera(64, 16 / 9, 0.3, 6000);
const frustum = new THREE.Frustum();
const pv = new THREE.Matrix4();
const a = { x: 0, y: 0, z: 0 };
const b = { x: 0, y: 0, z: 0 };
const H = 3.2;

for (const quality of ['medium', 'low'] as Quality[]) {
  const scene = new THREE.Scene();
  const tv = buildTrackVisual(track, def.theme, quality);
  scene.add(tv.group);
  def.buildScenery({ scene, track, quality, rng: new Rng(hashString(def.id)), trackGroup: tv.group });
  scene.updateMatrixWorld(true);
  const byName = new Map<string, number>();
  let total = 0;
  let totalCalls = 0;
  let minT = Infinity;
  let maxT = 0;
  let samples = 0;
  for (let s = 0; s < L; s += 10) {
    track.worldAt(s, 0, a);
    track.worldAt(s + 28, 0, b);
    cam.position.set(a.x, a.y + H, a.z);
    cam.lookAt(b.x, b.y + H * 0.4, b.z);
    cam.updateMatrixWorld(true);
    pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    let tris = 0;
    let calls = 0;
    scene.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      if (m.frustumCulled && !frustum.intersectsObject(m)) return;
      const g = m.geometry;
      // 尊重 drawRange：只画一部分的网格按实际提交数算
      const n = Math.min(g.index ? g.index.count : g.getAttribute('position').count, g.drawRange.count) / 3;
      const t = n * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
      tris += t;
      calls++;
      const name = m.name || '(未命名)';
      byName.set(name, (byName.get(name) ?? 0) + t);
    });
    total += tris;
    totalCalls += calls;
    minT = Math.min(minT, tris);
    maxT = Math.max(maxT, tris);
    samples++;
  }
  console.log(`\n${quality}：主通道平均 ${Math.round(total / samples).toLocaleString()} 三角形 / ${Math.round(totalCalls / samples)} draw call（最少 ${minT.toLocaleString()}，最多 ${maxT.toLocaleString()}，${samples} 个机位）`);
  const top = [...byName.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10);
  for (const [name, t] of top) console.log(`  ${name.padEnd(22)} 平均 ${Math.round(t / samples).toLocaleString()}`);
  // 场景里的几何体总量（含视锥外的）
  let all = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry;
    all += (Math.min(g.index ? g.index.count : g.getAttribute('position').count, g.drawRange.count) / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
  });
  console.log(`  场景几何体总量 ${Math.round(all).toLocaleString()}，提交率 ${((total / samples / all) * 100).toFixed(0)}%`);
}
