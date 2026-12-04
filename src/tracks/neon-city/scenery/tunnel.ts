import * as THREE from 'three';
import type { Rng } from '../../../core/rng';
import type { Track } from '../../../sim/track';
import { Geo, Kit, makeFrame, neon, trackStrip, type TrackFrameLike, type V3 } from './geo';
import { roadQuad } from './street';
import { tunnelTexture } from './textures';

const H1 = 4.6; // 侧墙直段高度
const H2 = 6.0; // 顶板高度
const CH = 1.3; // 顶部倒角宽度
const OUT = 1.6; // 外壳厚度
const OH = 8.4; // 隧道顶板高度
const FULL: readonly [number, number, number, number] = [0, 0, 1, 1];

/**
 * 隧道：内壁 + 顶板 + 外壳 + 两端洞门。沿赛道坐标一段段拉出来，所以弯道隧道也成立。
 * 洞内两条连续灯带（左青右洋红）加一排顶灯，进出洞口各一圈霓虹轮廓。
 */
export function buildTunnel(track: Track, kit: Kit, rng: Rng, groundY: number, pools: Geo): void {
  const ft = track.features.find((f) => f.type === 'tunnel');
  if (!ft || ft.type !== 'tunnel') return;
  const a = ft.s0 - 2.5;
  const b = ft.s1 + 2.5;
  const shell = new Geo();
  const lights = new Geo();
  const props = new Geo();
  const f = makeFrame();
  const P = (fr: TrackFrameLike, d: number, y: number): V3 => [fr.x + fr.rx * d, fr.y + y, fr.z + fr.rz * d];
  const W = (fr: TrackFrameLike): number => fr.hw + 1.0;

  // ------------------------------------------------------------ 内壁
  trackStrip(shell, track, a, b, 4, (fr) => ({ a: P(fr, -W(fr), 0), b: P(fr, -W(fr), H1), u: fr.s / 4 }), undefined, true);
  trackStrip(shell, track, a, b, 4, (fr) => ({ a: P(fr, -W(fr), H1), b: P(fr, -W(fr) + CH, H2), u: fr.s / 4 }), undefined, true);
  trackStrip(shell, track, a, b, 4, (fr) => ({ a: P(fr, -W(fr) + CH, H2), b: P(fr, W(fr) - CH, H2), u: fr.s / 4 }), undefined, true);
  trackStrip(shell, track, a, b, 4, (fr) => ({ a: P(fr, W(fr) - CH, H2), b: P(fr, W(fr), H1), u: fr.s / 4 }), undefined, true);
  trackStrip(shell, track, a, b, 4, (fr) => ({ a: P(fr, W(fr), 0), b: P(fr, W(fr), H1), u: fr.s / 4 }));

  // ------------------------------------------------------------ 外壳
  const OW = (fr: TrackFrameLike): number => W(fr) + OUT;
  trackStrip(shell, track, a, b, 6, (fr) => ({ a: P(fr, -OW(fr), groundY - fr.y), b: P(fr, -OW(fr), OH), u: fr.s / 6 }));
  trackStrip(shell, track, a, b, 6, (fr) => ({ a: P(fr, OW(fr), groundY - fr.y), b: P(fr, OW(fr), OH), u: fr.s / 6 }), undefined, true);
  trackStrip(shell, track, a, b, 6, (fr) => ({ a: P(fr, -OW(fr), OH), b: P(fr, OW(fr), OH), u: fr.s / 6 }));

  // ------------------------------------------------------------ 洞门
  const portal = (s: number, front: boolean, hex: number): void => {
    track.frameAt(s, f);
    const w = W(f);
    const ow = w + OUT;
    const gy = groundY - f.y;
    const Q = (p0: readonly [number, number], p1: readonly [number, number], p2: readonly [number, number], p3: readonly [number, number]): void => {
      const v0 = P(f, p0[0], p0[1]);
      const v1 = P(f, p1[0], p1[1]);
      const v2 = P(f, p2[0], p2[1]);
      const v3 = P(f, p3[0], p3[1]);
      if (front) shell.quad(v0, v1, v2, v3, FULL);
      else shell.quad(v1, v0, v3, v2, FULL);
    };
    const T = (p0: readonly [number, number], p1: readonly [number, number], p2: readonly [number, number]): void => {
      const v0 = P(f, p0[0], p0[1]);
      const v1 = P(f, p1[0], p1[1]);
      const v2 = P(f, p2[0], p2[1]);
      if (front) shell.tri(v0, v1, v2, [0, 0], [1, 0], [0, 1]);
      else shell.tri(v0, v2, v1, [0, 0], [0, 1], [1, 0]);
    };
    Q([-ow, gy], [-w, gy], [-w, OH], [-ow, OH]);
    Q([w, gy], [ow, gy], [ow, OH], [w, OH]);
    Q([-w, H2], [w, H2], [w, OH], [-w, OH]);
    T([-w, H1], [-w + CH, H2], [-w, H2]);
    T([w - CH, H2], [w, H1], [w, H2]);
    // 洞口霓虹轮廓
    const dir = front ? -1 : 1;
    const pts: readonly (readonly [number, number])[] = [
      [-w, 0],
      [-w, H1],
      [-w + CH, H2],
      [w - CH, H2],
      [w, H1],
      [w, 0],
    ];
    const col = neon(hex, 2.3);
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[i]!;
      const p1 = pts[i + 1]!;
      const off = (p: readonly [number, number]): V3 => [f.x + f.rx * p[0] + f.tx * dir * 0.25, f.y + p[1], f.z + f.rz * p[0] + f.tz * dir * 0.25];
      lights.beam(off(p0), off(p1), 0.34, col);
    }
  };
  portal(a, true, 0x22e6ff);
  portal(b, false, 0xff2d95);

  // ------------------------------------------------------------ 洞内灯带与顶灯
  const f1 = makeFrame();
  for (let s = a; s < b - 0.5; s += 6) {
    track.frameAt(s, f);
    track.frameAt(Math.min(b, s + 6), f1);
    for (const side of [-1, 1]) {
      const d = side * (W(f) - CH / 2 - 0.1);
      const y = (H1 + H2) / 2 - 0.1;
      lights.beam(P(f, d, y), P(f1, d, y), 0.22, neon(side < 0 ? 0x22e6ff : 0xff2d95, 2.1));
    }
  }
  for (let s = a + 6; s < b; s += 12) {
    track.frameAt(s, f);
    lights.beam(P(f, -W(f) + CH + 0.5, H2 - 0.18), P(f, W(f) - CH - 0.5, H2 - 0.18), 0.3, neon(0xcfe8ff, 2.4));
    // 侧墙上的竖灯条和顶灯对齐成一框，隧道里跑起来有很强的速度感
    for (const side of [-1, 1]) {
      const d = side * (W(f) - 0.12);
      lights.beam(P(f, d, 1.4), P(f, d, H1 - 0.3), 0.24, neon(side < 0 ? 0x22e6ff : 0xff2d95, 1.9));
    }
    roadQuad(pools, track, s - 6, s + 6, -f.hw, f.hw, [0.2, 0.24, 0.3]);
  }

  // ------------------------------------------------------------ 屋顶设备与檐口灯管
  for (let s = a + 8; s < b; s += 22) {
    track.frameAt(s, f);
    const d = rng.range(-4, 4);
    props.box(f.x + f.rx * d, f.y + OH, f.z + f.rz * d, rng.range(2, 3.4), rng.range(1.2, 2.2), rng.range(2, 4), Math.atan2(f.tx, f.tz));
  }
  for (let s = a; s < b - 0.5; s += 8) {
    track.frameAt(s, f);
    track.frameAt(Math.min(b, s + 8), f1);
    for (const side of [-1, 1]) {
      const d = side * (OW(f) - 0.25);
      lights.beam(P(f, d, OH + 0.12), P(f1, d, OH + 0.12), 0.26, neon(side < 0 ? 0x22e6ff : 0xff2d95, 1.8));
    }
  }

  const tex = kit.own(tunnelTexture(9));
  kit.mesh(
    shell,
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, metalness: 0.1, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.4 }),
    'tunnel',
  );
  kit.mesh(lights, new THREE.MeshBasicMaterial({ vertexColors: true }), 'tunnel-lights');
  kit.mesh(props, new THREE.MeshStandardMaterial({ color: 0x1b1e2a, roughness: 0.7, metalness: 0.3 }), 'tunnel-props');
}

