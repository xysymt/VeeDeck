/**
 * 运行日志与前台窗口判定（自包含，不依赖其它业务模块，避免把 index.ts 当工具库）。
 * - logLine：追加写 veedeck.log（便携版写 PORTABLE_EXECUTABLE_DIR，开发/安装版写 exe 同级）
 * - fgClass / isTypingContext：用 koffi 调 Win32 判断前台窗口是否「文本输入场景」
 *   （uiohook 是监听型不吞键：若在输入场景里也弹转盘，用户就打不出 v）
 */
import fs from 'fs';
import path from 'path';

export function logFile(): string {
  try {
    const dir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
    return path.join(dir, 'veedeck.log');
  } catch {
    return '';
  }
}

export function logLine(...a: any[]): void {
  try {
    fs.appendFileSync(logFile(), `[${new Date().toISOString()}] ` + a.map(String).join(' ') + '\n');
  } catch {
    /* ignore */
  }
}

// ---- 前台窗口是否"文本输入场景"(浏览器/编辑器/聊天等) ----
let _fg: any = null;
function win32fg() {
  if (_fg) return _fg;
  try {
    const koffi = require('koffi');
    const u = koffi.load('user32.dll');
    const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
    const GTI = koffi.struct('GUITHREADINFO', {
      cbSize: 'uint32', flags: 'uint32', hwndActive: 'void*', hwndFocus: 'void*',
      hwndCapture: 'void*', hwndMenuOwner: 'void*', hwndMoveSize: 'void*', hwndCaret: 'void*', rcCaret: RECT,
    });
    _fg = {
      koffi, GTI,
      GetForegroundWindow: u.func('void* __stdcall GetForegroundWindow()'),
      GetClassNameW: u.func('int __stdcall GetClassNameW(void* h, void* b, int n)'),
      GetWindowThreadProcessId: u.func('uint32 __stdcall GetWindowThreadProcessId(void* h, void* pid)'),
      GetGUIThreadInfo: u.func('int __stdcall GetGUIThreadInfo(uint32 tid, void* gi)'),
    };
  } catch (e) {
    logLine('koffi 加载失败, 文本输入检测禁用:', String(e));
    _fg = { fail: true };
  }
  return _fg;
}

function _cls(fg: any, hwnd: any): string {
  if (!hwnd) return '';
  const buf = Buffer.alloc(512);
  fg.GetClassNameW(hwnd, buf, 256);
  return buf.toString('utf16le').replace(/\u0000[\s\S]*$/, '');
}

// Chromium 系(Edge/Chrome/Electron 应用如 VSCode/Hermes) 与原生编辑控件
const TYPING_CLASS = /^(Chrome_WidgetWin_\d+|MozillaWindowClass|Edit|RichEdit\d*|RICHEDIT\d*|Scintilla|TEdit|TAdvEdit|WindowsForms10\.EDIT.*)$/i;

/** 前台窗口类名（输入场景后缀 ' [输入]'；仅日志用） */
export function fgClass(): string {
  const fg = win32fg();
  if (!fg || fg.fail) return '?';
  try {
    return _cls(fg, fg.GetForegroundWindow()) + (isTypingContext() ? ' [输入]' : '');
  } catch {
    return '?';
  }
}

/** 前台是否文本输入场景（有文本光标 / 已知编辑控件类 / 是我们自己的窗口） */
export function isTypingContext(): boolean {
  const fg = win32fg();
  if (!fg || fg.fail) return false;
  try {
    const hwnd = fg.GetForegroundWindow();
    if (!hwnd) return false;
    const pidBuf = Buffer.alloc(4);
    const tid = fg.GetWindowThreadProcessId(hwnd, pidBuf);
    if (pidBuf.readUInt32LE(0) === process.pid) return true; // 我们自己的窗口: 不弹
    const mainCls = _cls(fg, hwnd);
    let caret: any = null;
    let focusCls = '';
    const gi = Buffer.alloc(fg.koffi.sizeof(fg.GTI));
    gi.writeUInt32LE(fg.koffi.sizeof(fg.GTI), 0);
    if (fg.GetGUIThreadInfo(tid, gi)) {
      const info = fg.koffi.decode(gi, fg.GTI);
      caret = info.hwndCaret;
      focusCls = _cls(fg, info.hwndFocus);
    }
    if (caret) return true; // 有文本光标 -> 正在输入
    return TYPING_CLASS.test(mainCls) || TYPING_CLASS.test(focusCls);
  } catch {
    return false;
  }
}
