import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture } from '../../../render/textures';
import type { Track, TrackFrame } from '../../../sim/track';
import { BRIDGE, POND, SPOTS, TUNNEL, WATER_Y } from './layout';
import type { Ground } from './terrain';
import { sakuraGeo } from './trees';
import { type ColorFn, type Kit, MeshBuilder, rnd, tmpObj } from './util';

/** 路边和场内的建筑、灯笼、桥的装饰等。静态部件按区域合并成少量网格，发光部件单独一个材质。 */
export interface Props {
  update(dt: number): void;
}

const TAU = Math.PI * 2;
const C = {
  vermilion: '#d9462f',
  vermilionDark: '#a8361f',
  wood: '#8f5e3e',
  woodDark: '#573a2a',
  plaster: '#f6efe2',
  roof: '#47535f',
  roofLight: '#6d7a87',
  stone: '#c2bcb2',
  stoneDark: '#8e8981',
  gold: '#e2ba52',
  indigo: '#34508a',
  pink: '#ff8fb1',
  white: '#fffaf5',
  cream: '#fff3da',
  rope: '#3a2a22',
};

const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 8, open = false): THREE.BufferGeometry => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const sph = (r: number, ws = 8, hs = 6): THREE.BufferGeometry => new THREE.SphereGeometry(r, ws, hs);
const cone = (r: number, h: number, seg = 8, open = false): THREE.BufferGeometry => new THREE.ConeGeometry(r, h, seg, 1, open);
const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const glow = (hex: string, k = 1.5): ColorFn => {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return (_p, out) => out.copy(c);
};

const SIGNS = [
  { text: '茶', bg: '#fff6ea', fg: '#5a3b2a', border: '#ff8fb1' },
  { text: '落樱大道', bg: '#ff8fb1', fg: '#ffffff', border: '#fff6ea' },
  { text: '甘味', bg: '#fff6ea', fg: '#d9462f', border: '#d9462f' },
  { text: '神社', bg: '#fff6ea', fg: '#b23a28', border: '#5a3b2a' },
];

function drawSigns(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cw = w / 2;
  const ch = h / 2;
  SIGNS.forEach((s, i) => {
    const x = (i % 2) * cw;
    const y = Math.floor(i / 2) * ch;
    ctx.fillStyle = s.bg;
    ctx.fillRect(x, y, cw, ch);
    ctx.strokeStyle = s.border;
    ctx.lineWidth = 8;
    ctx.strokeRect(x + 8, y + 8, cw - 16, ch - 16);
    ctx.fillStyle = s.fg;
    ctx.font = `900 ${Math.round(ch * 0.56)}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.text, x + cw / 2, y + ch / 2 + 2, cw - 34);
  });
}

interface Stage {
  kit: Kit;
  scene: THREE.Object3D;
  track: Track;
  ground: Ground;
  low: boolean;
  /** solid：会投影的实体；glow：自发光；plain：不投影的小细节（灯笼的上下盖、看台上的观众） */
  groups: Map<string, { solid: MeshBuilder; glow: MeshBuilder; plain: MeshBuilder }>;
  signs: THREE.BufferGeometry[];
  cur: { x: number; y: number; z: number; rot: number };
  /** 当前摆放的物件对应的 plain 拼装器 */
  plain: MeshBuilder;
}

function place(
  st: Stage,
  group: string,
  x: number,
  y: number,
  z: number,
  rot: number,
  fn: (s: MeshBuilder, g: MeshBuilder) => void,
  scale = 1,
): void {
  let g = st.groups.get(group);
  if (!g) st.groups.set(group, (g = { solid: new MeshBuilder(), glow: new MeshBuilder(), plain: new MeshBuilder() }));
  g.solid.at(x, y, z, rot, scale);
  g.glow.at(x, y, z, rot, scale);
  g.plain.at(x, y, z, rot, scale);
  st.plain = g.plain;
  st.cur = { x, y, z, rot };
  fn(g.solid, g.glow);
}

/** 往招牌图集里加一块牌子（2:1），位置和朝向相对当前摆放的物件 */
function sign(st: Stage, cell: number, w: number, lx: number, ly: number, lz: number, lrot = 0): void {
  const geo = new THREE.PlaneGeometry(w, w / 2);
  const uv = geo.getAttribute('uv');
  const u0 = (cell % 2) * 0.5;
  const v0 = 1 - (Math.floor(cell / 2) + 1) * 0.5;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * 0.5, v0 + uv.getY(i) * 0.5);
  const { x, y, z, rot } = st.cur;
  geo.rotateY(lrot);
  geo.translate(lx, ly, lz);
  geo.rotateY(rot);
  geo.translate(x, y, z);
  st.signs.push(geo);
}

function paperLantern(g: MeshBuilder, p: MeshBuilder, x: number, y: number, z: number, color: string, r = 0.3, h = 0.6): void {
  g.add(sph(r, 7, 5), glow(color), [x, y, z], [0, 0, 0], [1, h / (2 * r), 1]);
  p.add(cyl(r * 0.5, r * 0.5, 0.08, 6, true), C.rope, [x, y + h / 2 + 0.02, z]);
  p.add(cyl(r * 0.5, r * 0.5, 0.08, 6, true), C.rope, [x, y - h / 2 - 0.02, z]);
}

function stoneLantern(s: MeshBuilder, g: MeshBuilder, x: number, z: number, y = 0): void {
  s.add(cyl(0.46, 0.52, 0.5, 6), C.stone, [x, y + 0.05, z]);
  s.add(cyl(0.17, 0.2, 1.0, 6), C.stone, [x, y + 0.78, z]);
  s.add(cyl(0.44, 0.34, 0.16, 6), C.stone, [x, y + 1.36, z]);
  g.add(box(0.34, 0.36, 0.34), glow('#ffe2a0', 1.35), [x, y + 1.62, z]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) s.add(box(0.07, 0.4, 0.07), C.stone, [x + sx * 0.19, y + 1.62, z + sz * 0.19]);
  const roof = cone(0.68, 0.42, 4);
  roof.rotateY(Math.PI / 4);
  s.add(roof, C.stoneDark, [x, y + 2.03, z]);
  s.add(sph(0.1, 6, 4), C.stoneDark, [x, y + 2.3, z]);
}

/** 木牌坊：跨过整条路，柱子在护栏外 */
function torii(st: Stage, group: string, s: number): void {
  const f = st.track.frameAt(s, frame);
  const half = f.hw + 3.2;
  const y = Math.min(st.ground.height(f.x + f.rx * half, f.z + f.rz * half), st.ground.height(f.x - f.rx * half, f.z - f.rz * half));
  place(st, group, f.x, y, f.z, Math.atan2(f.tx, f.tz), (b, g) => {
    for (const sx of [-1, 1]) {
      b.add(cyl(0.56, 0.64, 10.6, 10), C.vermilion, [sx * half, 5.1, 0]);
      b.add(cyl(0.86, 0.98, 1.5, 10), C.stoneDark, [sx * half, -0.05, 0]);
    }
    b.add(box(half * 2 + 2.8, 0.55, 0.5), C.vermilion, [0, 8.7, 0]);
    b.add(box(half * 2 + 4.4, 0.6, 0.72), C.vermilion, [0, 10.25, 0]);
    b.add(box(half * 2 + 5.8, 0.46, 1.15), C.roof, [0, 10.78, 0]);
    for (const sx of [-1, 1]) b.add(box(2.6, 0.46, 1.15), C.roof, [sx * (half + 3.4), 11.02, 0], [0, 0, sx * 0.2]);
    b.add(box(0.5, 1.0, 0.4), C.vermilion, [0, 9.48, 0]);
    // 匾额：白底上一朵五瓣樱花
    for (const sz of [-1, 1]) {
      b.add(box(1.9, 1.25, 0.14), '#fff6ea', [0, 9.5, sz * 0.3]);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU + Math.PI / 2;
        b.add(cyl(0.19, 0.19, 0.06, 8), C.pink, [Math.cos(a) * 0.34, 9.5 + Math.sin(a) * 0.34, sz * 0.4], [Math.PI / 2, 0, 0]);
      }
      b.add(cyl(0.12, 0.12, 0.07, 8), C.gold, [0, 9.5, sz * 0.41], [Math.PI / 2, 0, 0]);
    }
    const cols = ['#ff5a78', '#fff0d0', '#ff9cc0'];
    for (let i = 0; i < 7; i++) {
      const x = (i - 3) * half * 0.26;
      b.add(cyl(0.02, 0.02, 0.5, 4, true), C.rope, [x, 8.2, 0]);
      paperLantern(g, st.plain, x, 7.65, 0, cols[i % 3]!, 0.34, 0.7);
    }
  });
}

/** 横跨路面的灯笼串：两根木杆 + 垂下的绳 + 一排纸灯笼 */
function lanternString(st: Stage, group: string, s: number, count: number): void {
  const f = st.track.frameAt(s, frame);
  const d = f.hw + 2.2;
  const p0 = V(f.x - f.rx * d, 0, f.z - f.rz * d);
  const p1 = V(f.x + f.rx * d, 0, f.z + f.rz * d);
  p0.y = st.ground.height(p0.x, p0.z) - 0.3;
  p1.y = st.ground.height(p1.x, p1.z) - 0.3;
  const top = 8.7;
  place(st, group, 0, 0, 0, 0, (b, g) => {
    for (const p of [p0, p1]) b.limb(p, V(p.x, p.y + top + 0.3, p.z), 0.14, 0.1, C.woodDark, 6);
    const cols = ['#ff5a78', '#fff0d0', '#ff9cc0'];
    const N = 12;
    const at = (t: number): THREE.Vector3 => V(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t + top - 1.5 * (1 - (2 * t - 1) ** 2), p0.z + (p1.z - p0.z) * t);
    for (let i = 0; i < N; i++) b.beam(at(i / N), at((i + 1) / N), 0.045, C.rope);
    for (let i = 0; i < count; i++) {
      const p = at((i + 0.5) / count);
      paperLantern(g, st.plain, p.x, p.y - 0.5, p.z, cols[i % 3]!, 0.3, 0.62);
    }
  });
}

/** 拱廊里沿两侧树行拉的灯笼 */
function tunnelLanterns(st: Stage, group: string): void {
  const step = st.low ? 12 : 7.5;
  const cols = ['#ff9cc0', '#fff0d0', '#ff5a78'];
  for (const side of [-1, 1]) {
    let prev: THREE.Vector3 | null = null;
    let k = 0;
    for (let s = TUNNEL.s0 + 3; s <= TUNNEL.s1 - 2; s += step) {
      const f = st.track.frameAt(s, frame);
      const d = side * (f.hw + 1.7);
      const p = V(f.x + f.rx * d, st.track.heightAt(s) + 4.9, f.z + f.rz * d);
      if (prev) {
        const mid = p.clone().lerp(prev, 0.5);
        place(st, group, 0, 0, 0, 0, (b, g) => {
          b.beam(prev!, p, 0.04, C.rope);
          b.beam(prev!, mid.clone().setY(mid.y - 0.25), 0.04, C.rope);
          b.beam(mid.clone().setY(mid.y - 0.25), p, 0.04, C.rope);
          paperLantern(g, st.plain, mid.x, mid.y - 0.75, mid.z, cols[k % 3]!, 0.27, 0.56);
        });
        k++;
      }
      prev = p;
    }
  }
}

/** 竖幡：杆 + 窄长的旗面，旗面正对来车方向 */
function banner(st: Stage, group: string, s: number, side: number, color: string, emblem: boolean): void {
  const f = st.track.frameAt(s, frame);
  const d = side * (f.hw + 2.1);
  const x = f.x + f.rx * d;
  const z = f.z + f.rz * d;
  place(st, group, x, st.ground.height(x, z) - 0.2, z, Math.atan2(f.tx, f.tz), (b) => {
    b.add(cyl(0.045, 0.045, 4.7, 5, true), '#ece6dc', [0, 2.35, 0]);
    b.add(box(0.86, 0.05, 0.05), '#ece6dc', [0.4, 4.5, 0]);
    b.add(box(0.74, 3.4, 0.03), color, [0.42, 2.72, 0]);
    if (emblem) b.add(cyl(0.24, 0.24, 0.04, 12), C.white, [0.42, 3.7, 0.02], [Math.PI / 2, 0, 0]);
  });
}

function teaHouse(st: Stage): void {
  const p = SPOTS.teaHouse;
  place(st, 'start', p.x, st.ground.height(p.x, p.z) - 0.1, p.z, p.rot, (b, g) => {
    b.add(box(15, 0.9, 10), C.stone, [0, 0.05, 0]);
    b.add(box(14.4, 0.22, 9.4), C.wood, [0, 0.6, 0]);
    b.add(box(8.8, 3.1, 5.6), C.plaster, [0, 2.25, -1.3]);
    for (const x of [-6.8, -2.3, 2.3, 6.8]) {
      b.add(box(0.3, 3.3, 0.3), C.woodDark, [x, 2.35, 4.3]);
      b.add(box(0.3, 3.3, 0.3), C.woodDark, [x, 2.35, -4.3]);
    }
    for (const z of [4.3, -4.3]) b.add(box(14.2, 0.3, 0.32), C.woodDark, [0, 3.95, z]);
    for (const x of [-6.8, 6.8]) b.add(box(0.32, 0.3, 8.9), C.woodDark, [x, 3.95, 0]);
    // 内室正面：格子窗 + 门洞 + 蓝染门帘
    const zf = 1.52;
    for (let i = 0; i < 12; i++) b.add(box(0.08, 2.1, 0.06), C.woodDark, [-4.0 + i * 0.727, 2.35, zf]);
    for (const yy of [1.25, 2.35, 3.45]) b.add(box(8.8, 0.12, 0.08), C.woodDark, [0, yy, zf]);
    b.add(box(2.3, 2.4, 0.1), '#33241d', [0, 1.95, zf + 0.02]);
    for (let i = 0; i < 4; i++) b.add(box(0.52, 0.95, 0.04), C.indigo, [-0.8 + i * 0.533, 2.72, zf + 0.1]);
    // 屋顶：四坡顶 + 正脊
    b.add(box(15.4, 0.2, 11), C.woodDark, [0, 4.15, 0]);
    const roof = cyl(1.3, 10.6, 3.5, 4);
    roof.rotateY(Math.PI / 4);
    b.add(roof, C.roof, [0, 6.0, 0], [0, 0, 0], [1, 1, 0.74]);
    b.add(box(3.4, 0.4, 0.6), C.roofLight, [0, 7.85, 0]);
    // 野点伞 + 红毡长凳
    for (const [x, z] of [
      [-4.6, 7.6],
      [0, 8.4],
      [4.6, 7.6],
    ] as const) {
      b.add(cyl(0.04, 0.04, 2.6, 5, true), C.rope, [x, 1.3, z]);
      b.add(cyl(0.06, 1.6, 0.42, 14), C.vermilion, [x, 2.7, z]);
      b.add(box(1.8, 0.1, 0.62), C.vermilion, [x, 0.55, z + 0.2]);
      for (const sx of [-0.75, 0.75]) b.add(box(0.1, 0.5, 0.5), C.woodDark, [x + sx, 0.25, z + 0.2]);
    }
    for (const x of [-5.6, -1.9, 1.9, 5.6]) paperLantern(g, st.plain, x, 3.35, 4.6, Math.abs(x) > 3 ? '#ff5a78' : '#fff0d0', 0.3, 0.62);
    b.add(cyl(0.42, 0.38, 0.85, 10), C.wood, [6.1, 1.13, 2.6]);
    b.add(box(0.8, 0.6, 0.8), C.wood, [5.2, 1.0, 3.3], [0, 0.3, 0]);
    b.add(box(0.6, 0.5, 0.6), C.woodDark, [5.3, 1.55, 3.25], [0, 0.5, 0]);
    sign(st, 0, 1.7, 0, 3.5, 4.5);
    stoneLantern(b, g, -8.4, 6.8);
    stoneLantern(b, g, 8.4, 6.8);
  });
}

/** 路边小摊：条纹遮阳篷 + 灯笼 + 货品 */
function stall(st: Stage, x: number, z: number, rot: number, kind: number): void {
  place(st, 'start', x, st.ground.height(x, z), z, rot, (b, g) => {
    b.add(box(2.6, 0.9, 1.3), C.wood, [0, 0.95, 0]);
    b.add(box(2.9, 0.08, 1.6), C.woodDark, [0, 1.44, 0]);
    for (const sx of [-1, 1]) b.add(cyl(0.5, 0.5, 0.1, 12), C.rope, [sx * 1.42, 0.5, 0], [0, 0, Math.PI / 2]);
    for (const sx of [-1.3, 1.3]) for (const sz of [-0.62, 0.62]) b.add(box(0.08, 2.4, 0.08), C.woodDark, [sx, 1.9, sz]);
    for (let i = 0; i < 6; i++) b.add(box(0.48, 0.05, 2.1), i % 2 ? '#fff6f2' : C.pink, [-1.2 + i * 0.48, 3.05, 0.2], [0.2, 0, 0]);
    b.add(box(2.9, 0.22, 0.05), C.vermilion, [0, 2.78, 1.22]);
    paperLantern(g, st.plain, -1.42, 2.3, 0.95, '#ff5a78', 0.24, 0.5);
    if (kind === 0) {
      // 三色团子
      for (let i = 0; i < 5; i++) {
        const x0 = -0.9 + i * 0.45;
        b.add(box(0.025, 0.025, 0.5), C.cream, [x0, 1.56, 0.2]);
        ['#ffb3c8', '#fffaf5', '#9fd67a'].forEach((c, k) => b.add(sph(0.085, 6, 4), c, [x0, 1.56, 0.05 + k * 0.15]));
      }
    } else if (kind === 1) {
      // 棉花糖
      for (let i = 0; i < 4; i++) {
        const x0 = -0.8 + i * 0.53;
        b.add(box(0.03, 0.5, 0.03), C.cream, [x0, 1.7, 0.2]);
        b.add(sph(0.2, 7, 5), i % 2 ? '#ffd3e2' : '#ff9cc0', [x0, 2.05, 0.2], [0, 0, 0], [1, 1.25, 1]);
      }
    } else {
      // 面具
      for (let i = 0; i < 4; i++) {
        const x0 = -0.8 + i * 0.53;
        b.add(cyl(0.19, 0.19, 0.04, 10), C.white, [x0, 1.75, 0.25], [Math.PI / 2 - 0.25, 0, 0]);
        b.add(cyl(0.05, 0.05, 0.05, 6), C.vermilion, [x0, 1.7, 0.29], [Math.PI / 2 - 0.25, 0, 0]);
      }
    }
    sign(st, 2, 1.1, 0, 2.42, 1.27);
  });
}

/** 看台：五级台阶、粉色顶棚、一排小旗，台上有观众 */
function grandstand(st: Stage): void {
  const p = SPOTS.grandstand;
  const r = rnd(77);
  const shirts = ['#ff8fb1', '#ffd166', '#8ecae6', '#b8e0a8', '#f4a6c0', '#ffffff', '#c9a7e8', '#ff9f80'];
  place(st, 'start', p.x, st.ground.height(p.x, p.z) - 0.15, p.z, p.rot, (b) => {
    for (let i = 0; i < 5; i++) {
      const top = 0.55 * (i + 1);
      const z = -i * 1.25;
      b.add(box(34, top + 0.4, 1.25), '#d9d2c8', [0, (top - 0.4) / 2, z]);
      for (let k = 0; k < 10; k++) b.add(box(3.3, 0.08, 0.55), (k + i) % 2 ? '#fff6f2' : '#ff9dbb', [-15.3 + k * 3.4, top + 0.04, z]);
      for (let k = 0; k < 17; k++) {
        if (r() < (st.low ? 0.55 : 0.25)) continue;
        const x = -16 + r() * 32;
        st.plain.add(cyl(0.16, 0.2, 0.56, 6, true), shirts[Math.floor(r() * shirts.length)]!, [x, top + 0.36, z]);
        st.plain.add(sph(0.15, 6, 4), '#f2d3bd', [x, top + 0.8, z]);
      }
    }
    b.add(box(34.4, 5.6, 0.3), C.plaster, [0, 2.6, -6.4]);
    for (const sx of [-1, 1]) b.add(box(0.3, 3.8, 6.7), C.wood, [sx * 17.15, 1.7, -3.1]);
    b.add(box(35.4, 0.22, 8.8), C.pink, [0, 6.55, -2.6], [-0.1, 0, 0]);
    b.add(box(35.4, 0.55, 0.16), C.white, [0, 7.05, 1.75]);
    for (let i = 0; i < 6; i++) b.add(box(0.24, 6.3, 0.24), C.woodDark, [-16.8 + i * 6.72, 3.15, -6.2]);
    for (const sx of [-1, 1]) b.add(box(0.24, 6.9, 0.24), C.woodDark, [sx * 17.3, 3.45, 1.5]);
    const flags = ['#ff5a78', '#fff0d0', '#ffd166', '#8fd3ff'];
    for (let i = 0; i < 12; i++) {
      const x = -16.5 + i * 3;
      b.add(box(0.04, 0.9, 0.04), C.white, [x, 7.7, 1.75]);
      b.add(box(0.7, 0.42, 0.03), flags[i % 4]!, [x + 0.37, 7.9, 1.75]);
    }
  });
}

/** 风车：八角塔身 + 旋转的四叶风翼 */
function windmill(st: Stage): { hub: THREE.Group; blades: THREE.Mesh } {
  const p = SPOTS.windmill;
  const y = st.ground.height(p.x, p.z) - 0.2;
  place(st, 'infield', p.x, y, p.z, p.rot, (b) => {
    b.add(cyl(1.7, 2.7, 9.6, 8), C.plaster, [0, 4.8, 0]);
    b.add(cyl(2.36, 2.42, 0.28, 8), C.wood, [0, 3.1, 0]);
    b.add(cyl(1.98, 2.04, 0.28, 8), C.wood, [0, 6.3, 0]);
    b.add(box(1.0, 1.9, 0.2), C.woodDark, [0, 0.95, 2.55]);
    b.add(box(0.6, 0.7, 0.15), '#5b6b7a', [0, 5.0, 2.12]);
    b.add(box(0.55, 0.65, 0.15), '#5b6b7a', [0, 7.5, 1.84]);
    b.add(cone(2.25, 2.3, 8), C.roof, [0, 10.75, 0]);
    b.add(cyl(0.26, 0.26, 1.5, 8), C.woodDark, [0, 9.7, 2.2], [Math.PI / 2, 0, 0]);
    b.add(cyl(3.3, 3.5, 0.9, 8), C.stone, [0, 0.2, 0]);
    b.add(cyl(2.9, 2.9, 0.14, 8), C.wood, [0, 3.6, 0]);
  }, 1.3);
  const mb = new MeshBuilder();
  mb.add(cyl(0.42, 0.42, 0.4, 8), C.woodDark, [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const cx = Math.cos(a);
    const sy = Math.sin(a);
    mb.add(box(0.2, 6.6, 0.14), C.woodDark, [-sy * 3.4, cx * 3.4, 0.1], [0, 0, a]);
    mb.add(box(1.3, 5.2, 0.05), C.cream, [-sy * 3.7 + cx * 0.75, cx * 3.7 + sy * 0.75, 0.14], [0, 0, a]);
    for (let j = 0; j < 4; j++) {
      const t = 1.4 + j * 1.5;
      mb.add(box(1.34, 0.07, 0.08), C.wood, [-sy * t + cx * 0.75, cx * t + sy * 0.75, 0.17], [0, 0, a]);
    }
  }
  const geo = st.kit.own(mb.build());
  const mat = st.kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  const blades = new THREE.Mesh(geo, mat);
  blades.castShadow = true;
  const hub = new THREE.Group();
  hub.position.set(p.x + Math.sin(p.rot) * 3.9, y + 12.6, p.z + Math.cos(p.rot) * 3.9);
  hub.rotation.y = p.rot;
  hub.scale.setScalar(1.3);
  hub.add(blades);
  st.kit.add(st.scene, hub);
  return { hub, blades };
}

/** 五重塔：朱红塔身、白墙、深色飞檐、金色相轮 */
function pagoda(st: Stage): void {
  const p = SPOTS.pagoda;
  place(st, 'infield', p.x, st.ground.height(p.x, p.z) - 0.3, p.z, 0.4, (b) => {
    b.add(box(11.5, 1.6, 11.5), C.stone, [0, 0.3, 0]);
    for (let i = 0; i < 5; i++) {
      const w = 5.6 - i * 0.62;
      const y0 = 1.1 + i * 4.1;
      b.add(box(w + 1.1, 0.16, w + 1.1), C.woodDark, [0, y0 + 0.08, 0]);
      b.add(box(w, 3.0, w), C.vermilion, [0, y0 + 1.6, 0]);
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const off = w / 2 + 0.03;
        b.add(box(w * 0.62, 1.7, 0.08), C.plaster, [Math.sin(a) * off, y0 + 1.65, Math.cos(a) * off], [0, a, 0]);
        b.add(box(w * 0.66, 0.12, 0.1), C.woodDark, [Math.sin(a) * off, y0 + 2.6, Math.cos(a) * off], [0, a, 0]);
      }
      const roof = cyl(w * 0.6, w * 1.34, 1.2, 4);
      roof.rotateY(Math.PI / 4);
      b.add(roof, C.roof, [0, y0 + 3.7, 0]);
      b.add(box(w * 1.96, 0.14, w * 1.96), C.vermilionDark, [0, y0 + 3.08, 0]);
      // 翘角
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add(box(1.0, 0.14, 0.5), C.roof, [sx * w * 0.93, y0 + 3.32, sz * w * 0.93], [0, sx * sz > 0 ? -Math.PI / 4 : Math.PI / 4, sx * -0.35]);
    }
    const top = 1.1 + 5 * 4.1;
    const cap = cone(3.0, 2.0, 4);
    cap.rotateY(Math.PI / 4);
    b.add(cap, C.roof, [0, top + 1.0, 0]);
    b.add(cyl(0.09, 0.14, 5.2, 6, true), C.gold, [0, top + 4.4, 0]);
    for (let k = 0; k < 6; k++) b.add(cyl(0.36 - k * 0.03, 0.36 - k * 0.03, 0.09, 8), C.gold, [0, top + 2.6 + k * 0.6, 0]);
  });
}

/** 小神社：石台上的木祠 + 迷你鸟居 */
function shrine(st: Stage): void {
  const p = SPOTS.shrine;
  place(st, 'hairpin', p.x, st.ground.height(p.x, p.z) - 0.1, p.z, p.rot, (b, g) => {
    b.add(box(3.4, 0.9, 3.4), C.stone, [0, 0.25, 0]);
    b.add(box(1.7, 1.5, 1.7), C.wood, [0, 1.45, 0]);
    b.add(box(0.7, 0.9, 0.06), '#33241d', [0, 1.35, 0.86]);
    for (const sx of [-1, 1]) b.add(box(1.25, 0.12, 2.5), C.roof, [sx * 0.56, 2.5, 0], [0, 0, sx * -0.6]);
    b.add(box(0.16, 0.16, 2.6), C.roofLight, [0, 2.86, 0]);
    b.add(box(1.0, 0.5, 0.5), C.woodDark, [0, 0.95, 1.3]);
    for (const sx of [-1, 1]) b.add(cyl(0.11, 0.13, 3.0, 8), C.vermilion, [sx * 1.5, 1.5, 4.2]);
    b.add(box(3.9, 0.16, 0.2), C.vermilion, [0, 2.75, 4.2]);
    b.add(box(4.4, 0.14, 0.3), C.roof, [0, 3.08, 4.2]);
    b.add(box(3.3, 0.12, 0.14), C.vermilion, [0, 2.3, 4.2]);
    stoneLantern(b, g, -2.6, 2.6);
    stoneLantern(b, g, 2.6, 2.6);
    sign(st, 3, 1.0, 0, 2.05, 0.9);
  });
}

/** 池心岛上的六角亭 */
function pavilion(st: Stage): void {
  const p = SPOTS.pavilion;
  place(st, 'infield', p.x, st.ground.height(p.x, p.z) - 0.1, p.z, 0.3, (b, g) => {
    b.add(cyl(3.3, 3.5, 0.5, 6), C.stone, [0, 0.15, 0]);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      b.add(cyl(0.12, 0.12, 2.7, 6, true), C.vermilion, [Math.cos(a) * 2.75, 1.75, Math.sin(a) * 2.75]);
    }
    b.add(cyl(3.1, 3.1, 0.14, 6), C.vermilionDark, [0, 3.1, 0]);
    b.add(cone(4.3, 1.9, 6), C.roof, [0, 4.1, 0]);
    b.add(sph(0.22, 6, 4), C.gold, [0, 5.15, 0]);
    stoneLantern(b, g, 3.6, -4.2);
    paperLantern(g, st.plain, 0, 2.6, 0, '#ff9cc0', 0.36, 0.74);
  });
}

/** 池边的木栈桥和小船 */
function pierAndBoat(st: Stage): void {
  // 栈桥在河道入池口的东侧：x 再往西就落在河道里，桥头接不到岸
  const x = POND.x + 26;
  const z0 = POND.z + 50;
  const z1 = POND.z + 30;
  const deck = WATER_Y + 0.75;
  place(st, 'infield', 0, 0, 0, 0, (b) => {
    b.add(box(2.2, 0.14, z0 - z1), C.wood, [x, deck, (z0 + z1) / 2]);
    for (let z = z1 + 1; z < z0; z += 3.2) for (const sx of [-1, 1]) b.add(cyl(0.1, 0.1, 2.6, 6, true), C.woodDark, [x + sx * 0.95, deck - 1.3, z]);
    for (const sx of [-1, 1]) b.add(box(0.08, 0.08, z0 - z1), C.woodDark, [x + sx * 1.05, deck + 0.75, (z0 + z1) / 2]);
    for (let z = z1 + 1; z < z0; z += 3.2) for (const sx of [-1, 1]) b.add(box(0.08, 0.8, 0.08), C.woodDark, [x + sx * 1.05, deck + 0.4, z]);
  });
  place(st, 'infield', POND.x + 20, WATER_Y + 0.12, POND.z + 10, 0.7, (b) => {
    b.add(box(1.3, 0.45, 3.2), C.wood, [0, 0.12, 0]);
    for (const sz of [-1, 1]) b.add(box(1.3, 0.45, 1.3), C.wood, [0, 0.22, sz * 1.95], [sz * -0.28, 0, 0]);
    b.add(box(1.1, 0.08, 0.4), C.woodDark, [0, 0.4, 0.4]);
    b.add(cyl(0.03, 0.03, 3.4, 5, true), C.woodDark, [0.3, 1.0, -0.8], [0.5, 0, 0.2]);
  });
}

/** 桥：朱红栏杆、桥头石柱、桥下的拱肋 */
function bridgeDressing(st: Stage): void {
  const t = st.track;
  place(st, 'bridge', 0, 0, 0, 0, (b, g) => {
    for (const side of [-1, 1]) {
      let prev: THREE.Vector3 | null = null;
      let prevMid: THREE.Vector3 | null = null;
      let prevArch: THREE.Vector3 | null = null;
      const N = 14;
      for (let i = 0; i <= N; i++) {
        const s = BRIDGE.s0 - 8 + ((BRIDGE.s1 - BRIDGE.s0 + 16) * i) / N;
        const f = t.frameAt(s, frame);
        const d = side * (f.hw + 1.3);
        const base = V(f.x + f.rx * d, t.heightAt(s), f.z + f.rz * d);
        b.add(box(0.32, 1.7, 0.32), C.vermilion, [base.x, base.y + 0.7, base.z], [0, Math.atan2(f.tx, f.tz), 0]);
        b.add(sph(0.2, 6, 4), '#4a3f38', [base.x, base.y + 1.68, base.z]);
        const top = base.clone().setY(base.y + 1.3);
        const mid = base.clone().setY(base.y + 0.72);
        if (prev && prevMid) {
          b.beam(prev, top, 0.17, C.vermilion);
          b.beam(prevMid, mid, 0.1, C.vermilion);
        }
        prev = top;
        prevMid = mid;

        // 拱肋：从两岸的地面拱到桥面底
        if (i >= 1 && i <= N - 1) {
          const u = (i - 1) / (N - 2);
          const under = t.heightAt(s) - 1.45;
          const da = side * (f.hw - 0.9);
          const arch = V(f.x + f.rx * da, -0.4 + (under - 0.5 + 0.4) * Math.sin(Math.PI * u) ** 0.75, f.z + f.rz * da);
          if (prevArch) b.beam(prevArch, arch, 0.8, C.vermilionDark, 0.9);
          if (under - arch.y > 0.5) b.beam(arch, V(arch.x, under, arch.z), 0.24, C.vermilionDark);
          if (side === 1) b.beam(arch, V(2 * f.x - arch.x, arch.y, 2 * f.z - arch.z), 0.3, C.vermilionDark);
          prevArch = arch;
        }
      }
      // 桥头石柱 + 柱顶灯
      for (const s of [BRIDGE.s0 - 11, BRIDGE.s1 + 11]) {
        const f = t.frameAt(s, frame);
        const d = side * (f.hw + 2.1);
        const x = f.x + f.rx * d;
        const z = f.z + f.rz * d;
        const y = st.ground.height(x, z);
        b.add(box(1.1, 3.2, 1.1), C.stone, [x, y + 1.2, z], [0, Math.atan2(f.tx, f.tz), 0]);
        b.add(box(1.35, 0.2, 1.35), C.stoneDark, [x, y + 2.9, z], [0, Math.atan2(f.tx, f.tz), 0]);
        g.add(box(0.6, 0.7, 0.6), glow('#ffe2a0', 1.4), [x, y + 3.35, z]);
        const cap = cone(0.8, 0.5, 4);
        cap.rotateY(Math.PI / 4 + Math.atan2(f.tx, f.tz));
        b.add(cap, C.stoneDark, [x, y + 3.95, z]);
        const dl = side * (f.hw + 4.8);
        const lx = f.x + f.rx * dl;
        const lz = f.z + f.rz * dl;
        stoneLantern(b, g, lx, lz, st.ground.height(lx, lz) - 0.1);
      }
    }
  });
}

/** 发卡弯心的千年樱：放大的樱花树，腰上系着注连绳，围一圈石灯笼 */
function giantTree(st: Stage): void {
  const p = SPOTS.giantTree;
  const y = st.ground.height(p.x, p.z) - 0.4;
  const mat = st.kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  const tree = new THREE.Mesh(st.kit.own(sakuraGeo(11, st.low ? 2 : 1)), mat);
  tree.position.set(p.x, y, p.z);
  tree.scale.setScalar(2.7);
  tree.rotation.y = 1.1;
  tree.castShadow = true;
  tree.receiveShadow = true;
  st.kit.add(st.scene, tree);
  place(st, 'hairpin', p.x, y, p.z, 0, (b, g) => {
    const rope = new THREE.TorusGeometry(1.02, 0.1, 6, 18);
    rope.rotateX(Math.PI / 2);
    b.add(rope, C.white, [0, 1.7, 0]);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU;
      b.add(box(0.16, 0.5, 0.03), C.white, [Math.cos(a) * 1.1, 1.38, Math.sin(a) * 1.1], [0, -a + Math.PI / 2, 0]);
    }
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.2;
      const lx = Math.cos(a) * 9.5;
      const lz = Math.sin(a) * 9.5;
      stoneLantern(b, g, lx, lz, st.ground.height(p.x + lx, p.z + lz) - y - 0.1);
    }
  });
}

/** 远处的热气球 */
function balloons(st: Stage): THREE.Mesh {
  const mb = new MeshBuilder();
  const spots = [
    { x: 430, y: 150, z: 640, a: '#ff8fb1', b: '#fffaf5' },
    { x: -250, y: 205, z: 520, a: '#ffd166', b: '#ff8fb1' },
    { x: 660, y: 120, z: -360, a: '#8fd3ff', b: '#fffaf5' },
  ];
  for (const s of spots) {
    const ca = new THREE.Color(s.a);
    const cb = new THREE.Color(s.b);
    mb.add(
      sph(9, 12, 9),
      (p, out) => out.copy(Math.floor(((Math.atan2(p.z - s.z, p.x - s.x) + Math.PI) / TAU) * 8) % 2 ? ca : cb),
      [s.x, s.y, s.z],
      [0, 0, 0],
      [1, 1.18, 1],
    );
    mb.add(cyl(2.2, 1.3, 3.2, 10, true), s.a, [s.x, s.y - 11.2, s.z]);
    mb.add(box(1.6, 1.2, 1.6), C.wood, [s.x, s.y - 15, s.z]);
  }
  const mat = st.kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
  const mesh = new THREE.Mesh(st.kit.own(mb.build()), mat);
  st.kit.add(st.scene, mesh);
  return mesh;
}

/** 起点旁的路牌 */
function startSign(st: Stage): void {
  const x = 17.5;
  const z = 16;
  place(st, 'start', x, st.ground.height(x, z) - 0.2, z, Math.PI, (b) => {
    for (const sx of [-1, 1]) b.add(box(0.22, 3.0, 0.22), C.woodDark, [sx * 2.3, 1.5, 0]);
    b.add(box(5.2, 1.5, 0.14), C.wood, [0, 2.3, 0]);
    b.add(box(5.6, 0.2, 0.4), C.roof, [0, 3.15, 0]);
    sign(st, 1, 4.6, 0, 2.3, 0.09);
  });
}

function pinwheelGeo(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const cols = ['#ff7fae', '#fffaf5', '#ffd166', '#8fd3ff'].map((c) => new THREE.Color(c));
  for (let k = 0; k < 4; k++) {
    const a0 = (k * Math.PI) / 2;
    const a1 = a0 + 1.2;
    pos.push(0, 0, 0.05, Math.cos(a0) * 0.85, Math.sin(a0) * 0.85, 0, Math.cos(a1) * 0.44, Math.sin(a1) * 0.44, 0);
    for (let i = 0; i < 3; i++) {
      col.push(cols[k]!.r, cols[k]!.g, cols[k]!.b);
      nrm.push(0, 0, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

const frame: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 10, curv: 0 };
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

export function buildProps(scene: THREE.Object3D, track: Track, ground: Ground, kit: Kit, low: boolean): Props {
  const st: Stage = { kit, scene, track, ground, low, groups: new Map(), signs: [], cur: { x: 0, y: 0, z: 0, rot: 0 }, plain: new MeshBuilder() };
  const L = track.length;
  const at = (s: number): number => ((s % L) + L) % L;

  // ---- 起点区
  torii(st, 'start', at(-52));
  torii(st, 'start', at(-197));
  for (const s of [-32, 28, 60, 92]) lanternString(st, 'start', at(s), low ? 5 : 9);
  tunnelLanterns(st, 'start');
  teaHouse(st);
  grandstand(st);
  startSign(st);
  [-34, -20, -6].forEach((z, k) => stall(st, 20.5, z, -Math.PI / 2, k));
  const flagCols = [C.pink, '#fffaf5', '#b48ad6', C.vermilion];
  for (let i = 0; i < 9; i++) {
    banner(st, 'start', at(8 + i * 15), -1, flagCols[i % 4]!, i % 2 === 0);
    if (i > 0) banner(st, 'start', at(8 + i * 15), 1, flagCols[(i + 2) % 4]!, i % 2 === 1);
  }

  // ---- 桥
  bridgeDressing(st);

  // ---- 场内
  pagoda(st);
  pavilion(st);
  pierAndBoat(st);
  const mill = windmill(st);

  // ---- 发卡区
  shrine(st);
  giantTree(st);
  for (let i = 0; i < 7; i++) {
    banner(st, 'hairpin', at(1215 + i * 13), i % 2 ? 1 : -1, flagCols[i % 4]!, i % 2 === 0);
    banner(st, 'hairpin', at(1392 + i * 13), i % 2 ? -1 : 1, flagCols[(i + 1) % 4]!, i % 2 === 1);
  }
  for (let i = 0; i < 5; i++) banner(st, 'back', at(1560 + i * 17), i % 2 ? 1 : -1, flagCols[(i + 2) % 4]!, i % 2 === 0);

  // ---- 后直道：纸风车
  const wheels: { x: number; y: number; z: number; yaw: number; speed: number; phase: number }[] = [];
  place(st, 'back', 0, 0, 0, 0, (b) => {
    for (let s = 722, i = 0; s < 958; s += low ? 16 : 9, i++) {
      const f = track.frameAt(s, frame);
      const side = i % 2 ? 1 : -1;
      const d = side * (f.hw + 1.9);
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      const y = ground.height(x, z);
      b.add(cyl(0.04, 0.04, 3.0, 5, true), '#f2ede4', [x, y + 1.45, z]);
      wheels.push({ x, y: y + 2.9, z, yaw: Math.atan2(-side * f.rx, -side * f.rz), speed: 4 + (i % 5) * 0.9, phase: i * 1.7 });
    }
  });
  const wheelMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }));
  const wheelMesh = kit.own(new THREE.InstancedMesh(kit.own(pinwheelGeo()), wheelMat, wheels.length));
  wheelMesh.frustumCulled = false;
  kit.add(scene, wheelMesh);

  const balloonMesh = balloons(st);

  // ---- 合并出网格
  const solidMat = kit.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }));
  const glowMat = kit.own(new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.4, 1.4, 1.4) }));
  for (const [name, grp] of st.groups) {
    const solid = new THREE.Mesh(kit.own(grp.solid.build()), solidMat);
    solid.name = `props-${name}`;
    solid.castShadow = true;
    solid.receiveShadow = true;
    kit.add(scene, solid);
    if (!grp.glow.empty) kit.add(scene, new THREE.Mesh(kit.own(grp.glow.build()), glowMat));
    if (!grp.plain.empty) {
      const plain = new THREE.Mesh(kit.own(grp.plain.build()), solidMat);
      plain.name = `props-plain-${name}`;
      plain.receiveShadow = true;
      kit.add(scene, plain);
    }
  }
  if (st.signs.length) {
    const geo = kit.own(mergeGeometries(st.signs, false)!);
    for (const s of st.signs) s.dispose();
    const mat = kit.own(new THREE.MeshStandardMaterial({ map: kit.own(canvasTexture(512, 256, drawSigns, { anisotropy: 8 })), roughness: 0.8 }));
    kit.add(scene, new THREE.Mesh(geo, mat));
  }

  let t = 0;
  const spin = (): void => {
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i]!;
      tmpObj.position.set(w.x, w.y, w.z);
      tmpObj.quaternion.copy(_q.setFromAxisAngle(_axisY, w.yaw)).multiply(_q2.setFromAxisAngle(_axisZ, w.phase + t * w.speed));
      tmpObj.scale.setScalar(1);
      tmpObj.updateMatrix();
      wheelMesh.setMatrixAt(i, tmpObj.matrix);
    }
    wheelMesh.instanceMatrix.needsUpdate = true;
  };
  spin();

  return {
    update(dt: number): void {
      t += dt;
      mill.blades.rotation.z -= dt * 0.9;
      balloonMesh.position.y = Math.sin(t * 0.25) * 3;
      spin();
    },
  };
}
