import { contextBridge, ipcRenderer } from 'electron';

// 覆盖层只接收主进程发来的消息 (wheel:open/move/close/page/submenu, ping:spawn, overlay:settings,
// toast:show, zoom:frame/close, emote:spawn)
contextBridge.exposeInMainWorld('pw', {
  on: (channel: string, cb: (payload: any) => void) => {
    const allowed = [
      'overlay:settings',
      'wheel:open',
      'wheel:move',
      'wheel:close',
      'wheel:page',
      'wheel:submenu',
      'ping:spawn',
      'toast:show',
      'zoom:frame',
      'zoom:close',
      'emote:spawn',
    ];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, payload) => cb(payload));
  },
});
