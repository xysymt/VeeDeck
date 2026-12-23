import { contextBridge, ipcRenderer } from 'electron';

// 框选截图窗口：接收主进程发来的冻结截图；回传框选区域（CSS/DIP 坐标）或取消
contextBridge.exposeInMainWorld('pwSnip', {
  onImage: (cb: (p: { dataUrl: string }) => void) => {
    ipcRenderer.on('snip:image', (_e, payload) => cb(payload));
  },
  done: (rect: { x: number; y: number; w: number; h: number }) => ipcRenderer.send('snip:done', rect),
  cancel: () => ipcRenderer.send('snip:cancel'),
});
