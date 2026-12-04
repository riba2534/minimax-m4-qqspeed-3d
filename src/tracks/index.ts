import { exampleTrack } from './_example';
import { track as frostfire } from './frostfire-canyon';
import { track as neon } from './neon-city';
import { track as seaside } from './seaside-hairpin';
import { track as sakura } from './sakura-avenue';
import type { TrackDef } from './types';

/** 全部赛道。顺序即菜单里的展示顺序。example 只用于开发，不进菜单。 */
export const TRACKS: TrackDef[] = [sakura, seaside, neon, frostfire];

export const DEV_TRACKS: TrackDef[] = [exampleTrack];

export function getTrackDef(id: string): TrackDef | undefined {
  return [...TRACKS, ...DEV_TRACKS].find((t) => t.id === id);
}
