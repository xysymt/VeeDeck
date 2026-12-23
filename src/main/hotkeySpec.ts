/**
 * 快捷键配置串 → uiohook 键码 / 修饰键的解析与匹配（从 index.ts 拆出；纯函数，键码表由调用方传入）。
 * 语法解析统一走 trigger.ts 的 canonicalTrigger；这里只负责映射成 uiohook 键码 / Windows VK。
 */
import { canonicalTrigger } from './trigger';

export interface TriggerSpec {
  kind: 'key' | 'mouse'; // 键盘触发 或 鼠标侧键(Mouse4/5)
  name?: string; // 键盘: 规范键名(trigger.ts 用, 如 V / F8); 鼠标: Mouse4 / Mouse5
  code: number; // 键盘: uiohook keycode; 鼠标: 按钮号(4/5)
  alt: boolean;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  vk?: number; // Windows VK 码(吞键钩子用)
  swallow?: boolean; // 是否允许吞掉(带修饰键 / F1~F24)
}

/** 独立发信号热键（quickKeys 解析后） */
export interface QuickSpec extends TriggerSpec {
  ping: string;
  /** keydown 按住不连发: 首次置 true 才触发, keyup 复位 */
  held: boolean;
}

const KEY_VK: Record<string, number> = {
  Space: 0x20, Enter: 0x0d, Escape: 0x1b, Tab: 0x09, Backspace: 0x08, Delete: 0x2e, Insert: 0x2d,
  Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22,
  ArrowUp: 0x26, ArrowDown: 0x28, ArrowLeft: 0x25, ArrowRight: 0x27,
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe, Slash: 0xbf,
  Backquote: 0xc0, BracketLeft: 0xdb, Backslash: 0xdc, BracketRight: 0xdd, Quote: 0xde,
};

export function vkForName(name: string): number | undefined {
  if (/^[A-Z]$/.test(name)) return name.charCodeAt(0);
  if (/^[0-9]$/.test(name)) return 0x30 + Number(name);
  const fm = /^F([1-9]|1[0-9]|2[0-4])$/.exec(name);
  if (fm) return 0x70 + (Number(fm[1]) - 1);
  return KEY_VK[name];
}

/**
 * 把 'Alt+V' 这样的字符串解析成 uiohook 键码 + 修饰键。
 * keys = uiohook 的 UiohookKey 键码表（启动加载 uiohook 后传入）；未就绪返回 null。
 */
export function parseTrigger(keys: Record<string, number> | null | undefined, str: string): TriggerSpec | null {
  if (!keys || !str) return null;
  const c = canonicalTrigger(str);
  if (!c) return null;
  if (c.kind === 'mouse') {
    return { kind: 'mouse', name: c.name, code: c.button || 4, ...c.mods, swallow: false };
  }
  const code = keys[c.name];
  if (typeof code !== 'number') return null;
  const hasMod = c.mods.alt || c.mods.ctrl || c.mods.shift || c.mods.meta;
  const isFnKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(c.name);
  return { kind: 'key', name: c.name, code, ...c.mods, vk: vkForName(c.name), swallow: hasMod || isFnKey };
}

/** 修饰键是否完全匹配（触发键 / 独立热键 / 重发键 / 暂停键共用） */
export function modsMatch(ev: any, spec: Pick<TriggerSpec, 'alt' | 'ctrl' | 'shift' | 'meta'>): boolean {
  return (
    Boolean(ev?.altKey) === spec.alt &&
    Boolean(ev?.ctrlKey) === spec.ctrl &&
    Boolean(ev?.shiftKey) === spec.shift &&
    Boolean(ev?.metaKey) === spec.meta
  );
}
