import type { TriggerMeta } from './trigger';

// ------------------------------------------------------------------ 托盘
export interface TrayActions {
  openAsk: () => void;
  openSettings: () => void;
  togglePause: () => void;
  quit: () => void;
  /** 定时「立即查看」 */
  viewTimer?: (id: string) => void;
  /** 定时「取消」 */
  cancelTimer?: (id: string) => void;
  /** 打开发现的新版本 Release 页面 */
  openUpdate?: () => void;
}

export interface TrayTimerItem {
  id: string;
  kind: 'ward' | 'timer';
  /** 定时提醒 / 计时器 */
  label: string;
  /** 剩余 mm:ss */
  remaining: string;
}

export interface TrayState {
  version: string;
  enabled: boolean;
  trigger: TriggerMeta;
  actions: TrayActions;
  /** 活跃的定时提醒 / 计时器（无则不显示定时区） */
  timers?: TrayTimerItem[];
  /** 发现的新版本（有则菜单顶部多一项） */
  update?: { latest: string; url: string } | null;
  /** 界面语言（zh / en，缺省 zh） */
  lang?: 'zh' | 'en';
}

export interface TrayTemplateItem {
  label?: string;
  type?: 'separator';
  enabled?: boolean;
  click?: () => void;
  submenu?: TrayTemplateItem[];
}

export function trayTooltip(trigger: TriggerMeta, enabled: boolean, timers?: TrayTimerItem[]): string {
  const base = enabled ? trigger.tooltip : trigger.pausedTooltip;
  const nearest = timers && timers.length ? timers[0] : null;
  return nearest ? `${base}\n${nearest.label} 剩余 ${nearest.remaining}` : base;
}

/** 托盘右键菜单模板（纯数据，Electron Menu.buildFromTemplate 可直接吃） */
export function buildTrayTemplate(s: TrayState): TrayTemplateItem[] {
  const en = s.lang === 'en';
  const items: TrayTemplateItem[] = [];

  if (s.update) {
    items.push({
      label: en ? `New version v${s.update.latest} — click to view` : `发现新版本 v${s.update.latest}（点击查看）`,
      click: () => s.actions.openUpdate?.(),
    });
    items.push({ type: 'separator' });
  }

  items.push(
    { label: en ? 'Screenshot assistant (history)…' : '截图助手（历史对话）…', click: () => s.actions.openAsk() },
    { label: en ? 'Settings…' : '设置…', click: () => s.actions.openSettings() },
    {
      label: s.enabled ? (en ? 'Pause (Ctrl+Alt+P)' : '暂停（Ctrl+Alt+P）') : en ? 'Resume (Ctrl+Alt+P)' : '恢复（Ctrl+Alt+P）',
      click: () => s.actions.togglePause(),
    },
  );

  // 定时区：有活跃定时提醒 / 计时器时列出「剩余 mm:ss」+ 立即查看 / 取消
  const timers = s.timers ?? [];
  if (timers.length) {
    items.push({ type: 'separator' });
    for (const t of timers) {
      items.push({
        label: `${t.label} 剩余 ${t.remaining}`,
        submenu: [
          { label: en ? 'View now' : '立即查看', click: () => s.actions.viewTimer?.(t.id) },
          { label: en ? 'Cancel' : '取消', click: () => s.actions.cancelTimer?.(t.id) },
        ],
      });
    }
  }

  items.push(
    { type: 'separator' },
    { label: `VeeDeck v${s.version}`, enabled: false },
    { label: en ? 'Quit' : '退出', click: () => s.actions.quit() },
  );
  return items;
}
