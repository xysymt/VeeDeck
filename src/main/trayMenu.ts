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
  const items: TrayTemplateItem[] = [
    { label: '截图助手（历史对话）…', click: () => s.actions.openAsk() },
    { label: '设置…', click: () => s.actions.openSettings() },
    {
      label: s.enabled ? '暂停（Ctrl+Alt+P）' : '恢复（Ctrl+Alt+P）',
      click: () => s.actions.togglePause(),
    },
  ];

  // 定时区：有活跃定时提醒 / 计时器时列出「剩余 mm:ss」+ 立即查看 / 取消
  const timers = s.timers ?? [];
  if (timers.length) {
    items.push({ type: 'separator' });
    for (const t of timers) {
      items.push({
        label: `${t.label} 剩余 ${t.remaining}`,
        submenu: [
          { label: '立即查看', click: () => s.actions.viewTimer?.(t.id) },
          { label: '取消', click: () => s.actions.cancelTimer?.(t.id) },
        ],
      });
    }
  }

  items.push({ type: 'separator' }, { label: `VeeDeck v${s.version}`, enabled: false }, { label: '退出', click: () => s.actions.quit() });
  return items;
}
