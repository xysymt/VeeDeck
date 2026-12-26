import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('pwSettings', {
  /** { version, trigger }：版本号 + 当前实际生效快捷键的展示串 */
  meta: () => ipcRenderer.invoke('app:meta'),
  get: () => ipcRenderer.invoke('settings:get'),
  save: (s: unknown) => ipcRenderer.invoke('settings:save', s),
  test: (key: string) => ipcRenderer.invoke('settings:test', key),
  reset: () => ipcRenderer.invoke('settings:reset'),
  openAsk: () => ipcRenderer.invoke('ask:open'),
  convsInfo: () => ipcRenderer.invoke('convs:info'),
  convsClear: () => ipcRenderer.invoke('convs:clear'),
  browseAsk: () => ipcRenderer.invoke('ask:browse'),
  /** 自定义信号列表（userData/custom-pings.json） */
  listCustomPings: () => ipcRenderer.invoke('pings:list'),
  /** 保存自定义信号，返回 { custom, settings }（失效引用已由主进程清理） */
  saveCustomPings: (list: unknown) => ipcRenderer.invoke('pings:save', list),
  /** 表情列表（userData/emotes.json） */
  listEmotes: () => ipcRenderer.invoke('emotes:list'),
  /** 保存表情，返回归一化后的 { emotes } */
  saveEmotes: (list: unknown) => ipcRenderer.invoke('emotes:save', list),
  /** 主题变化（主进程广播 theme:changed）: { mode, accent, dark } */
  onTheme: (cb: (t: { mode: string; accent: string; dark: boolean }) => void) => {
    ipcRenderer.on('theme:changed', (_e, t) => cb(t));
  },
  /** 检查更新：查 GitHub Releases 最新版，返回当前版本 / 最新版本 / 是否有新版 */
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  /** 用系统浏览器打开 GitHub 页面（主进程只放行 https://github.com/） */
  openExternal: (url: string) => ipcRenderer.invoke('app:openExternal', url),
  /** 导出设置（config + 自定义信号 + 表情）：弹保存对话框，返回 { ok, path?, canceled?, error? } */
  exportSettings: () => ipcRenderer.invoke('settings:export'),
  /** 导入设置：弹文件选择框，整份覆盖，返回 { ok, settings?, customPings?, emotes?, canceled?, error? } */
  importSettings: () => ipcRenderer.invoke('settings:import'),
  /** 设置写入 config.json 失败时的通知（错误码/信息） */
  onSaveFailed: (cb: (msg: string) => void) => {
    ipcRenderer.on('settings:saveFailed', (_e, msg: unknown) => cb(String(msg || '')));
  },
});
