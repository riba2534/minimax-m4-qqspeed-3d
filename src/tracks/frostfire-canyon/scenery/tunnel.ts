import * as THREE from 'three';
import type { Rng } from '../../../core/rng';
import { canvasTexture } from '../../../render/textures';
import type { Track, TrackFrame } from '../../../sim/track';
import { vnoise } from '../../shared/noise';
import type { InstSet } from './instances';
import { fbm, smoothstep } from './world';
import type { Bag } from './terrain';

const K = 18;
/** 拱的内轮廓：比路面宽出 4 m 多，追尾相机甩到外侧时也不会穿出洞壁 */
export const ARCH_EXTRA = 4.4;
export const ARCH_H = 8.8;
const SINK = 2.6;

function frame(): TrackFrame {
  return { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
}

function drawIce(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1f4f9c');
  g.addColorStop(0.5, '#3f86d6');
  g.addColorStop(1, '#1a3f80');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  let seed = 31337;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // 沿洞壁向上拉出的冰棱
  for (let i = 0; i < 150; i++) {
    const x = rnd() * w;
    ctx.strokeStyle = `rgba(200,235,255,${0.08 + rnd() * 0.3})`;
    ctx.lineWidth = 1 + rnd() * 5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rnd() - 0.5) * 40, h * 0.33, x + (rnd() - 0.5) * 40, h * 0.66, x + (rnd() - 0.5) * 30, h);
    ctx.stroke();
  }
  // 冰裂
  for (let i = 0; i < 26; i++) {
    let x = rnd() * w;
    let y = rnd() * h;
    let a = rnd() * 6.283;
    ctx.strokeStyle = `rgba(235,248,255,${0.35 + rnd() * 0.4})`;
    ctx.lineWidth = 0.8 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 9; k++) {
      x += Math.cos(a) * 16;
      y += Math.sin(a) * 16;
      a += (rnd() - 0.5) * 1.2;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

export interface Tunnel {
  group: THREE.Group;
  lights: THREE.PointLight[];
}

/**
 * 冰洞：一段拱形内壁罩住路面，外面再套一层冰丘外壳，两端是带拱洞的洞门。
 * 内壁半宽比路面大 4 m 多，洞顶高 8.8 m，相机在洞里怎么甩都不会穿帮。
 */
export function buildTunnel(track: Track, rng: Rng, crystals: InstSet, shellMat: THREE.Material, veinTex: THREE.Texture, bag: Bag): Tunnel {
  const group = new THREE.Group();
  group.name = 'ice-cave';
  const feat = track.features.find((f) => f.type === 'tunnel');
  const f = frame();
  if (!feat || feat.type !== 'tunnel') return { group, lights: [] };
  const s0 = feat.s0;
  const len = feat.s1 - feat.s0;
  const rings = Math.max(4, Math.ceil(len / 4));
  const W = track.halfWidthAt(s0 + len / 2) + ARCH_EXTRA;

  // 拱形内壁的截面：两侧先往下埋一截，再走半椭圆
  const arch = (fr: TrackFrame, th: number, shrink = 1): [number, number, number] => {
    const d = -W * shrink * Math.cos(th);
    const y = fr.y - 0.4 + (ARCH_H + 0.4) * shrink * Math.sin(th);
    return [fr.x + fr.rx * d, y, fr.z + fr.rz * d];
  };

  // ------------------------------------------------------------ 内壁
  const tpos: number[] = [];
  const tuv: number[] = [];
  const tidx: number[] = [];
  const per = K + 3;
  for (let r = 0; r <= rings; r++) {
    const s = s0 + (len * r) / rings;
    track.frameAt(s, f);
    const push = (p: [number, number, number], v: number): void => {
      tpos.push(p[0], p[1], p[2]);
      tuv.push(s / 14, v);
    };
    push([f.x - f.rx * W, f.y - SINK, f.z - f.rz * W], 0);
    for (let k = 0; k <= K; k++) {
      const th = (Math.PI * k) / K;
      const p = arch(f, th);
      // 洞壁凹凸：让冰面不那么光滑
      const bump = 1 + 0.05 * (vnoise(s * 0.35 + k * 1.7, k * 0.9) - 0.5);
      p[0] = f.x + (p[0] - f.x) * bump;
      p[2] = f.z + (p[2] - f.z) * bump;
      push(p, 0.06 + (0.88 * k) / K);
    }
    push([f.x + f.rx * W, f.y - SINK, f.z + f.rz * W], 1);
    if (r < rings) {
      for (let k = 0; k < per - 1; k++) {
        const a = r * per + k;
        const b = a + per;
        tidx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const tubeGeo = bag.own(new THREE.BufferGeometry());
  tubeGeo.setAttribute('position', new THREE.Float32BufferAttribute(tpos, 3));
  tubeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tuv, 2));
  tubeGeo.setIndex(tidx);
  tubeGeo.computeVertexNormals();
  const iceTex = bag.own(canvasTexture(512, 512, drawIce, { repeat: true, anisotropy: 4 }));
  const tubeMat = bag.own(
    new THREE.MeshStandardMaterial({
      map: iceTex,
      roughness: 0.32,
      metalness: 0.05,
      emissive: new THREE.Color(0.16, 0.42, 0.85),
      emissiveMap: veinTex,
      emissiveIntensity: 1.0,
      side: THREE.DoubleSide,
    }),
  );
  const tube = new THREE.Mesh(tubeGeo, tubeMat);
  tube.name = 'cave-wall';
  group.add(tube);

  // ------------------------------------------------------------ 洞内灯带：沿两侧洞壁各一条
  const spos: number[] = [];
  const sidx: number[] = [];
  const strip = (th: number): void => {
    const base = spos.length / 3;
    for (let r = 0; r <= rings; r++) {
      const s = s0 + (len * r) / rings;
      track.frameAt(s, f);
      for (const dt of [-0.016, 0.016]) {
        const p = arch(f, th + dt, 0.985);
        spos.push(p[0], p[1], p[2]);
      }
      if (r < rings) {
        const a = base + r * 2;
        sidx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
  };
  strip(Math.PI * 0.13);
  strip(Math.PI * 0.87);
  const stripGeo = bag.own(new THREE.BufferGeometry());
  stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3));
  stripGeo.setIndex(sidx);
  const stripMat = bag.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.7, 2.4), side: THREE.DoubleSide }));
  group.add(new THREE.Mesh(stripGeo, stripMat));

  // ------------------------------------------------------------ 外壳：罩在拱顶上的冰丘，两端是洞门
  const opos: number[] = [];
  const ocol: number[] = [];
  const oemit: number[] = [];
  const ouv: number[] = [];
  const oidx: number[] = [];
  const snow = new THREE.Color(0xdcebfb);
  const blue = new THREE.Color(0x3a7fd2);
  const deep = new THREE.Color(0x24569e);
  const c = new THREE.Color();
  const ringAt = (r: number): number[] => {
    const t = r / rings;
    const s = s0 + len * t;
    track.frameAt(s, f);
    const bulge = Math.sin(Math.PI * t);
    const Wo = W + 15 + 9 * bulge;
    const Ho = 14.5 + 9 * bulge;
    const out: number[] = [];
    const put = (d: number, y: number, phi: number): void => {
      const x = f.x + f.rx * d;
      const z = f.z + f.rz * d;
      out.push(x, y, z);
      const top = Math.sin(phi);
      const n = fbm(x * 0.08, z * 0.08, 3);
      c.copy(deep).lerp(blue, smoothstep(0.1, 0.5, top)).lerp(snow, smoothstep(0.62, 0.95, top) * (0.6 + 0.4 * n));
      ocol.push(c.r, c.g, c.b);
      const glow = (1 - smoothstep(0.2, 0.9, top)) * (0.5 + n);
      oemit.push(0.02 * glow, 0.07 * glow, 0.16 * glow);
      ouv.push(x / 30, z / 30);
    };
    put(-Wo, f.y - 3.4, 0);
    for (let k = 0; k <= K; k++) {
      const phi = (Math.PI * k) / K;
      const rough = 1 + 0.16 * (fbm(s * 0.09 + k * 0.7, k * 0.45 + 3, 3) - 0.5);
      put(-Wo * Math.cos(phi) * rough, f.y - 2 + Ho * Math.pow(Math.sin(phi), 0.8) * rough, phi);
    }
    put(Wo, f.y - 3.4, 0);
    return out;
  };
  const first = ringAt(0);
  first.forEach((v) => opos.push(v));
  for (let r = 1; r <= rings; r++) {
    const cur = ringAt(r);
    const a0 = (r - 1) * per;
    const b0 = r * per;
    for (let k = 0; k < per - 1; k++) oidx.push(a0 + k, b0 + k, a0 + k + 1, a0 + k + 1, b0 + k, b0 + k + 1);
    if (r === rings) {
      // 出口洞门：内壁拱圈和外圈之间连一圈面
      const base = opos.length / 3;
      for (let k = 0; k < per; k++) {
        const i = (rings * per + k) * 3;
        opos.push(tpos[i]!, tpos[i + 1]!, tpos[i + 2]!);
        ocol.push(0.16, 0.36, 0.68);
        oemit.push(0.05, 0.14, 0.3);
        ouv.push(0, 0);
        opos.push(cur[k * 3]!, cur[k * 3 + 1]!, cur[k * 3 + 2]!);
        ocol.push(ocol[(b0 + k) * 3]!, ocol[(b0 + k) * 3 + 1]!, ocol[(b0 + k) * 3 + 2]!);
        oemit.push(oemit[(b0 + k) * 3]!, oemit[(b0 + k) * 3 + 1]!, oemit[(b0 + k) * 3 + 2]!);
        ouv.push(0, 0);
      }
      for (let k = 0; k < per - 1; k++) {
        const a = base + k * 2;
        oidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    cur.forEach((v) => opos.push(v));
  }
  // 入口洞门
  {
    const base = opos.length / 3;
    for (let k = 0; k < per; k++) {
      const i = k * 3;
      opos.push(tpos[i]!, tpos[i + 1]!, tpos[i + 2]!);
      ocol.push(0.16, 0.36, 0.68);
      oemit.push(0.05, 0.14, 0.3);
      ouv.push(0, 0);
      opos.push(first[k * 3]!, first[k * 3 + 1]!, first[k * 3 + 2]!);
      ocol.push(ocol[k * 3]!, ocol[k * 3 + 1]!, ocol[k * 3 + 2]!);
      oemit.push(oemit[k * 3]!, oemit[k * 3 + 1]!, oemit[k * 3 + 2]!);
      ouv.push(0, 0);
    }
    for (let k = 0; k < per - 1; k++) {
      const a = base + k * 2;
      oidx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const shellGeo = bag.own(new THREE.BufferGeometry());
  shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(opos, 3));
  shellGeo.setAttribute('color', new THREE.Float32BufferAttribute(ocol, 3));
  shellGeo.setAttribute('aEmit', new THREE.Float32BufferAttribute(oemit, 3));
  shellGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ouv, 2));
  shellGeo.setIndex(oidx);
  shellGeo.computeVertexNormals();
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.name = 'cave-hill';
  group.add(shell);

  // ------------------------------------------------------------ 洞壁上的发光水晶 + 洞门拱圈上的水晶
  const palette = [new THREE.Color(0x58e0ff), new THREE.Color(0x7a8cff), new THREE.Color(0xc47aff), new THREE.Color(0x9ff4ff)];
  const dir = new THREE.Vector3();
  const n = Math.round(len * 0.9);
  for (let i = 0; i < n; i++) {
    const s = s0 + 4 + rng.next() * (len - 8);
    track.frameAt(s, f);
    const th = Math.PI * (0.14 + rng.next() * 0.72);
    const p = arch(f, th, 0.99);
    // 朝洞内（指向拱的轴线）生长，略带随机偏斜
    dir.set(f.x - p[0], f.y + 2.5 - p[1], f.z - p[2]).normalize();
    dir.x += (rng.next() - 0.5) * 0.5;
    dir.y += (rng.next() - 0.5) * 0.5;
    dir.z += (rng.next() - 0.5) * 0.5;
    dir.normalize();
    const h = 0.5 + rng.next() * rng.next() * 2.6;
    crystals.addDir(p[0], p[1], p[2], dir, h * 0.2, h, h * 0.2, rng.next() * 6.28, rng.pick(palette));
  }
  for (const end of [0, 1]) {
    const s = end === 0 ? s0 - 0.4 : feat.s1 + 0.4;
    track.frameAt(s, f);
    const sign = end === 0 ? -1 : 1;
    for (let k = 0; k <= 12; k++) {
      const th = Math.PI * (0.07 + (0.86 * k) / 12);
      const p = arch(f, th, 1.12);
      dir.set(p[0] - f.x, p[1] - f.y + 1, p[2] - f.z).normalize();
      dir.x += f.tx * sign * 0.35;
      dir.z += f.tz * sign * 0.35;
      dir.normalize();
      const h = 1.6 + rng.next() * 2.2;
      crystals.addDir(p[0], p[1], p[2], dir, h * 0.22, h, h * 0.22, rng.next() * 6.28, rng.pick(palette));
    }
  }

  // ------------------------------------------------------------ 洞内补光：让路面和车身在洞里被冰光照亮
  const lights: THREE.PointLight[] = [];
  for (const t of [0.3, 0.7]) {
    track.frameAt(s0 + len * t, f);
    const light = new THREE.PointLight(0x6fd0ff, 60, 70, 1.6);
    light.position.set(f.x, f.y + 6.2, f.z);
    group.add(light);
    lights.push(light);
  }
  return { group, lights };
}
