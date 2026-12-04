import { App } from './app/App';

const root = document.getElementById('app');
if (root) {
  try {
    const app = new App(root);
    if (import.meta.env.DEV) (window as unknown as { __app: App }).__app = app;
    // 开发工具（scripts/shot.mjs）据此判断页面已就绪
    (window as unknown as { __ready: boolean }).__ready = true;
  } catch (err) {
    // 多半是浏览器不支持 WebGL
    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;inset:0;display:grid;place-items:center;padding:24px;color:#fff;font:16px/1.6 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;text-align:center';
    box.textContent = `游戏启动失败：${err instanceof Error ? err.message : String(err)}。请换用新版 Chrome / Edge / Safari，并确认已开启 WebGL。`;
    document.body.appendChild(box);
    console.error(err);
  }
}
