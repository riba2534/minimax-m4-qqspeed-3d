import type { CarSpec } from '../sim/types';
import { assembleCar } from './models';
import type { CarModel } from './types';

export { CAR_SPECS, getCarSpec } from './specs';
export type { CarModel, CarViewer } from './types';
export { createCarViewer } from './viewer';

/**
 * 按车型搭一辆车。paint 是车身颜色（#rrggbb），之后可以用 model.setPaint 换。
 * 车头朝 +Z，Y 向上，原点在车身中心的地面投影处。
 */
export function buildCarModel(spec: CarSpec, paint: string): CarModel {
  return assembleCar(spec, paint);
}
