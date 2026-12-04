import * as THREE from 'three';
import type { Track } from '../../../sim/track';
import type { City } from './city';
import { Geo, Kit, additiveFog, makeFrame, mul, neon, trackStrip, type RGB, type V3 } from './geo';
import { HOLO_UV, H_SIGN_UV, arrowTexture, chevronTexture, glowTexture, groundTexture, sidewalkTexture, vendingTexture } from './textures';

/** 弯道名 → 导向牌所在的外侧（右弯在左，左弯在右） */
const CORNERS: readonly (readonly [string, number])[] = [
  ['c1', -1],
  ['c2', -1],
  ['c3', -1],
  ['c4', 1],
  ['c5', 1],
  ['s1', 1],
  ['s2', -1],
  ['s3', 1],
  ['c6', -1],
  ['c7', 1],
  ['c8', 1],
  ['c9', 1],
  ['c10', -1],
];

/** 直道上的方向箭头：[路段, 段内比例] */
const ARROWS: readonly (readonly [string, number])[] = [
  ['main', 0.18],
  ['main', 0.8],
  ['south1', 0.25],
  ['west1', 0.08],
  ['climb', 0.5],
  ['over', 0.4],
  ['descend', 0.5],
  ['tunnel', 0.22],
  ['tunnel', 0.78],
  ['south2', 0.5],
  ['west2', 0.3],
  ['south4', 0.3],
  ['east1', 0.12],
  ['east1', 0.6],
  ['north1', 0.25],
  ['final', 0.2],
  ['final', 0.85],
];

/** 过街天桥：[路段, 段内比例] */
const OVERPASSES: readonly (readonly [string, number])[] = [
  ['south1', 0.5],
  ['east1', 0.25],
  ['east1', 0.75],
  ['north1', 0.5],
  ['west2', 0.5],
];

/**
 * 全息广告门：[路段, 段内比例, 广告编号, 面板下沿离路面的高度, 面板宽（可省略）]。
 * 省略面板宽时，面板夹在两根立柱之间，立柱在护栏外侧。
 */
const HOLO_GATES: readonly (readonly [string, number, number, number, number?])[] = [
  ['main', 0.16, 0, 12, 26],
  ['west1', 0.33, 1, 6],
  ['over', 0.2, 2, 6],
  ['tunnelIn', 0.45, 3, 6],
  ['south2', 0.5, 1, 6],
  ['east1', 0.5, 0, 6],
];

/** 立柱截面边长 */
export const HOLO_POLE = 0.7;
/** 立柱内沿离路面边缘的距离：紧贴护栏外侧，不进行车走廊 */
const POLE_CLEAR = 0.6;
/** 面板底边离路面至少这么高：追尾相机离路面 2.3–3 米，从面板下面过 */
const MIN_LIFT = 6;

export interface HoloGateSpec {
  name: string;
  s: number;
  panel: number;
  /** 路面高度与半宽 */
  roadY: number;
  hw: number;
  /** 立柱中心的横向偏移（两侧各一根）、截面边长、立柱底端高度 */
  poleD: number;
  poleW: number;
  poleBase: number;
  /** 立柱上霓虹灯管的横向偏移 */
  tubeD: number;
  panelW: number;
  panelH: number;
  /** 面板底边离路面的高度 */
  lift: number;
}

/**
 * 每座全息门的尺寸。立柱和面板都按所在位置的路面半宽算：
 * 面板再宽，立柱也不会伸进护栏以内；面板底边不会低于 MIN_LIFT。
 * 立柱一律从地面起。路面在高架上时，立柱贴着护栏正下方（桥板外沿以内）立在桥板底下。
 */
export function holoGateSpecs(track: Track, sAt: (name: string, u: number) => number, groundY: number): HoloGateSpec[] {
  const f = makeFrame();
  return HOLO_GATES.map(([name, u, panel, lift, pw]) => {
    track.frameAt(sAt(name, u), f);
    const elevated = f.y > 0.4;
    // 高架上：立柱缩在护栏厚度里（比护栏每边窄 1 cm，避免和护栏立面共面闪烁），正好在桥板外沿正下方
    const poleW = elevated ? POLE_CLEAR - 0.02 : HOLO_POLE;
    const half = elevated ? f.hw + POLE_CLEAR / 2 : Math.max(f.hw + POLE_CLEAR + HOLO_POLE / 2, pw !== undefined ? pw / 2 + 0.5 : 0);
    const panelW = 2 * half - 1;
    return {
      name,
      s: f.s,
      panel,
      roadY: f.y,
      hw: f.hw,
      poleD: half,
      poleW,
      poleBase: groundY,
      // 灯管贴在立柱朝路面的一面：地面上在立柱内沿外侧，高架上内沿与护栏内侧面齐平
      tubeD: elevated ? f.hw + 0.07 : half - (HOLO_POLE / 2 + 0.07),
      panelW,
      panelH: panelW / 2,
      lift: Math.max(lift, MIN_LIFT),
    };
  });
}

export interface StreetOpts {
  track: Track;
  kit: Kit;
  sAt: (name: string, u: number) => number;
  density: number;
  groundY: number;
  wallH: number;
  city: City;
}

/** 贴着路面的一块矩形（光斑、箭头），四角跟着赛道走，坡道上也不会陷进路面 */
export function roadQuad(geo: Geo, track: Track, s0: number, s1: number, d0: number, d1: number, c: RGB, lift = 0.06): void {
  const p = { x: 0, y: 0, z: 0 };
  const at = (s: number, d: number): V3 => {
    track.worldAt(s, d, p);
    return [p.x, p.y + lift, p.z];
  };
  // 左后 → 右后 → 右前 → 左前：从上往下看是逆时针，正面朝上
  geo.quad4(at(s0, d0), at(s0, d1), at(s1, d1), at(s1, d0), [0, 0], [1, 0], [1, 1], [0, 1], c);
}

/** 地面路段（路面高度低于 limit）的连续区间 */
function groundRuns(track: Track, limit: number): [number, number][] {
  const runs: [number, number][] = [];
  const n = track.n;
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const low = track.py[i % n]! < limit;
    if (low && start < 0) start = i;
    if (!low && start >= 0) {
      if (i - start > 4) runs.push([start * track.ds, i * track.ds]);
      start = -1;
    }
  }
  if (start >= 0 && n - start > 4) runs.push([start * track.ds, n * track.ds]);
  return runs;
}

/**
 * 街道层：地面、人行道、路灯与路面光斑、方向箭头、弯道导向牌、过街天桥、全息广告门、售货机。
 * 物件全部按赛道坐标摆放，放在护栏外侧。
 */
export interface StreetHandle {
  update(dt: number): void;
  /** 路面光斑的几何，隧道里也要往里加；加完调用 finish() 再生成网格 */
  pools: Geo;
  finish(): void;
}

export function buildStreet(o: StreetOpts): StreetHandle {
  const { track, kit, sAt, density, city } = o;
  const f = makeFrame();
  const L = track.length;
  const inTunnel = (s: number, pad: number): boolean =>
    track.features.some((ft) => ft.type === 'tunnel' && s > ft.s0 - pad && s < ft.s1 + pad);

  // ------------------------------------------------------------ 地面
  {
    const b = track.bounds;
    const size = 7000;
    const tex = kit.own(groundTexture(5));
    tex.repeat.set(size / 320, size / 320);
    const geo = kit.own(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2));
    const ground = kit.mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.35 }), 'ground');
    ground.position.set((b.minX + b.maxX) / 2, o.groundY, (b.minZ + b.maxZ) / 2);
    ground.updateMatrix();
  }

  // ------------------------------------------------------------ 低画质补桥墩
  // 赛道本体在中高画质下每隔 18 个采样点落一根桥墩，低画质不生成，这里按同样的位置补上
  if (density < 1) {
    const piers = new Geo();
    for (let i = 0; i < track.n; i += 18) {
      const h = track.py[i]! - 1.4 - o.groundY;
      if (h < 3) continue;
      piers.box(track.px[i]!, o.groundY, track.pz[i]!, track.hw[i]! * 1.1, h, 2.2, Math.atan2(track.tx[i]!, track.tz[i]!));
    }
    kit.mesh(piers, new THREE.MeshStandardMaterial({ color: 0x22242e, roughness: 0.9 }), 'piers');
  }

  // ------------------------------------------------------------ 人行道
  {
    const walk = new Geo();
    for (const [a, b] of groundRuns(track, 0.4)) {
      for (const side of [-1, 1]) {
        trackStrip(
          walk,
          track,
          a,
          b,
          4,
          (fr) => {
            const near = side * (fr.hw + 0.6);
            const far = side * (fr.hw + 4.2);
            const dl = side < 0 ? far : near;
            const dr = side < 0 ? near : far;
            return {
              a: [fr.x + fr.rx * dl, fr.y + 0.1, fr.z + fr.rz * dl],
              b: [fr.x + fr.rx * dr, fr.y + 0.1, fr.z + fr.rz * dr],
              u: fr.s / 3.6,
            };
          },
        );
      }
    }
    kit.mesh(walk, new THREE.MeshStandardMaterial({ map: kit.own(sidewalkTexture()), roughness: 0.75 }), 'sidewalk');
  }

  // ------------------------------------------------------------ 路灯 + 路面光斑
  const heads = new Geo();
  const pools = new Geo();
  {
    const spacing = density < 1 ? 72 : 36;
    let k = 0;
    for (let s = spacing / 2; s < L; s += spacing, k++) {
      if (inTunnel(s, 6)) continue;
      track.frameAt(s, f);
      const elevated = f.y > 0.4;
      const side = k % 2 === 0 ? -1 : 1;
      const H = elevated ? 6.2 : 8.6;
      const d = side * (f.hw + (elevated ? 0.35 : 1.5));
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      const y = f.y + (elevated ? 0 : 0.1);
      const yaw = Math.atan2(f.tx, f.tz);
      city.props.box(x, y, z, 0.26, H, 0.26, yaw);
      const hx = x - f.rx * side * 2.7;
      const hz = z - f.rz * side * 2.7;
      city.props.beam([x, y + H - 0.12, z], [hx, y + H - 0.12, hz], 0.16);
      const main = s < 246 || s > L - 265;
      const hex = elevated ? 0x7ff2ff : main ? 0xffe6bd : [0xff5fb8, 0x6fe9ff, 0xfff0d0][k % 3]!;
      heads.box(hx, y + H - 0.32, hz, 0.55, 0.2, 1.4, yaw, { color: neon(hex, 2.3) });
      const c = side * (f.hw - 3.4);
      roadQuad(pools, track, s - 8.5, s + 8.5, c - 6.5, c + 6.5, mul(neon(hex, 1), 0.34));
    }
  }

  // ------------------------------------------------------------ 方向箭头
  {
    const arrows = new Geo();
    const col = neon(0x22e6ff, 1.15);
    for (const [name, u] of ARROWS) {
      const s = sAt(name, u);
      for (const k of [-1, 0, 1]) {
        for (const d of [-3.5, 3.5]) {
          const sc = s + k * 9;
          roadQuad(arrows, track, sc - 2.8, sc + 2.8, d - 1.15, d + 1.15, col, 0.05);
        }
      }
    }
    const mat = additiveFog(
      new THREE.MeshBasicMaterial({
        map: kit.own(arrowTexture()),
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    kit.mesh(arrows, mat, 'road-arrows');
  }

  // ------------------------------------------------------------ 弯道导向牌
  const chevronTex = kit.own(chevronTexture());
  {
    const boards = new Geo();
    for (const [name, outer] of CORNERS) {
      const a = sAt(name, 0) - 5;
      const b = sAt(name, 1) + 5;
      trackStrip(
        boards,
        track,
        a,
        b,
        2,
        (fr) => {
          const d = outer * (fr.hw + 0.78);
          return {
            a: [fr.x + fr.rx * d, fr.y + o.wallH + 0.12, fr.z + fr.rz * d],
            b: [fr.x + fr.rx * d, fr.y + o.wallH + 1.3, fr.z + fr.rz * d],
            u: fr.s / 2.4,
          };
        },
        WHITE,
        outer < 0,
      );
    }
    kit.mesh(boards, new THREE.MeshBasicMaterial({ map: chevronTex }), 'chevrons');
  }

  // ------------------------------------------------------------ 过街天桥
  OVERPASSES.forEach(([name, u], i) => {
    const s = sAt(name, u);
    track.frameAt(s, f);
    const yaw = Math.atan2(f.tx, f.tz);
    const off = f.hw + 3.3;
    const y = f.y;
    const span = 2 * off + 2.6;
    for (const side of [-1, 1]) {
      const x = f.x + f.rx * side * off;
      const z = f.z + f.rz * side * off;
      city.props.box(x, y, z, 2.6, 10.6, 3.0, yaw);
      const col = neon(side < 0 ? 0x22e6ff : 0xff2d95, 2);
      for (const k of [-1, 1]) {
        const ex = x + f.tx * k * 1.56 - f.rx * side * 1.34;
        const ez = z + f.tz * k * 1.56 - f.rz * side * 1.34;
        city.neon.beam([ex, y + 0.4, ez], [ex, y + 10.3, ez], 0.14, col);
      }
    }
    city.props.box(f.x, y + 6.6, f.z, span, 0.9, 3.2, yaw);
    city.props.box(f.x, y + 10.3, f.z, span + 0.6, 0.25, 3.8, yaw);
    const hx = (f.rx * span) / 2;
    const hz = (f.rz * span) / 2;
    // 灯管贴着桥面 / 顶棚的前后两条边：沿前进方向前后偏移，不是横向
    for (const k of [-1, 1]) {
      const ox = f.tx * k * 1.62;
      const oz = f.tz * k * 1.62;
      const hex = k < 0 ? 0x22e6ff : 0xff2d95;
      city.neon.beam([f.x + ox - hx, y + 6.55, f.z + oz - hz], [f.x + ox + hx, y + 6.55, f.z + oz + hz], 0.18, neon(hex, 2.2));
      city.neon.beam([f.x + ox - hx, y + 7.52, f.z + oz - hz], [f.x + ox + hx, y + 7.52, f.z + oz + hz], 0.1, neon(hex, 1.8));
      city.neon.beam([f.x + ox * 1.1 - hx, y + 10.28, f.z + oz * 1.1 - hz], [f.x + ox * 1.1 + hx, y + 10.28, f.z + oz * 1.1 + hz], 0.12, neon(0xf4f6ff, 1.7));
    }
    city.signs.panel(f.x - f.tx * 1.66, y + 7.75, f.z - f.tz * 1.66, -f.tx, -f.tz, 8, 2, H_SIGN_UV[(i * 3 + 1) % H_SIGN_UV.length]!);
    city.signs.panel(f.x + f.tx * 1.66, y + 7.75, f.z + f.tz * 1.66, f.tx, f.tz, 8, 2, H_SIGN_UV[(i * 3 + 4) % H_SIGN_UV.length]!);
    roadQuad(pools, track, s - 7, s + 7, -f.hw - 1, f.hw + 1, [0.26, 0.3, 0.36]);
  });

  // ------------------------------------------------------------ 全息广告门
  for (const g of holoGateSpecs(track, sAt, o.groundY)) {
    track.frameAt(g.s, f);
    const yaw = Math.atan2(f.tx, f.tz);
    const y0 = g.roadY + g.lift;
    const top = y0 + g.panelH + 0.6;
    for (const side of [-1, 1]) {
      const x = f.x + f.rx * side * g.poleD;
      const z = f.z + f.rz * side * g.poleD;
      city.props.box(x, g.poleBase, z, g.poleW, top - g.poleBase, g.poleW, yaw);
      const ix = f.x + f.rx * side * g.tubeD;
      const iz = f.z + f.rz * side * g.tubeD;
      city.neon.beam([ix, g.roadY + 1.3, iz], [ix, y0 + g.panelH, iz], 0.14, neon(side < 0 ? 0x22e6ff : 0xff2d95, 2.1));
    }
    city.holo.panel(f.x, y0, f.z, -f.tx, -f.tz, g.panelW, g.panelH, HOLO_UV[g.panel]!);
  }

  // ------------------------------------------------------------ 售货机
  {
    const vend = new Geo();
    let k = 0;
    for (let s = 30; s < L; s += 64 / density, k++) {
      if (inTunnel(s, 10)) continue;
      track.frameAt(s, f);
      if (f.y > 0.4) continue;
      const side = k % 2 === 0 ? 1 : -1;
      const d = side * (f.hw + 3.75);
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      const nx = -side * f.rx;
      const nz = -side * f.rz;
      const yaw = Math.atan2(nx, nz);
      city.props.box(x, 0.1, z, 1.25, 1.95, 0.85, yaw, { faces: 62 });
      vend.panel(x + nx * 0.43, 0.1, z + nz * 0.43, nx, nz, 1.25, 1.95);
    }
    const mat = new THREE.MeshBasicMaterial({ map: kit.own(vendingTexture()) });
    mat.color.setRGB(1.5, 1.5, 1.5);
    kit.mesh(vend, mat, 'vending');
  }

  // ------------------------------------------------------------ 招牌光斑：底商霓虹映在湿路面上
  {
    const near = { dist: 0, y: 0, hw: 0 };
    for (const g of city.glows) {
      const px = g.x + g.nx * 2.6;
      const pz = g.z + g.nz * 2.6;
      const yaw = Math.atan2(g.nx, g.nz);
      city.field.nearest(px, pz, near);
      if (near.y > 0.4 || near.dist > near.hw + 9) continue;
      pools.floor(px, 0.17, pz, 4.6, 5.2, yaw, undefined, mul(g.color, 0.3));
    }
  }

  kit.mesh(heads, new THREE.MeshBasicMaterial({ vertexColors: true }), 'lamp-heads');
  return {
    update(dt: number): void {
      chevronTex.offset.x -= dt * 1.3;
    },
    pools,
    finish(): void {
      const mat = additiveFog(
      new THREE.MeshBasicMaterial({
        map: kit.own(glowTexture()),
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
      kit.mesh(pools, mat, 'light-pools');
    },
  };
}

const WHITE: RGB = [1, 1, 1];
