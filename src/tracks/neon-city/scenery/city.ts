import * as THREE from 'three';
import { Rng } from '../../../core/rng';
import type { Track } from '../../../sim/track';
import { Geo, Kit, Lots, TrackField, additiveFog, makeFrame, mul, neon, type Footprint, type RGB, type UVRect, type V3 } from './geo';
import {
  BAY_W,
  FLOOR_H,
  H_SIGN_UV,
  HOLO_UV,
  S_SIGN_UV,
  SHOP_TILE_M,
  V_SIGN_UV,
  WINDOW_COLS,
  WINDOW_ROWS,
  WINDOW_STYLE_COUNT,
  holoAtlas,
  shopTexture,
  signAtlas,
  skylineTexture,
  windowTexture,
} from './textures';

/** 霓虹主色：洋红、青、紫、黄、橙、绿、蓝 */
export const NEON = [0xff2d95, 0x22e6ff, 0x9a6bff, 0xffd23f, 0xff7a1a, 0x3dff8a, 0x4d8dff];

/** 招牌图集里每块招牌的主色（给路面光斑用） */
const H_SIGN_HEX = [0xff2d95, 0x22e6ff, 0x9a6bff, 0xffd23f, 0x4d8dff, 0x3dff8a, 0xff4d4d, 0xff2d95];
const V_SIGN_HEX = [0x22e6ff, 0xff7ad9, 0xffd23f, 0x3dff8a, 0xff7a1a, 0x9a6bff, 0x22e6ff, 0xff4d4d];

const HUES: RGB[] = [
  [1, 1, 1],
  [0.82, 0.9, 1.18],
  [1.12, 0.88, 1.1],
  [0.8, 1.05, 1.05],
  [1.05, 1.0, 0.9],
];
const ROOF: RGB = [0.05, 0.055, 0.08];
const SHOP_H = 4.4;

/** 城市分区：离中心越近楼越高 */
const ZONES = [
  { x: 150, z: 85, r: 150, h: 150 },
  { x: -40, z: -100, r: 140, h: 70 },
  { x: -420, z: 30, r: 160, h: 60 },
  { x: 340, z: -70, r: 130, h: 80 },
  { x: -300, z: 260, r: 120, h: 60 },
];

interface Building extends Footprint {
  h: number;
  style: number;
  /** 沿街楼：底层是底商，正面朝赛道 */
  street: boolean;
  tier: boolean;
}

export interface GlowSpot {
  x: number;
  z: number;
  nx: number;
  nz: number;
  color: RGB;
}

/**
 * 城市建筑：沿街楼 + 街区填充 + 远景天际线 + 地标塔。
 * 所有楼按窗户配色合并成几个大网格，一次绘制。
 */
export class City {
  readonly walls: Geo[] = Array.from({ length: WINDOW_STYLE_COUNT }, () => new Geo());
  /** 远景天际线 */
  readonly far = new Geo();
  readonly roofs = new Geo();
  readonly props = new Geo();
  readonly neon = new Geo();
  readonly signs = new Geo();
  readonly shops = new Geo();
  readonly holo = new Geo();
  readonly beacons = new Geo();
  readonly lots = new Lots();
  /** 楼顶探照灯的落点 */
  readonly tallTops: V3[] = [];
  /** 沿街招牌投在路面上的光斑 */
  readonly glows: GlowSpot[] = [];
  /** 每座门楼的建成情况：塔楼数、连廊有没有生成 */
  readonly gateLog: { s: number; towers: number; bridge: boolean }[] = [];
  beaconMat!: THREE.MeshBasicMaterial;
  count = 0;

  constructor(
    private readonly track: Track,
    readonly field: TrackField,
    private readonly rng: Rng,
    private readonly density: number,
    /** 月光方向的水平分量（单位向量） */
    private readonly moon: readonly [number, number],
  ) {}

  // ------------------------------------------------------------------ 摆放

  build(sAt: (name: string, u: number) => number, groundY: number): void {
    this.landmark(150, 85, groundY);
    for (const [name, u, h] of [
      ['main', 0.62, 66],
      ['west1', 0.86, 58],
      ['south4', 0.5, 52],
      ['final', 0.3, 70],
    ] as const) {
      this.gate(sAt(name, u), h, groundY);
    }
    this.streetRow(groundY);
    this.blocks(groundY);
    this.skyline();
  }

  private inTunnel(s: number, pad: number): boolean {
    for (const f of this.track.features) {
      if (f.type === 'tunnel' && s > f.s0 - pad && s < f.s1 + pad) return true;
    }
    return false;
  }

  private zoneHeight(x: number, z: number, lo: number, hi: number): number {
    let boost = 0;
    for (const zn of ZONES) {
      const dx = x - zn.x;
      const dz = z - zn.z;
      boost += zn.h * Math.exp(-(dx * dx + dz * dz) / (zn.r * zn.r));
    }
    return this.rng.range(lo, hi) + boost * this.rng.range(0.3, 1.1);
  }

  /** 沿赛道两侧排楼：正面贴着人行道，底层是底商 */
  private streetRow(groundY: number): void {
    const { track, rng } = this;
    const f = makeFrame();
    const L = track.length;
    let s = 4;
    while (s < L - 8) {
      const widths = [rng.range(16, 30), rng.range(16, 30)];
      [-1, 1].forEach((side, i) => {
        const w = widths[i]!;
        const mid = s + w / 2;
        if (this.inTunnel(mid, 12)) return;
        track.frameAt(mid, f);
        for (let attempt = 0; attempt < 3; attempt++) {
          const d = rng.range(13, 24);
          const off = f.hw + 5.5 + d / 2;
          const x = f.x + f.rx * side * off;
          const z = f.z + f.rz * side * off;
          const yaw = Math.atan2(-side * f.rx, -side * f.rz);
          const b: Building = {
            x,
            z,
            w,
            d,
            yaw,
            h: this.zoneHeight(x, z, 14, 32),
            style: rng.pick([0, 0, 1, 1, 2, 3, 3]),
            street: true,
            tier: false,
            stamp: 0,
          };
          if (!this.field.rectClear(x, z, w, d, yaw, 4.3) || !this.lots.tryAdd(b, 1.5)) continue;
          this.add(b, groundY);
          return;
        }
      });
      s += Math.max(widths[0]!, widths[1]!) + rng.range(1.5, 4);
    }
  }

  /** 街区填充：把赛道围起来的空地铺满楼 */
  private blocks(groundY: number): void {
    const { track, rng } = this;
    const b = track.bounds;
    const step = this.density < 1 ? 62 : 44;
    const pad = 280;
    for (let gx = b.minX - pad; gx < b.maxX + pad; gx += step) {
      for (let gz = b.minZ - pad; gz < b.maxZ + pad; gz += step) {
        const w = rng.range(18, 38);
        const d = rng.range(18, 38);
        const x = gx + rng.range(-7, 7);
        const z = gz + rng.range(-7, 7);
        const yaw = rng.pick([0, Math.PI / 2]) + rng.range(-0.1, 0.1);
        const bd: Building = { x, z, w, d, yaw, h: this.zoneHeight(x, z, 22, 62), style: rng.pick([0, 1, 2, 3, 4, 4]), street: false, tier: false, stamp: 0 };
        if (!this.field.rectClear(x, z, w, d, yaw, 9) || !this.lots.tryAdd(bd, 2.5)) continue;
        this.add(bd, groundY);
      }
    }
  }

  /** 远景天际线：赛道外围一圈很高的剪影 */
  private skyline(): void {
    const { track, rng } = this;
    const b = track.bounds;
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const n = Math.round(150 * this.density);
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + rng.range(-0.02, 0.02);
      const r = rng.range(980, 1500);
      const x = cx + Math.cos(ang) * r;
      const z = cz + Math.sin(ang) * r;
      const w = rng.range(40, 80);
      const d = rng.range(40, 80);
      const h = rng.range(90, 280) * (rng.chance(0.14) ? 1.45 : 1);
      const yaw = ang + Math.PI / 2;
      this.far.box(x, -1, z, w, h, d, yaw, {
        side: (fw, fh) => [0, 0, Math.max(1, Math.round(fw / 4)) / 8, Math.max(1, Math.round(fh / 6)) / 8],
        colors: this.faceColors(yaw, [1, 1, 1]),
        shade: 0.75,
      });
      this.roofs.top(x, h - 1, z, w, d, yaw, undefined, ROOF);
      if (h > 150) {
        const col = neon(rng.pick(NEON), 1.7);
        this.crown(x, h - 1, z, w, d, yaw, 1.4, col);
        this.beacons.box(x, h + 4, z, 4, 4, 4, 0);
        this.props.beam([x, h - 1, z], [x, h + 4, z], 1.2);
      }
    }
  }

  /** 地标塔：南环核心区最高的楼，塔身三段收分 + 塔尖 */
  private landmark(x: number, z: number, groundY: number): void {
    const f: Footprint = { x, z, w: 50, d: 50, yaw: 0, stamp: 0 };
    this.lots.tryAdd(f, 4);
    const tiers = [
      [46, 112],
      [33, 72],
      [21, 54],
    ];
    let y = groundY;
    tiers.forEach(([size, h], i) => {
      this.walls[2]!.box(x, y, z, size, h, size, 0, { side: (fw, fh) => this.uv(fw, fh), colors: this.faceColors(0, [1, 1, 1.1]), shade: 0.8 });
      this.roofs.top(x, y + h, z, size, size, 0, undefined, ROOF);
      const col = neon(i === 1 ? 0xff2d95 : 0x22e6ff, 2.1);
      const e = size / 2 + 0.3;
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        this.neon.beam([x + sx * e, y + 2, z + sz * e], [x + sx * e, y + h, z + sz * e], 1.0, col);
      }
      this.crown(x, y + h, z, size, size, 0, 0.9, col);
      y += h;
    });
    this.props.beam([x, y, z], [x, y + 48, z], 1.6);
    this.beacons.box(x, y + 48, z, 3.2, 3.2, 3.2, 0);
    // 朝北（起点直道）和朝南（飞坡直道）各挂一块大招牌
    this.signs.panel(x, 86, z - 23.6, 0, -1, 40, 10, H_SIGN_UV[0]!);
    this.signs.panel(x, 86, z + 23.6, 0, 1, 40, 10, H_SIGN_UV[0]!);
    this.holo.panel(x, 150, z - 17, 0, -1, 30, 15, HOLO_UV[0]!);
    this.holo.panel(x + 17, 150, z, 1, 0, 30, 15, HOLO_UV[1]!);
    this.holo.panel(x, 150, z + 17, 0, 1, 30, 15, HOLO_UV[2]!);
    this.holo.panel(x - 17, 150, z, -1, 0, 30, 15, HOLO_UV[3]!);
    this.tallTops.push([x, y + 48, z]);
  }

  /** 门楼：路两侧各一栋等高的塔楼，中间用空中连廊连起来 */
  private gate(s: number, h: number, groundY: number): void {
    const { track, rng } = this;
    const f = makeFrame();
    track.frameAt(s, f);
    const off = f.hw + 6 + 10;
    const style = rng.pick([0, 2]);
    let towers = 0;
    for (const side of [-1, 1]) {
      const x = f.x + f.rx * side * off;
      const z = f.z + f.rz * side * off;
      const yaw = Math.atan2(-side * f.rx, -side * f.rz);
      const b: Building = { x, z, w: 24, d: 20, yaw, h, style, street: false, tier: false, stamp: 0 };
      if (!this.field.rectClear(x, z, 24, 20, yaw, 4.3) || !this.lots.tryAdd(b, 2)) continue;
      this.add(b, groundY);
      towers++;
    }
    const bridge = towers === 2;
    this.gateLog.push({ s, towers, bridge });
    // 塔楼会被离赛道太近的规则跳过：两侧都建成才有连廊，否则会留下一段没有支撑的悬空桥
    if (!bridge) return;
    // 连廊
    const yaw = Math.atan2(f.tx, f.tz);
    const span = 2 * (f.hw + 6) + 1;
    const y = f.y + 21;
    this.walls[style]!.box(f.x, y, f.z, span, 4.4, 5, yaw, { side: (fw, fh) => this.uv(fw, fh), colors: this.faceColors(yaw, [1, 1, 1]), shade: 1 });
    this.props.box(f.x, y - 0.3, f.z, span, 0.3, 5.4, yaw);
    // 灯管贴着连廊底板的前后两条底边：沿前进方向前后偏移，端头插进塔楼里
    for (const [k, hex] of [
      [-1, 0x22e6ff],
      [1, 0xff2d95],
    ] as const) {
      const ox = f.tx * k * 2.75;
      const oz = f.tz * k * 2.75;
      this.neon.beam([f.x + ox - f.rx * span * 0.5, y - 0.4, f.z + oz - f.rz * span * 0.5], [f.x + ox + f.rx * span * 0.5, y - 0.4, f.z + oz + f.rz * span * 0.5], 0.3, neon(hex, 2.1));
    }
  }

  // ------------------------------------------------------------------ 单栋楼

  private uv(width: number, height: number): UVRect {
    const bays = Math.max(1, Math.round(width / BAY_W));
    const floors = Math.max(1, Math.round(height / FLOOR_H));
    const u0 = this.rng.int(0, WINDOW_COLS - 1) / WINDOW_COLS;
    const v0 = this.rng.int(0, WINDOW_ROWS - 1) / WINDOW_ROWS;
    return [u0, v0, u0 + bays / WINDOW_COLS, v0 + floors / WINDOW_ROWS];
  }

  /** 四个立面的明暗：朝月光的一面亮一点 */
  private faceColors(yaw: number, base: RGB): RGB[] {
    const out: RGB[] = [];
    for (let k = 0; k < 4; k++) {
      const a = yaw + (k * Math.PI) / 2;
      const lit = Math.max(0, Math.sin(a) * this.moon[0] + Math.cos(a) * this.moon[1]);
      out.push(mul(base, 0.8 + 0.75 * lit));
    }
    return out;
  }

  private crown(x: number, y: number, z: number, w: number, d: number, yaw: number, t: number, c: RGB): void {
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const p = (a: number, b: number): V3 => [x + rx * a + fx * b, y + t / 2, z + rz * a + fz * b];
    const hw = w / 2;
    const hd = d / 2;
    this.neon.beam(p(-hw, -hd), p(hw, -hd), t, c);
    this.neon.beam(p(hw, -hd), p(hw, hd), t, c);
    this.neon.beam(p(hw, hd), p(-hw, hd), t, c);
    this.neon.beam(p(-hw, hd), p(-hw, -hd), t, c);
  }

  private add(b: Building, baseY: number): void {
    const { rng } = this;
    const g = this.walls[b.style]!;
    const cols = this.faceColors(b.yaw, rng.pick(HUES));
    const rx = Math.cos(b.yaw);
    const rz = -Math.sin(b.yaw);
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    const tiers = b.tier ? [[1, 0.62], [0.66, 1]] : [[1, 1]];
    let y = baseY;
    let tw = b.w;
    let td = b.d;
    tiers.forEach(([k, hk], ti) => {
      tw = b.w * k;
      td = b.d * k;
      const h = b.h * hk;
      const shop = b.street && ti === 0;
      // 正面留给底商和招牌，窗户贴图只贴另外三面
      g.box(b.x, y, b.z, tw, h, td, b.yaw, { side: (fw, fh) => this.uv(fw, fh), faces: shop ? 30 : 31, colors: cols, shade: 0.78 });
      if (shop) {
        const px = b.x + fx * (td / 2);
        const pz = b.z + fz * (td / 2);
        const n = Math.max(1, Math.round(tw / (SHOP_TILE_M / 4)));
        const u0 = rng.int(0, 3) / 4;
        const v0 = rng.int(0, 1) * 0.5;
        this.shops.panel(px, y, pz, fx, fz, tw, SHOP_H, [u0, v0 + 0.004, u0 + n / 4, v0 + 0.496]);
        g.panel(px, y + SHOP_H, pz, fx, fz, tw, h - SHOP_H, this.uv(tw, h - SHOP_H), cols[0]!);
      }
      this.roofs.top(b.x, y + h, b.z, tw, td, b.yaw, undefined, ROOF);
      y += h;
    });
    const top = y;
    this.count++;

    // 屋顶设备
    const nProps = rng.int(1, 3);
    for (let i = 0; i < nProps; i++) {
      const pw = rng.range(2, tw * 0.3);
      const pd = rng.range(2, td * 0.3);
      const ph = rng.range(1.2, 3.6);
      const a = rng.range(-1, 1) * (tw / 2 - pw / 2 - 0.8);
      const c = rng.range(-1, 1) * (td / 2 - pd / 2 - 0.8);
      this.props.box(b.x + rx * a + fx * c, top, b.z + rz * a + fz * c, pw, ph, pd, b.yaw);
    }
    if (top - baseY > 85) {
      const ah = rng.range(8, 22);
      this.props.beam([b.x, top, b.z], [b.x, top + ah, b.z], 0.5);
      this.beacons.box(b.x, top + ah, b.z, 1.6, 1.6, 1.6, 0);
      if (this.tallTops.length < 14 && top - baseY > 120) this.tallTops.push([b.x, top + ah, b.z]);
    }
    // 霓虹：角上的竖灯管和楼顶灯环
    const hex = rng.pick(NEON);
    if (rng.chance(0.26)) {
      const t = top - baseY > 90 ? 0.7 : 0.42;
      const col = neon(hex, 1.9);
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const cx = b.x + (rx * sx * tw) / 2 + (fx * sz * td) / 2;
        const cz = b.z + (rz * sx * tw) / 2 + (fz * sz * td) / 2;
        this.neon.beam([cx, baseY + 1.5, cz], [cx, top, cz], t, col);
      }
    }
    if (rng.chance(0.22)) this.crown(b.x, top, b.z, tw, td, b.yaw, 0.5, neon(rng.pick(NEON), 2));

    if (b.street) this.decorate(b, top);
  }

  /** 沿街楼的招牌：横招牌、竖招牌、楼顶广告牌、墙面全息广告 */
  private decorate(b: Building, top: number): void {
    const { rng } = this;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    const rx = Math.cos(b.yaw);
    const rz = -Math.sin(b.yaw);
    const px = b.x + fx * (b.d / 2);
    const pz = b.z + fz * (b.d / 2);
    const P = (a: number, y: number, out: number): V3 => [px + rx * a + fx * out, y, pz + rz * a + fz * out];
    let glow: RGB | null = null;

    if (rng.chance(0.62)) {
      const i = rng.int(0, H_SIGN_UV.length - 1);
      const sw = Math.min(b.w - 2, rng.range(8, 13));
      const sh = sw / 4;
      const ox = rng.range(-1, 1) * ((b.w - sw) / 2) * 0.8;
      this.signs.panel(px + rx * ox + fx * 0.25, 4.9, pz + rz * ox + fz * 0.25, fx, fz, sw, sh, H_SIGN_UV[i]!);
      glow = neon(H_SIGN_HEX[i]!, 1);
    }
    if (rng.chance(0.45)) {
      const i = rng.int(0, V_SIGN_UV.length - 1);
      const bw = 1.9;
      const bh = bw * 4;
      const a = rng.sign() * (b.w / 2 - 1.4);
      const y0 = rng.range(5.5, 8);
      const uv = V_SIGN_UV[i]!;
      // 垂直于墙面的竖招牌，正反两面各一块，文字都是正的
      this.signs.quad(P(a, y0, 0.3 + bw), P(a, y0, 0.3), P(a, y0 + bh, 0.3), P(a, y0 + bh, 0.3 + bw), uv);
      this.signs.quad(P(a, y0, 0.3), P(a, y0, 0.3 + bw), P(a, y0 + bh, 0.3 + bw), P(a, y0 + bh, 0.3), uv);
      glow = glow ?? neon(V_SIGN_HEX[i]!, 1);
    }
    if (rng.chance(0.24)) {
      const size = 4.6;
      const y0 = rng.range(8, Math.max(8.5, Math.min(top - size - 1, 16)));
      const a = rng.sign() * (b.w / 2 - size / 2 - 0.8);
      this.signs.panel(px + rx * a + fx * 0.25, y0, pz + rz * a + fz * 0.25, fx, fz, size, size, rng.pick(S_SIGN_UV));
    }
    if (!b.tier && top < 70 && rng.chance(0.3)) {
      const rw = Math.min(b.w - 1, 12);
      const rh = rw / 4;
      const cx = px - fx * 0.6;
      const cz = pz - fz * 0.6;
      this.signs.panel(cx, top + 1.1, cz, fx, fz, rw, rh, rng.pick(H_SIGN_UV));
      for (const k of [-0.36, 0.36]) {
        this.props.box(cx + rx * rw * k - fx * 0.15, top, cz + rz * rw * k - fz * 0.15, 0.3, 1.1, 0.3, b.yaw);
      }
    }
    if (top > 24 && rng.chance(0.16)) {
      const aw = Math.min(b.w - 2, 16);
      const ah = aw / 2;
      const y0 = rng.range(9, Math.max(9.5, Math.min(top - ah - 1, 24)));
      this.holo.panel(px + fx * 0.5, y0, pz + fz * 0.5, fx, fz, aw, ah, rng.pick(HOLO_UV));
    }
    if (glow) this.glows.push({ x: px + fx * 2.6, z: pz + fz * 2.6, nx: fx, nz: fz, color: glow });
  }

  // ------------------------------------------------------------------ 生成网格

  finalize(kit: Kit): void {
    this.walls.forEach((g, i) => {
      if (g.vertexCount === 0) return;
      const mat = new THREE.MeshBasicMaterial({ map: kit.own(windowTexture(i, 1000 + i * 77)), vertexColors: true });
      mat.color.setRGB(1.25, 1.25, 1.25);
      kit.mesh(g, mat, `buildings-${i}`);
    });
    const farMat = new THREE.MeshBasicMaterial({ map: kit.own(skylineTexture(4242)), vertexColors: true });
    farMat.color.setRGB(1.3, 1.3, 1.3);
    kit.mesh(this.far, farMat, 'skyline');
    kit.mesh(this.roofs, new THREE.MeshStandardMaterial({ color: 0x14161f, roughness: 0.9 }), 'roofs');
    kit.mesh(this.props, new THREE.MeshStandardMaterial({ color: 0x1b1e2a, roughness: 0.7, metalness: 0.3 }), 'props');
    kit.mesh(this.neon, new THREE.MeshBasicMaterial({ vertexColors: true }), 'neon');
    const signMat = new THREE.MeshBasicMaterial({ map: kit.own(signAtlas()) });
    signMat.color.setRGB(1.9, 1.9, 1.9);
    kit.mesh(this.signs, signMat, 'signs');
    const shopMat = new THREE.MeshBasicMaterial({ map: kit.own(shopTexture(31)) });
    shopMat.color.setRGB(1.2, 1.2, 1.2);
    kit.mesh(this.shops, shopMat, 'shops');
    const holoMat = additiveFog(
      new THREE.MeshBasicMaterial({ map: kit.own(holoAtlas(77)), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    holoMat.color.setRGB(1.5, 1.5, 1.5);
    kit.mesh(this.holo, holoMat, 'holo');
    this.beaconMat = new THREE.MeshBasicMaterial();
    this.beaconMat.color.setRGB(2.6, 0.12, 0.1);
    kit.mesh(this.beacons, this.beaconMat, 'beacons');
  }
}
