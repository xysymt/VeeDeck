import { contextBridge, ipcRenderer } from 'electron';

interface StreamEvent {
  phase: 'start' | 'delta' | 'done' | 'error';
  content?: string;
  reasoning?: string;
}

contextBridge.exposeInMainWorld('pwAsk', {
  onImage: (cb: (dataUrl: string, convId: string | null) => void) => {
    ipcRenderer.on('ask:image', (_e, dataUrl: string, convId: string | null) => cb(dataUrl, convId));
  },
  onBrowse: (cb: (convId: string | null) => void) => {
    ipcRenderer.on('ask:browse', (_e, convId: string | null) => cb(convId));
  },
  onStatus: (cb: (text: string) => void) => {
    ipcRenderer.on('ask:status', (_e, text: string) => cb(text));
  },
  onThink: (cb: (text: string) => void) => {
    ipcRenderer.on('ask:think', (_e, text: string) => cb(text));
  },
  /** 流式输出: phase=start|delta|done|error; delta 时 content/reasoning 是本次增量片段 */
  onStream: (cb: (ev: StreamEvent) => void) => {
    ipcRenderer.on('ask:stream', (_e, ev: StreamEvent) => cb(ev));
  },
  /** 历史会话列表/标题有更新(自动标题等): 渲染层刷新历史列表 */
  onConvsUpdated: (cb: () => void) => {
    ipcRenderer.on('convs:updated', () => cb());
  },
  /** 主题变化（主进程广播 theme:changed）: { mode, accent, dark } */
  onTheme: (cb: (t: { mode: string; accent: string; dark: boolean }) => void) => {
    ipcRenderer.on('theme:changed', (_e, t) => cb(t));
  },
  analyze: (convId: string | null, question: string, images?: string[]) =>
    ipcRenderer.invoke('ask:analyze', convId, question, images),
  /** 重新生成该会话最后一轮回答(不新增 turn) */
  retry: (convId: string | null) => ipcRenderer.invoke('ask:retry', convId),
  cancel: () => ipcRenderer.invoke('ask:cancel'),
  hasKey: () => ipcRenderer.invoke('ask:hasKey'),
  /** 历史列表; 传 query 按标题/问答文本过滤, 不传返回全部 */
  listConvs: (query?: string) => ipcRenderer.invoke('convs:list', query),
  renameConv: (id: string, title: string) => ipcRenderer.invoke('convs:rename', id, title),
  getConv: (id: string) => ipcRenderer.invoke('convs:get', id),
  removeConv: (id: string) => ipcRenderer.invoke('convs:remove', id),
  openConv: (id: string) => ipcRenderer.invoke('convs:open', id),
  newConv: () => ipcRenderer.invoke('convs:create'),
  clearConvs: () => ipcRenderer.invoke('convs:clear'),
  /** 读取完整设置(含模型/BaseUrl/Key; 助手窗口内的「模型设置」面板用) */
  getSettings: () => ipcRenderer.invoke('settings:get'),
  /** { version, trigger }：版本号 + 当前实际生效快捷键的展示串 */
  meta: () => ipcRenderer.invoke('app:meta'),
  /** 保存设置: 传完整 Settings 对象(由 getSettings 取回后改需改字段), 返回归一化后的 Settings */
  saveSettings: (s: unknown) => ipcRenderer.invoke('settings:save', s),
  /** 测试模型连通性: cfg = { baseUrl, model, apiKey } -> { ok, msg } */
  testKey: (cfg: { baseUrl: string; model: string; apiKey: string }) => ipcRenderer.invoke('settings:test', cfg),
});
