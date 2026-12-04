import type { ResultsData, UI, UIContext } from './types';

export type * from './types';

/** 占位界面：只有「开始比赛」按钮、几行 HUD 文字和成绩列表。正式界面在 src/ui 里重写。 */
export function createUI(root: HTMLElement, ctx: UIContext): UI {
  const style = document.createElement('style');
  style.textContent = `
    .ui-stub { position: absolute; inset: 0; color: #fff; font: 16px/1.5 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; pointer-events: none; }
    .ui-stub > * { pointer-events: auto; }
    .ui-stub button { font: inherit; padding: 12px 32px; margin: 24px; cursor: pointer; }
    .ui-stub pre { margin: 0 24px; text-shadow: 0 1px 3px #000; pointer-events: none; }
  `;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.className = 'ui-stub';
  root.appendChild(box);

  const render = (html: string): void => {
    box.innerHTML = html;
  };
  render('<button data-act="start">开始比赛</button>');
  box.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).dataset.act;
    if (act === 'start') ctx.actions.startRace();
    if (act === 'menu') ctx.actions.toMenu();
    if (act === 'again') ctx.actions.restart();
    if (act === 'resume') ctx.actions.resume();
  });

  let last = '';
  return {
    show(screen, data): void {
      if (screen === 'menu') render('<button data-act="start">开始比赛</button>');
      else if (screen === 'pause') render('<button data-act="resume">继续</button><button data-act="menu">退出</button>');
      else if (screen === 'results') {
        const r = data as ResultsData;
        render(
          `<h2 style="margin:24px">${r.trackName} 成绩</h2><pre>${r.standings
            .map((s) => `${s.rank}. ${s.name}  ${s.time.toFixed(2)}s`)
            .join('\n')}</pre><button data-act="again">再来一局</button><button data-act="menu">返回菜单</button>`,
        );
      } else if (screen === 'error') {
        render(`<pre>出错了：${(data as { message: string }).message}</pre>`);
      } else render('');
    },
    progress(): void {},
    hud(s): void {
      const text = `第 ${s.rank}/${s.total} 名  圈 ${s.lap}/${s.totalLaps}  ${s.speedKmh.toFixed(0)} km/h  氮气 ${s.nitroCount}  时间 ${s.time.toFixed(1)}`;
      if (text !== last) {
        last = text;
        const pre = box.querySelector('pre') ?? box.appendChild(document.createElement('pre'));
        pre.textContent = text;
      }
    },
    onRaceEvent(): void {},
    resize(): void {},
    dispose(): void {
      box.remove();
      style.remove();
    },
  };
}
