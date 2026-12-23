/**
 * 窗口主题同步：nativeTheme(themedSource) + 窗口背景色 + Windows 原生标题栏（浅色/深色）。
 *
 * 说明：
 * - 渲染层主题由各页面自己按 theme:changed / app:meta.theme 切换；这里只管 main 侧：
 *   1) nativeTheme.themeSource = settings.themeMode（light/dark/system）
 *   2) 设置窗 / 截图助手窗的 backgroundColor（浅 #ffffff / 深 #0f1115）
 *   3) 原生标题栏：Electron 的 themeSource 在新建窗口时一般能决定 DWM 深浅，但运行中切换
 *      （或在系统深色下用 light）并不总是刷新，所以再用 koffi 调 dwmapi!DwmSetWindowAttribute
 *      强制：DWMWA_USE_IMMERSIVE_DARK_MODE(20，老 Win10 回退 19) + Win11 的 CAPTION_COLOR(35)/TEXT_COLOR(36)。
 * - 覆盖层是透明 HUD（不跟随浅色主题），不要传进来。
 */
import { BrowserWindow, nativeTheme, webContents } from 'electron';
import type { AccentColor, ThemeMode } from './settings';

export interface ThemeState {
  mode: ThemeMode;
  accent: AccentColor;
  /** 实际生效的明暗（system 时取 nativeTheme.shouldUseDarkColors） */
  dark: boolean;
}

export const LIGHT_BG = '#ffffff';
export const DARK_BG = '#0f1115';
/** 标题栏文字色（Win11 — 标题栏底色跟随窗口背景时用） */
export const LIGHT_TITLE_TEXT = '#111827';
export const DARK_TITLE_TEXT = '#e6e8ec';

export function windowBg(dark: boolean): string {
  return dark ? DARK_BG : LIGHT_BG;
}

let current: ThemeState = { mode: 'light', accent: 'blue', dark: false };
let windowProvider: () => Array<BrowserWindow | null | undefined> = () => [];
let nativeUpdatedBound = false;

/** 注册「参与主题的窗口」（设置窗 / 助手窗）；覆盖层不要放进来 */
export function setThemeWindowProvider(fn: () => Array<BrowserWindow | null | undefined>): void {
  windowProvider = fn;
}

/** 由 mode 解析实际明暗（system 用系统当前是否深色） */
export function resolveDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  try {
    return Boolean(nativeTheme.shouldUseDarkColors);
  } catch {
    return false;
  }
}

export function themeState(): ThemeState {
  return { ...current };
}

// ---------------------------------------------------------------- DWM 原生标题栏
let dwmApi: any = null; // null = 未加载；{ fail: true } = 加载失败（降级为仅 nativeTheme）
function getDwm(): any {
  if (dwmApi) return dwmApi;
  try {
    const koffi = require('koffi');
    const lib = koffi.load('dwmapi.dll');
    dwmApi = {
      // hwnd 用 uintptr_t 传 BigInt（x64 指针）；已验证无效 hwnd 会返回 E_HANDLE(0x80070006) 而不是崩
      DwmSetWindowAttribute: lib.func('long __stdcall DwmSetWindowAttribute(uintptr_t hwnd, uint32 attr, void* pv, uint32 cb)'),
    };
  } catch (e) {
    console.error('[windowTheme] koffi/dwmapi 加载失败，标题栏只靠 nativeTheme:', e);
    dwmApi = { fail: true };
  }
  return dwmApi;
}

const DWMWA_USE_IMMERSIVE_DARK_MODE_OLD = 19; // Win10 20H1 之前的编号
const DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
const DWMWA_CAPTION_COLOR = 35; // Win11
const DWMWA_TEXT_COLOR = 36; // Win11

/** '#rrggbb' -> COLORREF 0x00BBGGRR */
function colorRef(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return 0;
  return ((parseInt(m[3], 16) << 16) | (parseInt(m[2], 16) << 8) | parseInt(m[1], 16)) >>> 0;
}

/** hwnd（从 getNativeWindowHandle 的 Buffer 读，x64 为 8 字节小端） */
function hwndOf(win: BrowserWindow): bigint {
  const buf = win.getNativeWindowHandle();
  if (!buf || !buf.length) return BigInt(0);
  if (buf.length >= 8) return buf.readBigUInt64LE(0);
  return BigInt(buf.readUInt32LE(0));
}

/** 用 DWM 强制原生标题栏深浅（浅→浅标题栏，深→深标题栏）；失败静默（nativeTheme 兜底） */
export function applyNativeTitleBar(win: BrowserWindow | null | undefined, dark: boolean): void {
  if (!win || win.isDestroyed()) return;
  const api = getDwm();
  if (!api || api.fail) return;
  try {
    const h = hwndOf(win);
    if (!h) return;
    let v = Buffer.alloc(4);
    v.writeInt32LE(dark ? 1 : 0, 0);
    let hr = api.DwmSetWindowAttribute(h, DWMWA_USE_IMMERSIVE_DARK_MODE, v, 4);
    if (hr !== 0) api.DwmSetWindowAttribute(h, DWMWA_USE_IMMERSIVE_DARK_MODE_OLD, v, 4);
    // Win11: 标题栏底色/文字色与窗口背景一致（旧系统会失败，忽略）
    const cap = Buffer.alloc(4);
    cap.writeUInt32LE(colorRef(windowBg(dark)), 0);
    api.DwmSetWindowAttribute(h, DWMWA_CAPTION_COLOR, cap, 4);
    const txt = Buffer.alloc(4);
    txt.writeUInt32LE(colorRef(dark ? DARK_TITLE_TEXT : LIGHT_TITLE_TEXT), 0);
    api.DwmSetWindowAttribute(h, DWMWA_TEXT_COLOR, txt, 4);
  } catch {
    /* 忽略：不影响窗口正常使用 */
  }
}

/** 对单个窗口应用当前明暗：背景色 + 原生标题栏 */
export function applyWindowTheme(win: BrowserWindow | null | undefined, dark: boolean = current.dark): void {
  if (!win || win.isDestroyed()) return;
  try {
    win.setBackgroundColor(windowBg(dark));
  } catch {
    /* 忽略 */
  }
  applyNativeTitleBar(win, dark);
}

// ---------------------------------------------------------------- 广播
/** 向所有渲染进程（设置页、独立 ask 窗、设置页内嵌 ask webview）广播 theme:changed */
export function broadcastTheme(state: ThemeState = current): number {
  let n = 0;
  for (const wc of webContents.getAllWebContents()) {
    if (!wc || wc.isDestroyed()) continue;
    try {
      wc.send('theme:changed', state);
      n++;
    } catch {
      /* 渲染进程已销毁 */
    }
  }
  return n;
}

function bindNativeUpdated(): void {
  if (nativeUpdatedBound) return;
  nativeUpdatedBound = true;
  try {
    nativeTheme.on('updated', () => {
      if (current.mode !== 'system') return;
      const dark = resolveDark('system');
      if (dark === current.dark) return;
      current = { ...current, dark };
      for (const w of windowProvider()) applyWindowTheme(w, dark);
      broadcastTheme();
    });
  } catch {
    /* 忽略 */
  }
}

/**
 * 应用主题（settings 加载后 / settings:save / settings:reset 时调用）：
 * - nativeTheme.themeSource = mode
 * - 重算 resolved dark
 * - 给已有窗口设背景色 + DWM 标题栏
 * - 绑定 nativeTheme 'updated'（system 模式跟着系统变）
 */
export function applyTheme(mode: ThemeMode, accent: AccentColor): ThemeState {
  try {
    nativeTheme.themeSource = mode;
  } catch {
    /* 忽略 */
  }
  const dark = resolveDark(mode);
  current = { mode, accent, dark };
  bindNativeUpdated();
  for (const w of windowProvider()) applyWindowTheme(w, dark);
  return current;
}
