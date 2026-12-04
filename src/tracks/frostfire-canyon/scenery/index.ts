import * as THREE from 'three';
import type { SceneryContext, SceneryHandle } from '../../types';
import { InstSet } from './instances';
import { buildProps } from './props';
import { buildSky, particleScale } from './sky';
import { Bag, buildTerrain, makeTerrainMaterial } from './terrain';
import { buildTunnel } from './tunnel';
import { World } from './world';

/**
 * 霜火峡谷的场景：近景（路边水晶、冰柱、岩石、熔岩瀑布）、中景（冰川、火山、熔岩河与熔岩湖）、
 * 远景（外圈群山、冰柱山、极光）。全部加在 scene 下的一个 Group 里，dispose 时整体移除并释放资源。
 */
export function buildScenery(ctx: SceneryContext): SceneryHandle {
  const { scene, track, quality, rng } = ctx;
  const bag = new Bag();
  const root = new THREE.Group();
  root.name = 'frostfire-canyon';

  const world = new World(track);
  const terrain = buildTerrain(world, quality, bag);
  // 冰洞内壁和洞门上的水晶也并进同一个 InstancedMesh，所以先建冰洞再建散件
  const crystals = new InstSet();
  const tunnel = buildTunnel(track, rng, crystals, bag.own(makeTerrainMaterial(terrain.veinTex, true)), terrain.veinTex, bag);
  const props = buildProps(world, terrain.heightAt, rng, quality, crystals, bag);
  const sky = buildSky(quality, bag, 25, track);

  root.add(terrain.group, tunnel.group, props.group, sky.group);
  scene.add(root);

  let time = 0;
  return {
    update(dt: number, camera: THREE.Camera): void {
      time += dt;
      terrain.update(dt);
      // 点精灵的像素换算系数每帧只算一次，蒸汽和天上的雪、极光共用
      const scale = particleScale(camera);
      props.update(dt, time, scale);
      sky.update(dt, camera, scale);
    },
    dispose(): void {
      scene.remove(root);
      bag.dispose();
    },
  };
}
