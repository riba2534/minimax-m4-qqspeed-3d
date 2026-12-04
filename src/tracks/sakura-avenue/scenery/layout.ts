/**
 * 落樱大道的场景布局常量。地形、树木、物件都按这里的坐标摆。
 * 坐标系：x 向右、z 向下（俯视图），y 向上；起点线在 (0, 0)，主直道沿 +z。
 */

/** 水面高度。路面最低处约 -1.2，地形不会低于 -1.7，所以水面只在挖出来的河道里露出来 */
export const WATER_Y = -2.2;
/** 河床高度 */
export const BED_Y = -4.2;
/** 河岸顶的高度（比周围地面略高，min 之后只会在河道范围内切到地面） */
export const BANK_TOP = 0.8;
/** 桥下地面高度：桥面架空在这一层之上 */
export const BANK_Y = -0.6;

/** 河道中心线：南边远处的湖 → 穿过桥下 → 场内的水池 */
export const RIVER: readonly (readonly [number, number])[] = [
  [150, 660],
  [128, 585],
  [158, 505],
  [134, 420],
  [152, 330],
  [141, 276],
  [140, 240],
  [137, 204],
  [130, 176],
];

/** 场内的水池（椭圆），中心有小岛 */
export const POND = { x: 122, z: 120, rx: 78, rz: 58 };

/** 桥：路面架空的一段（弧长）。河道在正中间穿过 */
export const BRIDGE = { s0: 298, s1: 364, ramp: 12 };

/** 人工堆的小山丘 */
export const HILLS: readonly { x: number; z: number; r: number; h: number }[] = [
  { x: 300, z: 55, r: 62, h: 9 }, // 五重塔
  { x: 480, z: -40, r: 20, h: 2.4 }, // 小神社
  { x: 228, z: 318, r: 22, h: 2.2 }, // 风车
];

/** 油菜花田（椭圆） */
export const FLOWER_FIELDS: readonly { x: number; z: number; rx: number; rz: number }[] = [
  { x: 272, z: 266, rx: 72, rz: 26 },
  { x: 396, z: 20, rx: 26, rz: 84 },
  { x: -42, z: 214, rx: 46, rz: 30 },
  { x: 120, z: -190, rx: 50, rz: 26 },
];

/** 茶屋、摊位、看台所在的铺装广场（椭圆） */
export const PLAZAS: readonly { x: number; z: number; rx: number; rz: number }[] = [
  { x: 32, z: -52, rx: 26, rz: 52 },
  { x: -26, z: 10, rx: 16, rz: 30 },
];

/** 樱花拱廊的弧长范围（终点前的最后一段直道） */
export const TUNNEL = { s0: -196, s1: -52 };

/** 场景里的地标 */
export const SPOTS = {
  teaHouse: { x: 36, z: -76, rot: -Math.PI / 2 },
  grandstand: { x: -21, z: 12, rot: Math.PI / 2 },
  pagoda: { x: 300, z: 55 },
  windmill: { x: 228, z: 318, rot: -1.85 },
  shrine: { x: 480, z: -40, rot: -Math.PI / 2 },
  giantTree: { x: 254, z: -366 },
  pavilion: { x: POND.x, z: POND.z },
} as const;

/** 这些地方不种树（留给建筑和地标） */
export const RESERVED: readonly { x: number; z: number; r: number }[] = [
  { x: SPOTS.teaHouse.x, z: SPOTS.teaHouse.z, r: 17 },
  { x: SPOTS.grandstand.x, z: SPOTS.grandstand.z, r: 24 },
  { x: SPOTS.pagoda.x, z: SPOTS.pagoda.z, r: 15 },
  { x: SPOTS.windmill.x, z: SPOTS.windmill.z, r: 11 },
  { x: SPOTS.shrine.x, z: SPOTS.shrine.z, r: 9 },
  { x: SPOTS.giantTree.x, z: SPOTS.giantTree.z, r: 15 },
  { x: SPOTS.pavilion.x, z: SPOTS.pavilion.z, r: 22 },
];
