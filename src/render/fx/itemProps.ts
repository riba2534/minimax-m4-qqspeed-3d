import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { moveToward } from '../../core/math';
import type { ItemSystem } from '../../sim/items';
import type { Track, TrackFrame } from '../../sim/track';
import type { ItemBox } from '../../sim/types';
import { FRAME } from './atlas';
import type { Particles } from './particles';

const MAX_BOXES = 96;
const MAX_MISSILES = 8;
const MAX_OIL = 8;

const BOX_VERT = /* glsl */ `
varying vec2 vUv;
varying float vRim;
varying vec3 vCol;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
  vRim = 1.0 - abs(dot(vN, normalize(cameraPosition - wp.xyz)));
  vCol = instanceColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BOX_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vRim;
varying vec3 vCol;
void main() {
  vec2 q = abs(vUv - 0.5);
  float edge = max(q.x, q.y) * 2.0;
  float border = smoothstep(0.74, 0.86, edge);            // 亮边框
  float diamond = 1.0 - smoothstep(0.25, 0.29, q.x + q.y); // 中央菱形标
  float core = 1.0 - smoothstep(0.0, 0.75, length(vUv - 0.5) * 1.5);
  vec3 col = vCol * (0.3 + core * 0.55 + border * 1.3 + vRim * vRim * 0.9) + vec3(1.0) * diamond * 1.5;
  gl_FragColor = vec4(col, 0.5 + border * 0.4 + diamond * 0.45);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function paint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.attributes.position!.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** 追踪弹：弹体 + 弹头 + 喷口 + 四片尾翼，合成一个几何体，尖端朝 +Z */
function missileGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const body = paint(new THREE.CylinderGeometry(0.2, 0.2, 1.5, 12), 0xe8ecf2);
  body.rotateX(Math.PI / 2);
  const nose = paint(new THREE.ConeGeometry(0.2, 0.6, 12), 0xff3b30);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 0, 1.05);
  const nozzle = paint(new THREE.CylinderGeometry(0.17, 0.13, 0.22, 12), 0x2a2f3a);
  nozzle.rotateX(Math.PI / 2);
  nozzle.translate(0, 0, -0.86);
  parts.push(body, nose, nozzle);
  for (let i = 0; i < 4; i++) {
    const fin = paint(new THREE.BoxGeometry(0.04, 0.46, 0.5), 0xff3b30);
    fin.translate(0, 0.36, -0.55);
    fin.rotateZ((i * Math.PI) / 2);
    parts.push(fin);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('追踪弹几何体合并失败');
  return merged;
}

function oilTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (!g) throw new Error('拿不到 2D canvas 上下文');
  const cx = 128;
  const R = 118;
  g.beginPath();
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const r = R * (0.8 + 0.11 * Math.sin(a * 3 + 0.6) + 0.06 * Math.sin(a * 5 + 2.1) + 0.035 * Math.sin(a * 9 + 1));
    const x = cx + Math.cos(a) * r;
    const y = cx + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fillStyle = '#050509';
  g.fill();
  // 油膜的彩虹反光：越靠边越明显
  g.save();
  g.clip();
  const grad = g.createRadialGradient(cx, cx, R * 0.15, cx, cx, R);
  grad.addColorStop(0, 'rgba(30,24,60,0.5)');
  grad.addColorStop(0.55, 'rgba(16,70,78,0.4)');
  grad.addColorStop(0.85, 'rgba(96,40,120,0.65)');
  grad.addColorStop(1, 'rgba(150,90,40,0.7)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(255,255,255,0.13)';
  g.beginPath();
  g.ellipse(cx - 34, cx - 40, 40, 13, -0.5, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(cx + 40, cx + 30, 16, 6, 0.4, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const u = t - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}

interface MissileSlot {
  id: number;
  used: boolean;
  acc: number;
}

interface OilSlot {
  id: number;
  used: boolean;
  k: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
}

/**
 * 道具模式的场景物体：道具箱、追踪弹、油渍。
 * 数量都有上限、全部预先建好；sim 那边增删物体时这里只是换一下槽位，不新建对象。
 */
export class ItemProps {
  readonly group = new THREE.Group();
  private readonly boxes: THREE.InstancedMesh;
  private readonly boxK = new Float32Array(MAX_BOXES);
  private readonly missiles: THREE.InstancedMesh;
  private readonly missileSlots: MissileSlot[] = [];
  private readonly oilGeo: THREE.PlaneGeometry;
  private readonly oilTex: THREE.CanvasTexture;
  private readonly oilSlots: OilSlot[] = [];
  private readonly frame: TrackFrame = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 1, rx: -1, rz: 0, slope: 0, hw: 8, curv: 0 };
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private lastBoxes: ItemBox[] = [];

  constructor(private track: Track) {
    this.group.name = 'items';

    // ---- 道具箱
    const boxMat = new THREE.ShaderMaterial({
      vertexShader: BOX_VERT,
      fragmentShader: BOX_FRAG,
      transparent: true,
    });
    this.boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), boxMat, MAX_BOXES);
    this.boxes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.boxes.setColorAt(0, this.c.setRGB(1, 1, 1));
    this.boxes.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.boxes.count = 0;
    this.boxes.frustumCulled = false;
    this.boxes.renderOrder = 8;
    this.group.add(this.boxes);

    // ---- 追踪弹
    const missileMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35, emissive: 0x2a0c04 });
    this.missiles = new THREE.InstancedMesh(missileGeometry(), missileMat, MAX_MISSILES);
    this.missiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.missiles.count = 0;
    this.missiles.frustumCulled = false;
    this.group.add(this.missiles);
    for (let i = 0; i < MAX_MISSILES; i++) this.missileSlots.push({ id: -1, used: false, acc: 0 });

    // ---- 油渍
    this.oilGeo = new THREE.PlaneGeometry(4.8, 4.8);
    this.oilGeo.rotateX(-Math.PI / 2);
    this.oilTex = oilTexture();
    for (let i = 0; i < MAX_OIL; i++) {
      const mat = new THREE.MeshStandardMaterial({
        map: this.oilTex,
        transparent: true,
        depthWrite: false,
        roughness: 0.1,
        metalness: 0.55,
        emissive: 0x140c22,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const mesh = new THREE.Mesh(this.oilGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.oilSlots.push({ id: -1, used: false, k: 0, mesh, mat });
    }
  }

  /** 找道具箱的位置（拾取特效要用） */
  boxPos(id: number, out: THREE.Vector3): boolean {
    for (const b of this.lastBoxes) {
      if (b.id === id) {
        out.set(b.x, b.y, b.z);
        return true;
      }
    }
    return false;
  }

  sync(items: ItemSystem, dt: number, time: number, P: Particles, rate: number): void {
    this.lastBoxes = items.boxes;

    // ---- 道具箱：悬浮旋转；被吃掉后迅速消失，复活时弹出来
    const n = Math.min(items.boxes.length, MAX_BOXES);
    for (let i = 0; i < n; i++) {
      const b = items.boxes[i]!;
      const k = (this.boxK[i] = moveToward(this.boxK[i]!, b.active ? 1 : 0, dt * (b.active ? 1.8 : 7)));
      if (k <= 0) {
        this.m.makeScale(0, 0, 0);
        this.boxes.setMatrixAt(i, this.m);
        continue;
      }
      const sc = easeOutBack(k) * 1.15;
      const bob = Math.sin(time * 2.1 + i * 1.3) * 0.16;
      this.e.set(0.5, time * 1.3 + i * 0.7, 0.35);
      this.m.compose(this.p.set(b.x, b.y + bob, b.z), this.q.setFromEuler(this.e), this.s.set(sc, sc, sc));
      this.boxes.setMatrixAt(i, this.m);
      const hue = 0.5 + 0.5 * Math.sin(time * 1.2 + i * 0.9);
      const r = 0.2 + 0.8 * hue;
      const g = 0.9 - 0.6 * hue;
      const bl = 1.0 - 0.1 * hue;
      this.boxes.setColorAt(i, this.c.setRGB(r * 1.6, g * 1.6, bl * 1.6));
      // 光晕：箱体周围一团柔光 + 地面一圈
      P.sprite(b.x, b.y + bob, b.z, 3.4 * sc, 0, FRAME.glow, 1, r, g, bl, 0.2 * k, b.y - 1.2);
      P.ground(b.x, b.y - 1.15, b.z, 2.8 * sc, time * 0.6 + i, FRAME.glow, 1, r, g, bl, 0.28 * k);
    }
    this.boxes.count = n;
    this.boxes.visible = n > 0;
    this.boxes.instanceMatrix.needsUpdate = true;
    if (this.boxes.instanceColor) this.boxes.instanceColor.needsUpdate = true;

    // ---- 追踪弹
    for (const sl of this.missileSlots) sl.used = false;
    let mn = 0;
    const f = this.frame;
    for (const pr of items.projectiles) {
      let slot: MissileSlot | undefined;
      for (const sl of this.missileSlots) if (sl.id === pr.id) slot = sl;
      if (!slot) {
        for (const sl of this.missileSlots) {
          if (sl.id === -1) {
            slot = sl;
            slot.id = pr.id;
            slot.acc = 0;
            break;
          }
        }
      }
      if (!slot) continue;
      slot.used = true;
      this.track.frameAt(pr.s, f);
      const yaw = Math.atan2(f.tx, f.tz);
      this.e.set(0, yaw, time * 9, 'YXZ');
      this.m.compose(this.p.set(pr.x, pr.y + 0.85, pr.z), this.q.setFromEuler(this.e), this.s.set(1.15, 1.15, 1.15));
      this.missiles.setMatrixAt(mn++, this.m);
      // 尾焰和烟迹
      const tx = pr.x - f.tx * 1.25;
      const ty = pr.y + 0.85;
      const tz = pr.z - f.tz * 1.25;
      P.sprite(tx, ty, tz, 1.3, 0, FRAME.glow, 1, 1.0, 0.62, 0.22, 0.95);
      P.streak(tx - f.tx * 0.5, ty, tz - f.tz * 0.5, -f.tx * 2.2, 0, -f.tz * 2.2, 0.34, FRAME.streak, 1, 1.0, 0.75, 0.35, 0.9);
      slot.acc += dt * 34 * rate;
      while (slot.acc >= 1) {
        slot.acc -= 1;
        const sp = P.spec;
        sp.x = tx;
        sp.y = ty;
        sp.z = tz;
        sp.vx = -f.tx * 5 + (Math.random() - 0.5) * 1.5;
        sp.vy = 0.6 + Math.random() * 0.8;
        sp.vz = -f.tz * 5 + (Math.random() - 0.5) * 1.5;
        sp.life = 0.5 + Math.random() * 0.4;
        sp.size0 = 0.45;
        sp.size1 = 1.6;
        sp.r = 0.72;
        sp.g = 0.72;
        sp.b = 0.76;
        sp.alpha = 0.34;
        sp.frame = Math.random() < 0.5 ? FRAME.puff : FRAME.puff2;
        sp.add = 0;
        sp.mode = 0;
        sp.drag = 1.5;
        sp.grav = -0.5;
        sp.rot = Math.random() * 6.28;
        sp.spin = (Math.random() - 0.5) * 2;
        sp.sx = 0;
        sp.sy = 1;
        sp.sz = 0;
        sp.stretch = 0;
        sp.fadeIn = 0.1;
        sp.fadeOut = 1;
        sp.floor = -1e9;
        sp.bounce = 0;
        sp.soft = 0;
        P.emit(sp);
      }
    }
    for (const sl of this.missileSlots) if (!sl.used) sl.id = -1;
    this.missiles.count = mn;
    this.missiles.visible = mn > 0;
    this.missiles.instanceMatrix.needsUpdate = true;

    // ---- 油渍：新出现的摊开，被碾掉或到时间后收拢消失；快消失时闪烁提醒
    for (const sl of this.oilSlots) sl.used = false;
    for (const h of items.hazards) {
      let slot: OilSlot | undefined;
      for (const sl of this.oilSlots) if (sl.id === h.id) slot = sl;
      if (!slot) {
        for (const sl of this.oilSlots) {
          if (sl.id === -1) {
            slot = sl;
            slot.id = h.id;
            slot.k = 0;
            break;
          }
        }
      }
      if (!slot) continue;
      slot.used = true;
      slot.k = Math.min(1, slot.k + dt * 5);
      const blink = h.ttl < 2.5 ? 0.55 + 0.45 * Math.sin(h.ttl * 14) : 1;
      slot.mesh.visible = true;
      slot.mesh.position.set(h.x, h.y + 0.05, h.z);
      slot.mesh.rotation.y = this.track.headingAt(h.s);
      slot.mesh.scale.setScalar(0.3 + 0.7 * slot.k);
      slot.mat.opacity = slot.k * blink;
    }
    for (const sl of this.oilSlots) {
      if (sl.used) continue;
      sl.id = -1;
      if (sl.k <= 0) continue;
      sl.k = Math.max(0, sl.k - dt * 4);
      sl.mat.opacity = sl.k;
      sl.mesh.scale.setScalar(0.3 + 0.7 * sl.k);
      if (sl.k <= 0) sl.mesh.visible = false;
    }
  }

  /** 把油渍贴图先传到显存：进比赛时调用 */
  warmup(renderer: THREE.WebGLRenderer): void {
    renderer.initTexture(this.oilTex);
  }

  dispose(): void {
    this.boxes.geometry.dispose();
    (this.boxes.material as THREE.Material).dispose();
    this.boxes.dispose();
    this.missiles.geometry.dispose();
    (this.missiles.material as THREE.Material).dispose();
    this.missiles.dispose();
    this.oilGeo.dispose();
    this.oilTex.dispose();
    for (const sl of this.oilSlots) sl.mat.dispose();
    this.group.removeFromParent();
  }
}
