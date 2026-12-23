/**
 * 低级键盘钩子(WH_KEYBOARD_LL)：只吞掉"唤出转盘的快捷键"那一下，
 * 其它所有按键原样放行。没有它时，Alt+V 这类触发键会透传到前台应用
 * （Alt 弹菜单、V 可能被当成输入），体验很差。
 *
 * 只处理带修饰键的组合（或 F1~F24 这类功能键）；单字符键(如 V)永不吞，
 * 否则会破坏正常打字。
 */
export interface SwallowSpec {
  vk: number;
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  /** 是否允许吞掉(带修饰键或功能键) */
  swallow: boolean;
}

let installed = false;
export let lastHookError = '';
let hook: any = null;
let cbPtr: any = null;
let getSpec: (() => SwallowSpec | null) | null = null;
let isEnabled: (() => boolean) | null = null;
let fire: (() => void) | null = null;

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x0100;
const WM_SYSKEYDOWN = 0x0104;
const VK_SHIFT = 0x10;
const VK_CONTROL = 0x11;
const VK_MENU = 0x12;
const VK_LWIN = 0x5b;
const VK_RWIN = 0x5c;

export function isSwallowHookInstalled(): boolean {
  return installed;
}

/** 安装(幂等)。失败返回 false，调用方应回退到"不吞键"的监听模式 */
export function installSwallowHook(opts: {
  spec: () => SwallowSpec | null;
  enabled: () => boolean;
  onTrigger: () => void;
}): boolean {
  getSpec = opts.spec;
  isEnabled = opts.enabled;
  fire = opts.onTrigger;
  if (installed) return true;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const KBD = koffi.struct('KBDLLHOOKSTRUCT', {
      vkCode: 'uint32',
      scanCode: 'uint32',
      flags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t',
    });
    const SetWindowsHookExW = user32.func('void* __stdcall SetWindowsHookExW(int idHook, void* lpfn, void* hmod, uint32 dwThreadId)');
    const CallNextHookEx = user32.func('intptr_t __stdcall CallNextHookEx(void* hhk, int nCode, uintptr_t wParam, void* lParam)');
    const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)');

    const down = (vk: number): boolean => (GetAsyncKeyState(vk) & 0x8000) !== 0;

    const proc = (nCode: number, wParam: number, lParam: any): number => {
      try {
        if (nCode < 0) return CallNextHookEx(hook, nCode, wParam, lParam);
        if (wParam !== WM_KEYDOWN && wParam !== WM_SYSKEYDOWN) {
          return CallNextHookEx(hook, nCode, wParam, lParam);
        }
        const spec = getSpec ? getSpec() : null;
        if (!spec || !spec.swallow) return CallNextHookEx(hook, nCode, wParam, lParam);
        const info = koffi.decode(lParam, KBD);
        if (Number(info.vkCode) !== spec.vk) return CallNextHookEx(hook, nCode, wParam, lParam);
        if (down(VK_MENU) !== spec.alt) return CallNextHookEx(hook, nCode, wParam, lParam);
        if (down(VK_CONTROL) !== spec.ctrl) return CallNextHookEx(hook, nCode, wParam, lParam);
        if (down(VK_SHIFT) !== spec.shift) return CallNextHookEx(hook, nCode, wParam, lParam);
        const metaDown = down(VK_LWIN) || down(VK_RWIN);
        if (metaDown !== spec.meta) return CallNextHookEx(hook, nCode, wParam, lParam);
        if (isEnabled && !isEnabled()) return CallNextHookEx(hook, nCode, wParam, lParam);
        // 命中触发组合：吞掉，并异步通知主流程开轮盘(回调里不做重活)
        setImmediate(() => {
          try {
            fire?.();
          } catch {
            /* ignore */
          }
        });
        return 1; // 吞掉，前台应用收不到
      } catch {
        return CallNextHookEx(hook, nCode, wParam, lParam);
      }
    };

    const HOOKPROC = koffi.proto('intptr_t __stdcall HookProc(int nCode, uintptr_t wParam, void *lParam)');
    cbPtr = koffi.register(proc, koffi.pointer(HOOKPROC));
    hook = SetWindowsHookExW(WH_KEYBOARD_LL, cbPtr, null, 0);
    if (!hook || Number(hook) === 0) {
      lastHookError = 'SetWindowsHookExW returned 0';
      koffi.unregister(cbPtr);
      cbPtr = null;
      return false;
    }
    installed = true;
    return true;
  } catch (e: any) {
    lastHookError = String(e?.stack || e?.message || e);
    installed = false;
    hook = null;
    if (cbPtr) {
      try {
        require('koffi').unregister(cbPtr);
      } catch {
        /* ignore */
      }
      cbPtr = null;
    }
    return false;
  }
}

export function uninstallSwallowHook(): void {
  if (!installed) return;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const UnhookWindowsHookEx = user32.func('int __stdcall UnhookWindowsHookEx(void* hhk)');
    if (hook) UnhookWindowsHookEx(hook);
    if (cbPtr) koffi.unregister(cbPtr);
  } catch {
    /* ignore */
  }
  installed = false;
  hook = null;
  cbPtr = null;
}
