import * as THREE from 'three';
import type { Track } from '../sim/track';
import type { Quality } from '../sim/types';
import type { TrackTheme } from '../tracks/types';
import { canvasTexture, shade, speckle } from './textures';

/** 赛道本体的可视化对象：路面、路肩、护栏、桥体、起跑门、加速带、飞坡 */
export interface TrackVisual {
  group: THREE.Group;
  /** 每帧调用，推进加速带等动画 */
  update(dt: number): void;
  dispose(): void;
}

type Row = number[]; // [ax, ay, az, bx, by, bz, v]

/**
 * 沿一串「左右两个点」拉出一条带子。
 * swapUV = true 时贴图的 u 沿前进方向、v 横跨（护栏用），否则反过来（路面用）。
 */
function strip(rows: Row[], swapUV = false): THREE.BufferGeometry {
  const n = rows.length;
  const pos = new Float32Array(n * 6);
  const uv = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const r = rows[i]!;
    for (let k = 0; k < 6; k++) pos[i * 6 + k] = r[k]!;
    const v = r[6]!;
    if (swapUV) {
      uv[i * 4] = v;
      uv[i * 4 + 1] = 0;
      uv[i * 4 + 2] = v;
      uv[i * 4 + 3] = 1;
    } else {
      uv[i * 4] = 0;
      uv[i * 4 + 1] = v;
      uv[i * 4 + 2] = 1;
      uv[i * 4 + 3] = v;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function drawRoad(ctx: CanvasRenderingContext2D, w: number, h: number, theme: TrackTheme): void {
  const { asphalt, line, edge, center } = theme.road;
  ctx.fillStyle = asphalt;
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, w, h, 9000, [shade(asphalt, 0.1), shade(asphalt, -0.12), shade(asphalt, 0.05)], 3, 7);
  // 纵向胎痕
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = shade(asphalt, -0.5);
  for (const u of [0.3, 0.42, 0.58, 0.7]) ctx.fillRect(u * w - 5, 0, 10, h);
  ctx.globalAlpha = 1;
  // 边线
  ctx.fillStyle = edge;
  ctx.fillRect(w * 0.03, 0, w * 0.018, h);
  ctx.fillRect(w * 0.952, 0, w * 0.018, h);
  // 中线
  if (center === 'dashed') {
    ctx.fillStyle = line;
    ctx.fillRect(w * 0.5 - 5, 0, 10, h * 0.5);
  } else if (center === 'solid') {
    ctx.fillStyle = line;
    ctx.fillRect(w * 0.5 - 4, 0, 8, h);
  }
}

function drawWall(ctx: CanvasRenderingContext2D, w: number, h: number, theme: TrackTheme): void {
  const { base, stripe } = theme.wall;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  speckle(ctx, w, h, 900, [shade(base, 0.12), shade(base, -0.1)], 3, 11);
  // 贴图 v=0 在底部（canvas 最下面一行），斜纹带画在中间
  const y0 = h * 0.3;
  const band = h * 0.34;
  ctx.fillStyle = stripe;
  ctx.fillRect(0, y0, w, band);
  ctx.fillStyle = shade(stripe, 0.45);
  const step = w / 4;
  for (let x = -band; x < w + band; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, y0 + band);
    ctx.lineTo(x + band * 0.8, y0);
    ctx.lineTo(x + band * 0.8 + step * 0.4, y0);
    ctx.lineTo(x + step * 0.4, y0 + band);
    ctx.closePath();
    ctx.fill();
  }
  // 顶部压边
  ctx.fillStyle = shade(base, -0.25);
  ctx.fillRect(0, 0, w, h * 0.06);
  ctx.fillStyle = shade(base, -0.35);
  ctx.fillRect(0, h * 0.94, w, h * 0.06);
}

function drawChevrons(ctx: CanvasRenderingContext2D, w: number, h: number, bg: string, fg: string, glow: string): void {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  // 画布上方 = 前进方向，箭头朝上
  const rows = 2;
  const rh = h / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.moveTo(w * 0.08, y + rh * 0.92);
    ctx.lineTo(w * 0.5, y + rh * 0.3);
    ctx.lineTo(w * 0.92, y + rh * 0.92);
    ctx.lineTo(w * 0.92, y + rh * 0.62);
    ctx.lineTo(w * 0.5, y);
    ctx.lineTo(w * 0.08, y + rh * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(w * 0.14, y + rh * 0.86);
    ctx.lineTo(w * 0.5, y + rh * 0.36);
    ctx.lineTo(w * 0.86, y + rh * 0.86);
    ctx.lineTo(w * 0.86, y + rh * 0.68);
    ctx.lineTo(w * 0.5, y + rh * 0.18);
    ctx.lineTo(w * 0.14, y + rh * 0.68);
    ctx.closePath();
    ctx.fill();
  }
}

function drawChecker(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const n = 8;
  const cw = w / n;
  const ch = h / 2;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 === 0 ? '#f8f9fa' : '#111418';
      ctx.fillRect(i * cw, j * ch, cw, ch);
    }
  }
}

function drawBanner(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#0b1b3a');
  g.addColorStop(0.5, '#123a7a');
  g.addColorStop(1, '#0b1b3a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // 两端方格旗：各 3 列，中间留给文字
  const n = 3;
  const cs = h / 2;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 === 0 ? '#ffffff' : '#111418';
      ctx.fillRect(i * cs, j * cs, cs, cs);
      ctx.fillRect(w - (i + 1) * cs, j * cs, cs, cs);
    }
  }
  ctx.fillStyle = '#ffd23f';
  ctx.font = `italic 900 ${Math.round(h * 0.5)}px "Arial Black", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('START  ·  FINISH', w / 2, h / 2 + 2);
}

/** 根据赛道几何和主题生成赛道本体。纯渲染，不改赛道数据。 */
export function buildTrackVisual(track: Track, theme: TrackTheme, quality: Quality): TrackVisual {
  const group = new THREE.Group();
  group.name = 'track';
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };
  const maxAniso = quality === 'low' ? 4 : 16;

  const { n, ds, px, py, pz, rx, rz, hw } = track;
  const L = track.length;
  const groundY = theme.ground.y;

  // ------------------------------------------------------------ 路面
  const roadRepeat = L / Math.max(1, Math.round(L / 12));
  const roadRows: Row[] = [];
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    const x = px[j]!;
    const y = py[j]!;
    const z = pz[j]!;
    const w = hw[j]!;
    roadRows.push([x - rx[j]! * w, y, z - rz[j]! * w, x + rx[j]! * w, y, z + rz[j]! * w, (i * ds) / roadRepeat]);
  }
  const roadTex = own(
    canvasTexture(512, 512, (ctx, w, h) => drawRoad(ctx, w, h, theme), { repeat: true, anisotropy: maxAniso }),
  );
  roadTex.wrapS = THREE.ClampToEdgeWrapping;
  const roadMat = own(new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.82, metalness: 0.05 }));
  const road = new THREE.Mesh(own(strip(roadRows)), roadMat);
  road.receiveShadow = true;
  road.name = 'road';
  group.add(road);

  // ------------------------------------------------------------ 路肩（只在弯道）
  if (theme.curb) {
    const curbTex = own(
      canvasTexture(
        64,
        128,
        (ctx, w, h) => {
          ctx.fillStyle = theme.curb!.a;
          ctx.fillRect(0, 0, w, h / 2);
          ctx.fillStyle = theme.curb!.b;
          ctx.fillRect(0, h / 2, w, h / 2);
        },
        { repeat: true, anisotropy: maxAniso },
      ),
    );
    const curbMat = own(new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const isCorner = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (Math.abs(track.curv[i]!) > 1 / 110) isCorner[i] = 1;
    const expand = 10;
    const mark = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!isCorner[i]) continue;
      for (let k = -expand; k <= expand; k++) mark[(i + k + n) % n] = 1;
    }
    for (const side of [-1, 1]) {
      let rows: Row[] = [];
      const flush = (): void => {
        if (rows.length > 1) {
          const m = new THREE.Mesh(own(strip(rows)), curbMat);
          m.receiveShadow = true;
          group.add(m);
        }
        rows = [];
      };
      for (let i = 0; i <= n; i++) {
        const j = i % n;
        if (!mark[j]) {
          flush();
          continue;
        }
        const d0 = side * (hw[j]! - 1.15);
        const d1 = side * (hw[j]! - 0.05);
        const y = py[j]! + 0.03;
        rows.push([
          px[j]! + rx[j]! * d0, y, pz[j]! + rz[j]! * d0,
          px[j]! + rx[j]! * d1, y, pz[j]! + rz[j]! * d1,
          (i * ds) / 2.4,
        ]);
      }
      flush();
    }
  }

  // ------------------------------------------------------------ 护栏 + 桥体
  const wallH = theme.wall.height;
  const glass = theme.wall.style === 'glass';
  const wallTex = own(canvasTexture(256, 128, (ctx, w, h) => drawWall(ctx, w, h, theme), { repeat: true, anisotropy: maxAniso }));
  const wallMat = own(
    new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: glass ? 0.15 : 0.6,
      metalness: glass ? 0.2 : 0.1,
      transparent: glass,
      opacity: glass ? 0.55 : 1,
      side: THREE.DoubleSide,
    }),
  );
  const slabMat = own(new THREE.MeshStandardMaterial({ color: theme.slab, roughness: 0.9, side: THREE.DoubleSide }));
  const neonMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.wall.neon).multiplyScalar(2.2), side: THREE.DoubleSide }));

  const inner: Row[] = [];
  const top: Row[] = [];
  const outer: Row[] = [];
  const slabSide: Row[] = [];
  const neonTop: Row[] = [];
  const neonBand: Row[] = [];
  const bottom: Row[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i <= n; i++) {
      const j = i % n;
      const x = px[j]!;
      const y = py[j]!;
      const z = pz[j]!;
      const ox = rx[j]! * side;
      const oz = rz[j]! * side;
      const w = hw[j]!;
      const ex = x + ox * w;
      const ez = z + oz * w;
      const v = (i * ds) / 8;
      inner.push([ex, y, ez, ex, y + wallH, ez, v]);
      top.push([ex, y + wallH, ez, ex + ox * 0.6, y + wallH, ez + oz * 0.6, v]);
      outer.push([ex + ox * 0.6, y + wallH, ez + oz * 0.6, ex + ox * 0.6, y, ez + oz * 0.6, v]);
      slabSide.push([ex + ox * 0.6, y, ez + oz * 0.6, ex + ox * 0.6, y - 1.4, ez + oz * 0.6, v]);
      neonTop.push([ex, y + wallH + 0.02, ez, ex + ox * 0.24, y + wallH + 0.02, ez + oz * 0.24, v]);
      neonBand.push([ex - ox * 0.03, y + wallH - 0.22, ez - oz * 0.03, ex - ox * 0.03, y + wallH - 0.05, ez - oz * 0.05, v]);
    }
  }
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    const w = hw[j]! + 0.6;
    const y = py[j]! - 1.4;
    bottom.push([
      px[j]! + rx[j]! * w, y, pz[j]! + rz[j]! * w,
      px[j]! - rx[j]! * w, y, pz[j]! - rz[j]! * w,
      (i * ds) / 8,
    ]);
  }
  const wallInner = new THREE.Mesh(own(strip(inner, true)), wallMat);
  const wallTop = new THREE.Mesh(own(strip(top, true)), wallMat);
  const wallOuter = new THREE.Mesh(own(strip(outer, true)), wallMat);
  wallInner.castShadow = quality !== 'low';
  wallTop.castShadow = quality !== 'low';
  wallOuter.castShadow = quality !== 'low';
  wallInner.receiveShadow = true;
  group.add(wallInner, wallTop, wallOuter);
  group.add(new THREE.Mesh(own(strip(slabSide, true)), slabMat));
  group.add(new THREE.Mesh(own(strip(bottom)), slabMat));
  group.add(new THREE.Mesh(own(strip(neonTop)), neonMat));
  group.add(new THREE.Mesh(own(strip(neonBand)), neonMat));

  // 桥墩：高架路段每隔一段落一根
  if (quality !== 'low') {
    const pillarGeo = own(new THREE.BoxGeometry(1, 1, 1));
    const pillars: THREE.Matrix4[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i += 18) {
      const top = py[i]! - 1.4;
      if (top - groundY < 3) continue;
      const h = top - groundY;
      q.setFromAxisAngle(up, Math.atan2(track.tx[i]!, track.tz[i]!));
      m4.compose(new THREE.Vector3(px[i]!, groundY + h / 2, pz[i]!), q, new THREE.Vector3(hw[i]! * 1.1, h, 2.2));
      pillars.push(m4.clone());
    }
    if (pillars.length) {
      const inst = new THREE.InstancedMesh(pillarGeo, slabMat, pillars.length);
      pillars.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.castShadow = true;
      inst.receiveShadow = true;
      group.add(inst);
      disposables.push(inst);
    }
  }

  // ------------------------------------------------------------ 起跑线 + 起跑门
  {
    const lineRows: Row[] = [];
    const f = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
    for (const s of [-1.8, 1.8]) {
      track.frameAt(s, f);
      lineRows.push([
        f.x - f.rx * f.hw, f.y + 0.04, f.z - f.rz * f.hw,
        f.x + f.rx * f.hw, f.y + 0.04, f.z + f.rz * f.hw,
        s < 0 ? 0 : 1,
      ]);
    }
    const checkerTex = own(canvasTexture(256, 64, drawChecker, { anisotropy: maxAniso }));
    checkerTex.repeat.set(Math.max(2, Math.round(track.halfWidthAt(0) / 1.2)), 1);
    const lineMat = own(
      new THREE.MeshStandardMaterial({ map: checkerTex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    );
    group.add(new THREE.Mesh(own(strip(lineRows)), lineMat));

    track.frameAt(0, f);
    const gantry = new THREE.Group();
    gantry.position.set(f.x, f.y, f.z);
    gantry.rotation.y = Math.atan2(f.tx, f.tz);
    const w = f.hw + 1.1;
    const H = 7.4;
    const postMat = own(new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.4, metalness: 0.7 }));
    const postGeo = own(new THREE.BoxGeometry(0.8, H, 0.8));
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(sx * w, H / 2, 0);
      post.castShadow = true;
      gantry.add(post);
    }
    const bannerTex = own(canvasTexture(1024, 128, drawBanner, { anisotropy: maxAniso }));
    const bannerMat = own(new THREE.MeshBasicMaterial({ map: bannerTex, color: new THREE.Color(1.25, 1.25, 1.25) }));
    const darkMat = own(new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.4, metalness: 0.7 }));
    const beam = new THREE.Mesh(own(new THREE.BoxGeometry(w * 2 + 0.8, 1.7, 0.7)), [darkMat, darkMat, darkMat, darkMat, bannerMat, bannerMat]);
    beam.position.set(0, H - 0.2, 0);
    beam.castShadow = true;
    gantry.add(beam);
    const lampMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd23f).multiplyScalar(2.4) }));
    const lampGeo = own(new THREE.BoxGeometry(1.4, 0.25, 0.9));
    for (const sx of [-0.6, 0, 0.6]) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(sx * w, H - 1.25, 0);
      gantry.add(lamp);
    }
    group.add(gantry);
  }

  // ------------------------------------------------------------ 加速带
  const scrollTex: THREE.Texture[] = [];
  const padTex = own(
    canvasTexture(256, 256, (ctx, w, h) => drawChevrons(ctx, w, h, '#1a1200', '#ffd23f', '#ff8a00'), { repeat: true, anisotropy: maxAniso }),
  );
  const padMat = own(
    new THREE.MeshBasicMaterial({
      map: padTex,
      color: new THREE.Color(1.7, 1.7, 1.7),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  );
  scrollTex.push(padTex);
  const f = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  for (const b of track.boosts) {
    const rows: Row[] = [];
    const steps = Math.max(2, Math.ceil(b.len / 2));
    for (let k = 0; k <= steps; k++) {
      const u = (k / steps) * b.len;
      track.frameAt(b.s + u, f);
      const d0 = b.d - b.width / 2;
      const d1 = b.d + b.width / 2;
      const y = track.heightAt(b.s + u) + 0.05;
      rows.push([
        f.x + f.rx * d0, y, f.z + f.rz * d0,
        f.x + f.rx * d1, y, f.z + f.rz * d1,
        u / 7,
      ]);
    }
    group.add(new THREE.Mesh(own(strip(rows)), padMat));
  }

  // ------------------------------------------------------------ 飞坡
  if (track.ramps.length) {
    const rampTex = own(
      canvasTexture(256, 256, (ctx, w, h) => drawChevrons(ctx, w, h, '#2a0a00', '#ff9f1c', '#ff3d00'), { repeat: true, anisotropy: maxAniso }),
    );
    const rampTop = own(
      new THREE.MeshStandardMaterial({ map: rampTex, emissiveMap: rampTex, emissive: new THREE.Color(1.2, 1.2, 1.2), roughness: 0.5, metalness: 0.3 }),
    );
    const rampSide = own(new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }));
    scrollTex.push(rampTex);
    for (const r of track.ramps) {
      const total = r.len + r.drop;
      const steps = Math.ceil(total / 1.5);
      const topRows: Row[] = [];
      const leftRows: Row[] = [];
      const rightRows: Row[] = [];
      for (let k = 0; k <= steps; k++) {
        const u = (k / steps) * total;
        const s = r.s + u;
        track.frameAt(s, f);
        const yTop = track.heightAt(s) + 0.03;
        const lx = f.x - f.rx * f.hw;
        const lz = f.z - f.rz * f.hw;
        const rxp = f.x + f.rx * f.hw;
        const rzp = f.z + f.rz * f.hw;
        topRows.push([lx, yTop, lz, rxp, yTop, rzp, u / 6]);
        leftRows.push([lx, f.y - 0.05, lz, lx, yTop, lz, u / 6]);
        rightRows.push([rxp, f.y - 0.05, rzp, rxp, yTop, rzp, u / 6]);
      }
      const mTop = new THREE.Mesh(own(strip(topRows)), rampTop);
      mTop.receiveShadow = true;
      const mL = new THREE.Mesh(own(strip(leftRows, true)), rampSide);
      const mR = new THREE.Mesh(own(strip(rightRows, true)), rampSide);
      mL.castShadow = true;
      mR.castShadow = true;
      group.add(mTop, mL, mR);
    }
  }

  return {
    group,
    update(dt: number): void {
      for (const t of scrollTex) t.offset.y -= dt * 1.6;
    },
    dispose(): void {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}
