/**
 * 判断"前台窗口是否全屏"（用于设置「全屏应用时不弹转盘」）。
 * 全屏判定：前台窗口矩形与所在显示器矩形基本一致（±2px），且不是桌面/任务栏等外壳窗口。
 * 纯 Win32（koffi），失败时返回 false（不影响主流程）。
 */
let api: any = null;

function getApi(): any {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const FSRECT = koffi.struct('PwFsRect', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  const FSMONITORINFO = koffi.struct('PwFsMonitorInfo', {
    cbSize: 'uint32',
    rcMonitor: FSRECT,
    rcWork: FSRECT,
    dwFlags: 'uint32',
  });
  api = {
    koffi,
    FSRECT,
    FSMONITORINFO,
    GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
    GetWindowRect: user32.func('int __stdcall GetWindowRect(void* h, void* r)'),
    GetClassNameW: user32.func('int __stdcall GetClassNameW(void* h, void* b, int n)'),
    MonitorFromWindow: user32.func('void* __stdcall MonitorFromWindow(void* h, uint32 flags)'),
    GetMonitorInfoW: user32.func('int __stdcall GetMonitorInfoW(void* m, void* mi)'),
  };
  return api;
}

const SHELL_CLASS = /^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|Windows\.UI\.Core\.CoreWindow)$/;

function probe(): { cls: string; win?: any; mon?: any } | null {
  try {
    const a = getApi();
    const hwnd = a.GetForegroundWindow();
    if (!hwnd || Number(hwnd) === 0) return null;
    const cbuf = Buffer.alloc(512);
    a.GetClassNameW(hwnd, cbuf, 512);
    const cls = cbuf.toString('utf16le').replace(/\u0000[\s\S]*$/, '');
    const wbuf = Buffer.alloc(a.koffi.sizeof(a.FSRECT));
    if (!a.GetWindowRect(hwnd, wbuf)) return { cls };
    const win = a.koffi.decode(wbuf, a.FSRECT);
    const monH = a.MonitorFromWindow(hwnd, 2);
    if (!monH || Number(monH) === 0) return { cls, win };
    const mbuf = Buffer.alloc(a.koffi.sizeof(a.FSMONITORINFO));
    mbuf.writeUInt32LE(a.koffi.sizeof(a.FSMONITORINFO), 0);
    if (!a.GetMonitorInfoW(monH, mbuf)) return { cls, win };
    return { cls, win, mon: a.koffi.decode(mbuf, a.FSMONITORINFO).rcMonitor };
  } catch {
    return null;
  }
}

export function isFullscreenForeground(): boolean {
  const r = probe();
  if (!r || !r.win || !r.mon) return false;
  if (SHELL_CLASS.test(r.cls)) return false;
  const w = r.win;
  const m = r.mon;
  const tol = 2;
  return (
    Math.abs(w.left - m.left) <= tol &&
    Math.abs(w.top - m.top) <= tol &&
    Math.abs(w.right - m.right) <= tol &&
    Math.abs(w.bottom - m.bottom) <= tol
  );
}

/** 前台窗口类名(调试用) */
export function foregroundClass(): string {
  const r = probe();
  return r ? r.cls : '';
}

/** 调试: 类名 + 窗口矩形 + 显示器矩形 + 判定 */
export function fullscreenDebug(): string {
  const r = probe();
  if (!r) return 'no fg';
  const w = r.win ? `${r.win.left},${r.win.top},${r.win.right},${r.win.bottom}` : '?';
  const m = r.mon ? `${r.mon.left},${r.mon.top},${r.mon.right},${r.mon.bottom}` : '?';
  return `cls=${r.cls} win=${w} mon=${m} full=${isFullscreenForeground()}`;
}
