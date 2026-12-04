import type { TrackFeature, TrackPoint } from '../types';

const DEG = Math.PI / 180;
const r2 = (v: number): number => Math.round(v * 100) / 100;

/**
 * 布局参数。控制点由下面的走线器按「直线 / 圆弧」生成，
 * 改半径和长度只动这一处，不用手算坐标。
 *
 * 平面坐标：x 向东，z 向南（俯视图里 z 向下）。航向角 φ 的方向 = (cos φ, sin φ)，
 * 右转 φ 增大。太阳在西南偏西的海面上，所以滨海直道向西开时落日在左前方。
 */
export const LAYOUT = {
  /** 起点线位置（滨海直道中段），向西发车；z 由发卡群决定（最后一条腿就是滨海直道） */
  start: { x: -110, headingDeg: 180 },
  /** 滨海直道高度；起点前后共 420 m 露天，再往西 120 m 穿岬角隧道 */
  seasideY: 4,
  plateauY: 22,
  hw: 8,
  seasideHw: 9,
  /** 隧道：露天直道尽头往西 */
  tunnelLen: 120,
  /** 隧道出口的右弯（开始爬坡回台地） */
  climbSweeper: { r: 80, y: 9 },
  climbNorth: { len: 152, y: 16.5 },
  climbTurn: { r: 60, y: 19 },
  /** 台地直道一（飞坡在这里） */
  plateau1: { len: 230, y: 20.8, rampAt: 70 },
  /** 台地 S 弯：左 40° 接右 40°，把路往北挪 60 m */
  esses: { r: 130, angleDeg: 40, y: 21.4 },
  /** 悬崖发卡群：四条腿沿 x 方向，z 每隔 2r 一条，逐级下降 */
  stack: {
    r: 28,
    legLen: 56,
    /** 腿的西端 x（奇数腿向西、偶数腿向东），东端 x = westX + legLen */
    westX: 64,
    firstLegZ: 84,
    legDrop: 4,
    topY: 20.5,
  },
} as const;

interface Mark {
  /** 控制点下标 */
  cp: number;
  /** 走线器累计的理论弧长 */
  s: number;
}

class PathBuilder {
  readonly pts: TrackPoint[] = [];
  /** 每个控制点对应的理论弧长 */
  readonly cpS: number[] = [0];
  readonly marks = new Map<string, Mark>();
  s = 0;
  private phi: number;
  private y: number;
  private hw: number;

  constructor(x: number, z: number, headingDeg: number, y: number, hw: number) {
    this.pts.push({ x, z, y, hw });
    this.phi = headingDeg * DEG;
    this.y = y;
    this.hw = hw;
  }

  /** 记下当前位置，供 features 和场景搭建引用 */
  mark(name: string): this {
    this.marks.set(name, { cp: this.pts.length - 1, s: this.s });
    return this;
  }

  /** 直线。每 95 m 左右放一个控制点，保证长直道真的是直的。 */
  straight(len: number, y1: number, hw: number = this.hw): this {
    // 负长度会让走线器倒着走：控制点会被当成多余的丢掉，累计弧长却已经乱了
    if (!(len > 0)) throw new Error(`直线长度必须为正：${len}`);
    const n = Math.max(1, Math.round(len / 95));
    const p0 = this.pts[this.pts.length - 1]!;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      this.pts.push({
        x: r2(p0.x + Math.cos(this.phi) * len * t),
        z: r2(p0.z + Math.sin(this.phi) * len * t),
        y: r2(this.y + (y1 - this.y) * t),
        hw,
      });
      this.cpS.push(this.s + len * t);
    }
    this.s += len;
    this.y = y1;
    this.hw = hw;
    return this;
  }

  /** 圆弧。angleDeg > 0 右转，< 0 左转；segs = 弧上分几段（一个弯 3–5 个控制点）。 */
  arc(r: number, angleDeg: number, y1: number, segs: number, hw: number = this.hw): this {
    const sgn = Math.sign(angleDeg);
    const p0 = this.pts[this.pts.length - 1]!;
    const cx = p0.x - sgn * r * Math.sin(this.phi);
    const cz = p0.z + sgn * r * Math.cos(this.phi);
    const a = angleDeg * DEG;
    const len = Math.abs(a) * r;
    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      const ph = this.phi + a * t;
      this.pts.push({
        x: r2(cx + sgn * r * Math.sin(ph)),
        z: r2(cz - sgn * r * Math.cos(ph)),
        y: r2(this.y + (y1 - this.y) * t),
        hw,
      });
      this.cpS.push(this.s + len * t);
    }
    this.s += len;
    this.phi += a;
    this.y = y1;
    this.hw = hw;
    return this;
  }

  /** 弧长（相对某个标记的偏移）→ 控制点参数 at */
  at(name: string, offset = 0): number {
    const m = this.marks.get(name);
    if (!m) throw new Error(`布局里没有标记 ${name}`);
    const s = m.s + offset;
    const last = this.cpS.length - 1;
    let i = Math.min(m.cp, last);
    while (i > 0 && this.cpS[i]! > s) i--;
    while (i < last && this.cpS[i + 1]! <= s) i++;
    // 最后一段是「最后一个控制点 → 起点」
    const s0 = this.cpS[i]!;
    const s1 = i < last ? this.cpS[i + 1]! : this.s;
    return r2((i + Math.max(0, Math.min(1, (s - s0) / (s1 - s0 || 1)))) * 1000) / 1000;
  }
}

function build(): { points: TrackPoint[]; features: TrackFeature[]; total: number } {
  const L = LAYOUT;
  const st = L.stack;
  const seasideZ = st.firstLegZ + 4 * 2 * st.r;
  const p = new PathBuilder(L.start.x, seasideZ, L.start.headingDeg, L.seasideY, L.seasideHw).mark('start');

  // ---- 滨海直道（起点线之后）+ 隧道 + 爬坡回台地
  const openAfterStart = 190;
  p.straight(openAfterStart, L.seasideY).mark('tunnel');
  p.straight(L.tunnelLen, L.seasideY).mark('tunnelExit');
  p.arc(L.climbSweeper.r, 90, L.climbSweeper.y, 4, L.hw).mark('north');
  p.straight(L.climbNorth.len, L.climbNorth.y);
  p.arc(L.climbTurn.r, 90, L.climbTurn.y, 3).mark('plateau1');
  p.straight(L.plateau1.len, L.plateau1.y).mark('esses');
  p.arc(L.esses.r, -L.esses.angleDeg, L.esses.y, 3);
  p.arc(L.esses.r, L.esses.angleDeg, L.esses.y, 3).mark('plateau2');

  // ---- T1：180° 右弯，从台地边缘转到悬崖顶
  const plateau2Z = p.pts[p.pts.length - 1]!.z;
  const t1r = (st.firstLegZ - plateau2Z) / 2;
  p.straight(st.westX + st.legLen - p.pts[p.pts.length - 1]!.x, L.plateauY).mark('t1');
  p.arc(t1r, 180, st.topY, 6).mark('leg1');

  // ---- 四个发卡：腿向西 → 左转发卡 → 腿向东 → 右转发卡 …
  let y = st.topY;
  for (let i = 0; i < 4; i++) {
    p.straight(st.legLen, y - st.legDrop).mark(`leg${i + 2}`);
    // 样条过控制点时曲率会往控制点上挤：180° 的弯分 5 段（每段 36°）才能保住设计半径
    p.arc(st.r, i % 2 === 0 ? -180 : 180, y - st.legDrop, 5).mark(`hairpin${i + 1}`);
    y -= st.legDrop;
  }

  // ---- 回到起点线：最后一段露天滨海直道
  const last = st.westX + st.legLen - L.start.x;
  p.straight(last, L.seasideY, L.seasideHw);
  // 走线器最后落回起点，起点这个控制点不能重复
  p.pts.pop();
  p.cpS.pop();
  p.mark('end');

  const features: TrackFeature[] = [
    // 滨海直道上的两个加速带：起点前一个（冲线用），起点后一个
    { type: 'boost', at: p.at('end', -(last - 130)) },
    { type: 'boost', at: p.at('start', 140) },
    { type: 'tunnel', at: p.at('tunnel'), len: L.tunnelLen },
    { type: 'ramp', at: p.at('plateau1', L.plateau1.rampAt), len: 24, height: 3, drop: 5 },
    { type: 'itemRow', at: p.at('north', 60) },
    { type: 'itemRow', at: p.at('plateau1', 170) },
    { type: 'itemRow', at: p.at('plateau2', 70) },
    { type: 'scenery', at: p.at('leg1'), len: 4 * (st.legLen + Math.PI * st.r), kind: 'hairpin' },
  ];
  return { points: p.pts, features, total: p.s };
}

const built = build();

export const points: TrackPoint[] = built.points;
export const features: TrackFeature[] = built.features;

/** 发卡群的平面位置，场景搭建（梯田式悬崖）要用 */
export const STACK = {
  westX: LAYOUT.stack.westX,
  eastX: LAYOUT.stack.westX + LAYOUT.stack.legLen,
  legZ: [0, 1, 2, 3, 4].map((i) => LAYOUT.stack.firstLegZ + i * 2 * LAYOUT.stack.r),
  r: LAYOUT.stack.r,
} as const;
