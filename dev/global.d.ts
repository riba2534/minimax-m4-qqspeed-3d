/** dev 目录下的预览页和自动化脚本共用的全局变量 */
interface Window {
  /** 页面渲染出第一帧后设为 true，scripts/shot.mjs 据此判断就绪 */
  __ready?: boolean;
  /** 开发模式下由 src/main.ts 挂上的 App 实例 */
  __app?: unknown;
  /** dev/audio.html 的离线渲染报告 */
  __audioReport?: unknown;
}
