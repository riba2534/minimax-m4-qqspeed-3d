import * as THREE from 'three';
import { canvasTexture } from '../../../render/textures';
import type { Quality } from '../../../sim/types';
import { vnoise } from '../../shared/noise';
import { FROZEN_LAKE, LAVA_Y, World, fbm, fireSide, lerp, riverX, smoothstep } from './world';

/** 记下自己创建的几何体 / 材质 / 贴图，dispose 时一起释放。 */
export class Bag {
  private readonly items: { dispose(): void }[] = [];
  own<T extends { dispose(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }
  dispose(): void {
    for (const i of this.items) i.dispose();
    this.items.length = 0;
  }
}

/** 让自发光也乘上实例颜色（InstancedMesh 的 instanceColor 默认只影响漫反射）。 */
export function tintEmissive<T extends THREE.MeshStandardMaterial>(mat: T): T {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    );
  };
  return mat;
}

const C = (hex: number): THREE.Color => new THREE.Color(hex);

const COL = {
  snowA: C(0xc4d9f4),
  snowB: C(0xeef6ff),
  iceA: C(0x2f6fc4),
  iceB: C(0x8fc4f2),
  bank: C(0x161d2c),
  basaltA: C(0x15100e),
  basaltB: C(0x2c221e),
  cliff: C(0x0c0908),
  hot: C(0x6e1d08),
  ash: C(0x3b342f),
};

/** 裂纹贴图：黑底上撒亮线，既当熔岩裂缝的遮罩，也当冰裂。 */
function drawVeins(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#909090';
  ctx.fillRect(0, 0, w, h);
  let seed = 90210;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.lineCap = 'round';
  for (let i = 0; i < 54; i++) {
    let x = rnd() * w;
    let y = rnd() * h;
    let a = rnd() * 6.283;
    const len = 12 + Math.floor(rnd() * 22);
    for (let k = 0; k < len; k++) {
      const nx = x + Math.cos(a) * 13;
      const ny = y + Math.sin(a) * 13;
      const fade = 1 - k / len;
      ctx.strokeStyle = `rgba(255,255,255,${0.2 + 0.8 * fade})`;
      ctx.lineWidth = 0.8 + 2.4 * fade;
      for (const ox of [-w, 0, w]) {
        for (const oy of [-h, 0, h]) {
          ctx.beginPath();
          ctx.moveTo(x + ox, y + oy);
          ctx.lineTo(nx + ox, ny + oy);
          ctx.stroke();
        }
      }
      x = nx;
      y = ny;
      a += (rnd() - 0.5) * 1.1;
    }
  }
}

/**
 * 熔岩贴图：暗色的结壳板块，板块之间的裂缝发亮。
 * 板块用随机点 + 最近邻 / 次近邻距离划分（环形距离，保证四方连续）。
 */
function drawLava(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const n = 44;
  let seed = 4242;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const px: number[] = [];
  const py: number[] = [];
  const tone: number[] = [];
  for (let i = 0; i < n; i++) {
    px.push(rnd() * w);
    py.push(rnd() * h);
    tone.push(rnd());
  }
  const img = ctx.createImageData(w, h);
  const cell = w / 15;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let f1 = 1e9;
      let f2 = 1e9;
      let id = 0;
      for (let i = 0; i < n; i++) {
        let dx = Math.abs(x - px[i]!);
        if (dx > w / 2) dx = w - dx;
        let dy = Math.abs(y - py[i]!);
        if (dy > h / 2) dy = h - dy;
        // 距离上加一点扰动，板块边界才不是笔直的
        const d = Math.sqrt(dx * dx + dy * dy) + 4 * Math.sin(dx * 0.11 + i) * Math.cos(dy * 0.13 - i);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          id = i;
        } else if (d < f2) f2 = d;
      }
      const edge = (f2 - f1) / cell;
      const crack = Math.pow(1 - smoothstep(0, 1, edge), 2);
      const core = 1 - smoothstep(0, 0.3, edge);
      // 结壳接近黑色（贴图是 sRGB，数值要取得很小），裂缝从橙到黄白
      const crust = 0.05 + 0.06 * tone[id]!;
      const k = y * w + x;
      img.data[k * 4] = 255 * Math.min(1, crust * 1.5 + crack * (1 - crust * 1.5) + core * 0.1);
      img.data[k * 4 + 1] = 255 * Math.min(1, crust * 0.3 + crack * (0.46 - crust * 0.3) + core * 0.44);
      img.data[k * 4 + 2] = 255 * Math.min(1, crack * 0.06 + core * 0.42);
      img.data[k * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * 地形材质：顶点色做底色，aEmit 顶点属性给出每个顶点的自发光颜色，
 * 再乘上裂纹贴图（熔岩裂缝 / 冰裂）。隧道外壳也用它。
 */
export function makeTerrainMaterial(veinTex: THREE.Texture, doubleSide: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    emissive: 0xffffff,
    emissiveMap: veinTex,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aEmit;\nvarying vec3 vEmit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmit = aEmit;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEmit;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vEmit;');
  };
  return mat;
}

export interface Terrain {
  group: THREE.Group;
  /** 裂纹贴图，隧道外壳和洞壁共用 */
  veinTex: THREE.Texture;
  /** 地形网格上的高度（双线性插值），摆放物件时用 */
  heightAt(x: number, z: number): number;
  update(dt: number): void;
}

export function buildTerrain(world: World, quality: Quality, bag: Bag): Terrain {
  const group = new THREE.Group();
  group.name = 'frostfire-terrain';
  const { minX, maxX, minZ, maxZ } = world.bounds;
  const cell = quality === 'low' ? 9 : 4.5;
  const nx = Math.round((maxX - minX) / cell) + 1;
  const nz = Math.round((maxZ - minZ) / cell) + 1;
  const H = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) H[j * nx + i] = world.height(minX + i * cell, minZ + j * cell);
  }
  const heightAt = (x: number, z: number): number => {
    const u = Math.min(nx - 1.001, Math.max(0, (x - minX) / cell));
    const v = Math.min(nz - 1.001, Math.max(0, (z - minZ) / cell));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const a = H[j * nx + i]!;
    const b = H[j * nx + i + 1]!;
    const c = H[(j + 1) * nx + i]!;
    const d = H[(j + 1) * nx + i + 1]!;
    return lerp(lerp(a, b, fu), lerp(c, d, fu), fv);
  };

  // ------------------------------------------------------------ 地形网格
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const emit = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  const nrm = new Float32Array(nx * nz * 3);
  const tmp = new THREE.Color();
  const ice = new THREE.Color();
  const fire = new THREE.Color();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const x = minX + i * cell;
      const z = minZ + j * cell;
      const h = H[k]!;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / 30;
      uv[k * 2 + 1] = z / 30;
      const hl = H[j * nx + Math.max(0, i - 1)]!;
      const hr = H[j * nx + Math.min(nx - 1, i + 1)]!;
      const hd = H[Math.max(0, j - 1) * nx + i]!;
      const hu = H[Math.min(nz - 1, j + 1) * nx + i]!;
      const sx = (hr - hl) / (2 * cell);
      const sz = (hu - hd) / (2 * cell);
      const inv = 1 / Math.sqrt(sx * sx + sz * sz + 1);
      nrm[k * 3] = -sx * inv;
      nrm[k * 3 + 1] = inv;
      nrm[k * 3 + 2] = -sz * inv;
      const slope = 1 - inv;

      const side = fireSide(x, z);
      const n = fbm(x * 0.06, z * 0.06, 3);
      const fine = vnoise(x * 0.35, z * 0.35);
      // 冰原：平处是雪，陡处露出蓝冰，河道边是深色岩石
      const steep = smoothstep(0.1, 0.42, slope);
      ice.copy(COL.snowA).lerp(COL.snowB, n);
      tmp.copy(COL.iceA).lerp(COL.iceB, fine);
      ice.lerp(tmp, steep);
      ice.lerp(COL.bank, 1 - smoothstep(10, 20, Math.abs(x - riverX(z))));
      // 熔岩：玄武岩，贴近熔岩面的地方被烤红，高处落一层灰
      fire.copy(COL.basaltA).lerp(COL.basaltB, n);
      fire.lerp(COL.cliff, smoothstep(0.25, 0.6, slope));
      fire.lerp(COL.ash, smoothstep(8, 22, h) * (1 - steep) * 0.7);
      const hot = 1 - smoothstep(LAVA_Y + 0.05, LAVA_Y + 1.2, h);
      fire.lerp(COL.hot, hot * 0.85);
      tmp.copy(ice).lerp(fire, side);
      col[k * 3] = tmp.r;
      col[k * 3 + 1] = tmp.g;
      col[k * 3 + 2] = tmp.b;

      // 自发光：冰壁透出一点蓝光，熔岩岸边和瀑布两侧发橙光
      const fall = 1 - smoothstep(0, 10, world.fallDistance(x, z));
      const e = (1 - side) * steep * (0.5 + fine) * 0.11;
      emit[k * 3] = e * 0.25 + side * (0.03 + hot * (0.4 + 0.5 * n) * 0.8 + fall * 2.2);
      emit[k * 3 + 1] = e * 0.75 + side * (0.012 + hot * (0.4 + 0.5 * n) * 0.2 + fall * 0.62);
      emit[k * 3 + 2] = e * 1.6 + side * (0.005 + hot * (0.4 + 0.5 * n) * 0.03 + fall * 0.1);
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let q = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      idx[q++] = a;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = d;
    }
  }
  const geo = bag.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aEmit', new THREE.BufferAttribute(emit, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const veinTex = bag.own(canvasTexture(512, 512, drawVeins, { repeat: true, anisotropy: 4 }));
  const mat = bag.own(makeTerrainMaterial(veinTex, false));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  group.add(mesh);

  // ------------------------------------------------------------ 熔岩面：只铺在熔岩河以东，冰原那边看不到
  const lz: number[] = [];
  const lpos: number[] = [];
  const luv: number[] = [];
  const lidx: number[] = [];
  // 范围和地形网格对齐：地形边缘是峡谷外圈的高山，熔岩面伸出去也看不到
  for (let z = minZ; z <= maxZ + 0.01; z += (maxZ - minZ) / Math.round((maxZ - minZ) / 16)) {
    const x0 = riverX(z) - 17;
    lpos.push(x0, LAVA_Y, z, maxX, LAVA_Y, z);
    luv.push(x0 / 38, z / 38, maxX / 38, z / 38);
    lz.push(z);
  }
  for (let i = 0; i < lz.length - 1; i++) {
    const a = i * 2;
    // 绕序朝上（从上方看是正面）
    lidx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const lavaGeo = bag.own(new THREE.BufferGeometry());
  lavaGeo.setAttribute('position', new THREE.Float32BufferAttribute(lpos, 3));
  lavaGeo.setAttribute('uv', new THREE.Float32BufferAttribute(luv, 2));
  lavaGeo.setIndex(lidx);
  const lavaTex = bag.own(canvasTexture(256, 256, drawLava, { repeat: true, anisotropy: 8 }));
  const lavaMat = bag.own(new THREE.MeshBasicMaterial({ map: lavaTex, color: new THREE.Color(1.7, 1.45, 1.2) }));
  const lava = new THREE.Mesh(lavaGeo, lavaMat);
  lava.name = 'lava';
  group.add(lava);

  // ------------------------------------------------------------ 冻湖
  const lakeGeo = bag.own(new THREE.CircleGeometry(1, 56));
  lakeGeo.rotateX(-Math.PI / 2);
  lakeGeo.scale(FROZEN_LAKE.rx * 1.02, 1, FROZEN_LAKE.rz * 1.02);
  const lakeMat = bag.own(
    new THREE.MeshStandardMaterial({
      color: 0x8fc2ee,
      roughness: 0.1,
      metalness: 0.3,
      emissive: new THREE.Color(0.25, 0.6, 1.1),
      emissiveMap: veinTex,
      emissiveIntensity: 1.4,
    }),
  );
  const lake = new THREE.Mesh(lakeGeo, lakeMat);
  lake.position.set(FROZEN_LAKE.x, FROZEN_LAKE.y, FROZEN_LAKE.z);
  lake.name = 'frozen-lake';
  group.add(lake);

  // ------------------------------------------------------------ 远景：外圈群山 + 冰柱山 + 火山
  const far = buildFarMountains(bag, quality);
  group.add(far);

  return {
    group,
    veinTex,
    heightAt,
    update(dt: number): void {
      // 熔岩河向 +z（下游）流动
      lavaTex.offset.y -= dt * 0.075;
      lavaTex.offset.x += dt * 0.012;
    },
  };
}

/** 远处一圈低模群山：冰原一侧是雪顶和冰柱山，熔岩一侧是火山。 */
function buildFarMountains(bag: Bag, quality: Quality): THREE.Group {
  const g = new THREE.Group();
  g.name = 'far';
  const steps = quality === 'low' ? 72 : 132;
  const R = 1500;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const top = new THREE.Color();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const n = fbm(ca * 5 + 9, sa * 5 + 9, 4);
    const peak = 150 + 330 * Math.pow(n, 1.6) + 60 * Math.sin(a * 17 + n * 9);
    const side = smoothstep(-260, 260, ca * R);
    // 山顶 / 山腰 / 山脚 三排顶点
    top.setRGB(0.2, 0.27, 0.44).lerp(c.setRGB(0.036, 0.02, 0.02), side);
    c.setRGB(0.06, 0.1, 0.2).lerp(c.clone().setRGB(0.03, 0.015, 0.014), side);
    const mid = c.clone();
    c.setRGB(0.022, 0.04, 0.09).lerp(c.clone().setRGB(0.12, 0.03, 0.012), side);
    const base = c.clone();
    pos.push((R + 260) * ca, peak, (R + 260) * sa, (R - 60) * ca, peak * 0.55, (R - 60) * sa, (R - 420) * ca, -40, (R - 420) * sa);
    col.push(top.r, top.g, top.b, mid.r, mid.g, mid.b, base.r, base.g, base.b);
    if (i < steps) {
      const k = i * 3;
      idx.push(k, k + 1, k + 3, k + 1, k + 4, k + 3, k + 1, k + 2, k + 4, k + 2, k + 5, k + 4);
    }
  }
  const geo = bag.own(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  const mat = bag.own(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
  g.add(new THREE.Mesh(geo, mat));

  // 火山锥：东边远处，山顶一圈熔岩口
  const cone = bag.own(new THREE.CylinderGeometry(70, 460, 520, 20, 1, true));
  const coneMat = bag.own(new THREE.MeshBasicMaterial({ color: 0x150807, fog: false }));
  const volcano = new THREE.Mesh(cone, coneMat);
  volcano.position.set(1280, 220, -260);
  g.add(volcano);
  const craterGeo = bag.own(new THREE.CircleGeometry(72, 20));
  craterGeo.rotateX(-Math.PI / 2);
  const crater = new THREE.Mesh(craterGeo, bag.own(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.8, 0.15), fog: false })));
  crater.position.set(1280, 481, -260);
  g.add(crater);
  // 冰柱山：西边远处几根巨大的冰刺
  const spireGeo = bag.own(new THREE.ConeGeometry(1, 1, 6, 4));
  spireGeo.translate(0, 0.5, 0);
  {
    // 从山脚（融进夜色的深蓝）到山尖（泛着月光的冰蓝）渐变
    const p = spireGeo.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i);
      col[i * 3] = 0.02 + 0.1 * t * t;
      col[i * 3 + 1] = 0.035 + 0.16 * t * t;
      col[i * 3 + 2] = 0.08 + 0.28 * t * t;
    }
    spireGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const spireMat = bag.own(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  const spires: [number, number, number, number][] = [
    [-1150, -620, 130, 600],
    [-1320, -180, 165, 720],
    [-1080, 260, 115, 520],
    [-1380, 620, 150, 650],
    [-900, -900, 110, 480],
  ];
  for (const [x, z, r, h] of spires) {
    const m = new THREE.Mesh(spireGeo, spireMat);
    m.position.set(x, -20, z);
    m.scale.set(r, h, r);
    m.rotation.z = (x + z) * 0.0002;
    g.add(m);
  }
  return g;
}
