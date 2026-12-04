import type * as THREE from 'three';
import type { CarSpec } from '../sim/types';

/**
 * 车辆模型约定：
 *   - 车头朝 +Z，Y 向上，+X 是车的左侧；原点在车身中心的地面投影处。
 *   - 尺寸参考：长 3.6–4.2 m，宽 1.9–2.1 m，高 1.0–1.3 m；车轮半径约 0.36 m。
 *   - 根节点不要放进任何缩放或旋转，由 CarVisual 统一摆位。
 */
export interface CarModel {
  root: THREE.Group;
  /** 四个车轮节点，顺序：左前、右前、左后、右后。绕自身 X 轴转 = 滚动 */
  wheels: THREE.Object3D[];
  /** 排气口节点，1–2 个，位于车尾。尾焰特效挂在这里 */
  exhausts: THREE.Object3D[];
  /** 换涂装颜色（#rrggbb） */
  setPaint(color: string): void;
  /** 每帧调用：speed 车速 m/s，steer 转向 -1..1（右为正），dt 秒 */
  animate?(speed: number, steer: number, dt: number): void;
  dispose(): void;
}

/** 车库 / 菜单里的 3D 展台 */
export interface CarViewer {
  readonly canvas: HTMLCanvasElement;
  setCar(spec: CarSpec, paint: string): void;
  /** 自动旋转 */
  setAutoRotate(on: boolean): void;
  /** 画布 CSS 尺寸变了之后调用 */
  resize(): void;
  dispose(): void;
}
