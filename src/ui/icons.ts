import type { ItemId } from '../sim/types';

/**
 * 全部图标都是手写的内联 SVG（48×48），不引用任何图片或图标库。
 * 颜色写在图形里，道具槽 / 按钮只负责发光和底板。
 */

const svg = (body: string): string =>
  `<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ITEM_ICONS: Record<ItemId, string> = {
  // 追踪弹：斜飞的弹体 + 尾焰
  missile: svg(
    `<g transform="rotate(45 24 24)">
      <path d="M24 2c4 4 5.5 9 5.5 14v13h-11V16c0-5 1.5-10 5.5-14z" fill="#eef4ff"/>
      <path d="M18.5 22l-6.5 7v6l6.5-3.5zM29.5 22l6.5 7v6l-6.5-3.5z" fill="#ff4d6d"/>
      <rect x="19.5" y="13" width="9" height="4.5" rx="1" fill="#27d7ff"/>
      <path d="M20.5 30h7l-3.5 15z" fill="#ffb020"/>
      <path d="M22.5 30h3l-1.5 8z" fill="#fff3c4"/>
    </g>`,
  ),
  // 护盾：盾形 + 闪电纹
  shield: svg(
    `<path d="M24 3l17 6v13c0 10.5-7 18.5-17 23C14 40.5 7 32.5 7 22V9z" fill="#1fb6ff"/>
    <path d="M24 3l17 6v13c0 10.5-7 18.5-17 23z" fill="#5fe0ff"/>
    <path d="M26 11l-9 14h6l-2 12 10-16h-6z" fill="#fff"/>`,
  ),
  // 油渍：一滩油 + 油滴
  oil: svg(
    `<path d="M6 33c0-5 6-8 11-8 3-6 13-6 15 0 6 0 10 3.5 10 8s-5 8-11 8H17c-6 0-11-3-11-8z" fill="#3a2a55"/>
    <path d="M10 32c2-3 7-4 11-4 3-5 10-5 12 0 5 0 7 2 7 4-3 3-9 4-16 4-6 0-12-1-14-4z" fill="#6b4fa0"/>
    <path d="M24 4c3.5 5 6 8.5 6 12a6 6 0 01-12 0c0-3.5 2.5-7 6-12z" fill="#ffc233"/>
    <path d="M21.5 17.5c0-2 1-4 2-5.5" stroke="#fff3c4" stroke-width="1.6" stroke-linecap="round"/>`,
  ),
  // 闪电
  lightning: svg(
    `<path d="M29 2L9 27h12l-4 19 22-28H26z" fill="#ffd23f"/>
    <path d="M26.5 9L15 24.5h9.5l-2.5 12L35 21h-10z" fill="#fff6c9"/>`,
  ),
  // 磁铁：U 形磁铁
  magnet: svg(
    `<path d="M8 6h11v17a5 5 0 0010 0V6h11v17a16 16 0 01-32 0z" fill="#ff3d5e"/>
    <path d="M8 6h11v8H8zM29 6h11v8H29z" fill="#eef4ff"/>
    <path d="M19 23a5 5 0 0010 0v-3H19z" fill="#c81e3d"/>`,
  ),
  // 迷雾：三层雾条
  fog: svg(
    `<rect x="5" y="10" width="38" height="8" rx="4" fill="#dfe9f7"/>
    <rect x="11" y="21" width="32" height="8" rx="4" fill="#b9c8de"/>
    <rect x="3" y="32" width="30" height="8" rx="4" fill="#93a6c4"/>
    <circle cx="38" cy="36" r="3" fill="#93a6c4"/>`,
  ),
};

export const UI_ICONS = {
  pause: svg(`<path d="M14 9h7v30h-7zM27 9h7v30h-7z" fill="currentColor"/>`),
  reset: svg(
    `<path d="M24 9a15 15 0 1014.2 10.1" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
    <path d="M23 1l10 8-10 8z" fill="currentColor"/>`,
  ),
  left: svg(`<path d="M30 8L14 24l16 16" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`),
  right: svg(`<path d="M18 8l16 16-16 16" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`),
  play: svg(`<path d="M15 8l24 16-24 16z" fill="currentColor"/>`),
  back: svg(`<path d="M28 8L12 24l16 16M38 8L22 24l16 16" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`),
  // 漂移：甩尾的胎痕
  drift: svg(
    `<path d="M8 40c2-14 10-20 20-22s14-6 12-12" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>
    <path d="M18 44c2-10 8-15 16-17s12-6 11-11" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" opacity=".6"/>`,
  ),
  // 小喷：向上的双箭头
  boost: svg(`<path d="M10 27l14-14 14 14M10 42l14-14 14 14" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>`),
  // 氮气：火焰
  nitro: svg(
    `<path d="M25 2c1 9 12 14 12 27a13 13 0 01-26 0c0-6 3-9 5-13 1 4 3 5 5 5 1-6-1-12 4-19z" fill="currentColor"/>
    <path d="M24 26c3 4 6 6 6 10a6 6 0 01-12 0c0-3 3-5 6-10z" fill="#0b1020" opacity=".45"/>`,
  ),
  item: svg(
    `<path d="M24 4l18 10v20L24 44 6 34V14z" fill="currentColor" opacity=".22"/>
    <path d="M24 4l18 10v20L24 44 6 34V14z" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
    <path d="M18 18c0-4 3-6 6-6s6 2 6 5.5c0 4-6 4.5-6 9" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
    <circle cx="24" cy="33" r="2.2" fill="currentColor"/>`,
  ),
  brake: svg(
    `<rect x="12" y="8" width="24" height="32" rx="5" stroke="currentColor" stroke-width="4"/>
    <path d="M18 17h12M18 24h12M18 31h12" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>`,
  ),
  warn: svg(
    `<path d="M24 4l21 37H3z" fill="currentColor"/>
    <path d="M24 16v13" stroke="#0b1020" stroke-width="5" stroke-linecap="round"/>
    <circle cx="24" cy="35" r="2.8" fill="#0b1020"/>`,
  ),
  // 提示：圆圈里的 i
  info: svg(
    `<circle cx="24" cy="24" r="19" stroke="currentColor" stroke-width="4"/>
    <path d="M24 22v13" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
    <circle cx="24" cy="14" r="2.8" fill="currentColor"/>`,
  ),
  // 观战：眼睛
  eye: svg(
    `<path d="M3 24c5-9 12-13 21-13s16 4 21 13c-5 9-12 13-21 13S8 33 3 24z" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>
    <circle cx="24" cy="24" r="6.5" fill="currentColor"/>`,
  ),
  gear: svg(
    `<path d="M24 15a9 9 0 100 18 9 9 0 000-18z" stroke="currentColor" stroke-width="4"/>
    <path d="M24 3v6M24 39v6M3 24h6M39 24h6M9.2 9.2l4.2 4.2M34.6 34.6l4.2 4.2M9.2 38.8l4.2-4.2M34.6 13.4l4.2-4.2" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>`,
  ),
  help: svg(
    `<circle cx="24" cy="24" r="19" stroke="currentColor" stroke-width="4"/>
    <path d="M17.5 19c0-4 3-6.5 6.5-6.5s6.5 2.5 6.5 6c0 4.5-6.5 5-6.5 10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
    <circle cx="24" cy="35" r="2.5" fill="currentColor"/>`,
  ),
  users: svg(
    `<circle cx="17" cy="16" r="7" fill="currentColor"/>
    <path d="M4 40c0-8 6-13 13-13s13 5 13 13z" fill="currentColor"/>
    <circle cx="34" cy="18" r="5.5" fill="currentColor" opacity=".6"/>
    <path d="M31 28c7-1 13 4 13 12H32c0-5-1-9-1-12z" fill="currentColor" opacity=".6"/>`,
  ),
  garage: svg(
    `<path d="M5 20L24 7l19 13v21H5z" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>
    <path d="M12 41V27h24v14M12 33h24" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>`,
  ),
  flag: svg(
    `<path d="M11 5v38" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M13 8h26l-6 8 6 8H13z" fill="currentColor"/>`,
  ),
  star: svg(
    `<path d="M24 3l6.3 13.6 14.7 1.7-10.9 10 3 14.7L24 35.6 10.9 43l3-14.7L3 18.3l14.7-1.7z" fill="currentColor" stroke="#6b3d00" stroke-width="3" stroke-linejoin="round" paint-order="stroke"/>
    <path d="M24 9l3.6 8 8.6 1-6.4 5.9 1.8 8.5L24 28.4l-7.6 4 1.8-8.5-6.4-5.9 8.6-1z" fill="#fff6c9"/>`,
  ),
  home: svg(`<path d="M6 23L24 7l18 16v18H30V29H18v12H6z" fill="currentColor"/>`),
  lock: svg(
    `<rect x="9" y="21" width="30" height="21" rx="4" fill="currentColor"/>
    <path d="M15 21v-6a9 9 0 0118 0v6" stroke="currentColor" stroke-width="4.5"/>`,
  ),
} as const;

/** 难度 1..5 → 五个小斜块的 HTML（纯 CSS 图形，不依赖字体里有没有 ★） */
export function difficultyPips(level: number, max = 5): string {
  let out = '<span class="qq-pips" aria-hidden="true">';
  for (let i = 1; i <= max; i++) out += `<i class="${i <= level ? 'on' : ''}"></i>`;
  return `${out}</span>`;
}
