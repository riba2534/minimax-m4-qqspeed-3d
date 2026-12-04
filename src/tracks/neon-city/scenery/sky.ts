import * as THREE from 'three';
import type { Rng } from '../../../core/rng';
import type { City } from './city';
import { Kit } from './geo';

/** 空中车道：远处几层缓缓移动的车灯，给天际线一点活气 */
const LANES = [
  { x: -760, z: -62, dx: 1, dz: 0, y: 46, speed: 34, hex: 0xfff1d0 },
  { x: 760, z: -88, dx: -1, dz: 0, y: 64, speed: 30, hex: 0xff3b3b },
  { x: 332, z: -560, dx: 0, dz: 1, y: 82, speed: 38, hex: 0xfff1d0 },
  { x: 366, z: 560, dx: 0, dz: -1, y: 106, speed: 28, hex: 0xff3b3b },
  { x: -760, z: 262, dx: 1, dz: 0, y: 72, speed: 32, hex: 0x9fe8ff },
  { x: 760, z: 300, dx: -1, dz: 0, y: 96, speed: 26, hex: 0xff3b3b },
] as const;
const LANE_LEN = 1520;

const BEAM_VERT = /* glsl */ `
attribute vec3 aBase;
attribute vec4 aParam; // 方位角, 摆幅, 相位, 长度
uniform float uTime;
varying vec2 vUv;
varying float vFade;
void main() {
  float az = aParam.x + sin(uTime * 0.13 + aParam.z) * aParam.y;
  float tilt = 0.2 + 0.16 * sin(uTime * 0.21 + aParam.z * 1.7);
  vec3 axis = normalize(vec3(sin(az) * sin(tilt), cos(tilt), cos(az) * sin(tilt)));
  vec3 side = normalize(cross(axis, normalize(cameraPosition - aBase)));
  float halfW = mix(1.4, 11.0, position.y);
  vec3 p = aBase + axis * (position.y * aParam.w) + side * (position.x * halfW);
  vUv = position.xy;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vFade = 1.0 - smoothstep(500.0, 2400.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
varying float vFade;
void main() {
  float across = 1.0 - abs(vUv.x) * 2.0;
  float a = smoothstep(0.0, 1.0, across);
  a *= a * pow(1.0 - vUv.y, 1.5) * vFade;
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * 天空层：楼顶探照灯、地标塔顶的全息环、空中车流。
 * 探照灯用顶点着色器让光柱绕各自的底座摆动，合成一次绘制。
 */
export function buildSky(kit: Kit, city: City, rng: Rng, density: number): { update(dt: number): void } {
  // ------------------------------------------------------------ 探照灯
  const tops = city.tallTops.slice(0, Math.round(14 * density));
  const pos: number[] = [];
  const base: number[] = [];
  const param: number[] = [];
  const idx: number[] = [];
  tops.forEach((t, i) => {
    const az = rng.range(0, Math.PI * 2);
    const sway = rng.range(0.5, 1.1);
    const phase = rng.range(0, 6.28);
    const len = rng.range(380, 620);
    const b = i * 4;
    for (const [x, y] of [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 1],
      [-0.5, 1],
    ] as const) {
      pos.push(x, y, 0);
      base.push(t[0], t[1], t[2]);
      param.push(az, sway, phase, len);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const beamGeo = kit.own(new THREE.BufferGeometry());
  beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  beamGeo.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 3));
  beamGeo.setAttribute('aParam', new THREE.Float32BufferAttribute(param, 4));
  beamGeo.setIndex(idx);
  const beamMat = kit.own(
    new THREE.ShaderMaterial({
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0.42, 0.5, 0.85) } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const beams = new THREE.Mesh(beamGeo, beamMat);
  beams.frustumCulled = false;
  beams.name = 'searchlights';
  kit.add(beams);

  // ------------------------------------------------------------ 地标塔全息环
  const rings: THREE.Mesh[] = [];
  const tower = city.tallTops[0];
  if (tower) {
    const colors = [0x22e6ff, 0xff2d95];
    [34, 24].forEach((r, i) => {
      const mat = kit.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(colors[i]!).multiplyScalar(1.8) }));
      const ring = new THREE.Mesh(kit.own(new THREE.TorusGeometry(r, 0.45, 6, 72)), mat);
      ring.position.set(tower[0], tower[1] - 26 + i * 9, tower[2]);
      ring.name = 'holo-ring';
      kit.add(ring);
      rings.push(ring);
    });
  }

  // ------------------------------------------------------------ 空中车流
  const perLane = Math.round(18 * density);
  const count = LANES.length * perLane;
  const carGeo = kit.own(new THREE.BoxGeometry(3.4, 0.5, 1.0));
  const carMat = kit.own(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  carMat.color.setRGB(2.2, 2.2, 2.2);
  const cars = kit.own(new THREE.InstancedMesh(carGeo, carMat, count));
  cars.frustumCulled = false;
  cars.name = 'sky-traffic';
  const offset = new Float32Array(count);
  const col = new THREE.Color();
  LANES.forEach((lane, li) => {
    for (let k = 0; k < perLane; k++) {
      const i = li * perLane + k;
      offset[i] = (k / perLane) * LANE_LEN + rng.range(-25, 25);
      cars.setColorAt(i, col.setHex(lane.hex));
    }
  });
  if (cars.instanceColor) cars.instanceColor.needsUpdate = true;
  kit.add(cars);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const quats = LANES.map((lane) => q.setFromAxisAngle(up, Math.atan2(-lane.dz, lane.dx)).clone());
  let time = 0;

  return {
    update(dt: number): void {
      time += dt;
      beamMat.uniforms['uTime']!.value = time;
      rings.forEach((ring, i) => {
        ring.rotation.set(Math.PI / 2 + 0.32 * Math.sin(time * (0.45 + i * 0.2) + i * 2), time * (0.22 + i * 0.13) * (i === 0 ? 1 : -1), 0);
      });
      LANES.forEach((lane, li) => {
        for (let k = 0; k < perLane; k++) {
          const i = li * perLane + k;
          const t = (offset[i]! + time * lane.speed) % LANE_LEN;
          p.set(lane.x + lane.dx * t, lane.y + Math.sin(time * 0.6 + i) * 0.8, lane.z + lane.dz * t);
          m4.compose(p, quats[li]!, one);
          cars.setMatrixAt(i, m4);
        }
      });
      cars.instanceMatrix.needsUpdate = true;
    },
  };
}
