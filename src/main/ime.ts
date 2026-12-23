/**
 * 临时开关前台窗口的输入法（IME）。
 *
 * 目的: 按住 V 呼出转盘时，若中文输入法开着，按住 V 会弹拼音候选/下划线；
 * 打开转盘期间关掉，松手恢复。聊天框等输入场景主流程已跳过，不会调用这里。
 *
 * 实现: ImmGetDefaultIMEWnd(前台窗口) 拿到该窗口的 IME 窗口，再用
 * SendMessage(WM_IME_CONTROL, IMC_SETOPENSTATUS) 开关。跨进程可用。
 */
let api: any = null;

function getApi(): any {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const imm32 = koffi.load('imm32.dll');
  api = {
    GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
    SendMessageW: user32.func('intptr_t __stdcall SendMessageW(void* hWnd, uint32 msg, uintptr_t wParam, intptr_t lParam)'),
    ImmGetDefaultIMEWnd: imm32.func('void* __stdcall ImmGetDefaultIMEWnd(void* hWnd)'),
  };
  return api;
}

const WM_IME_CONTROL = 0x0283;
const IMC_GETOPENSTATUS = 0x0005;
const IMC_SETOPENSTATUS = 0x0006;

function imeWnd(): any {
  try {
    const a = getApi();
    const hwnd = a.GetForegroundWindow();
    if (!hwnd || Number(hwnd) === 0) return null;
    const w = a.ImmGetDefaultIMEWnd(hwnd);
    return w && Number(w) !== 0 ? w : null;
  } catch {
    return null;
  }
}

/** 取当前前台窗口的 IME 窗口句柄（用于"同一个窗口"开关输入法） */
export function imeWindow(): any {
  return imeWnd();
}

/** 当前前台窗口的输入法是否开启；不支持/无 IME 返回 null */
export function imeGetOpenStatus(w?: any): boolean | null {
  const target = w ?? imeWnd();
  if (!target) return null;
  try {
    const r = Number(getApi().SendMessageW(target, WM_IME_CONTROL, IMC_GETOPENSTATUS, 0));
    return r !== 0;
  } catch {
    return null;
  }
}

/** 开关指定（默认前台）窗口的输入法 */
export function imeSetOpenStatus(open: boolean, w?: any): void {
  const target = w ?? imeWnd();
  if (!target) return;
  try {
    getApi().SendMessageW(target, WM_IME_CONTROL, IMC_SETOPENSTATUS, open ? 1 : 0);
  } catch {
    /* ignore */
  }
}
