/**
 * 唤出快捷键的解析与展示文案（不依赖 electron / uiohook，纯函数，可被单测直接转译运行）。
 *
 * 托盘菜单、工具提示、启动日志、app:meta、runAgent 的 promptPhrase 全部从这里取字符串，
 * 渲染层和各处日志不要再自己拼键名。
 */

export type Mods = { alt: boolean; ctrl: boolean; shift: boolean; meta: boolean };

export interface CanonicalTrigger {
  kind: 'key' | 'mouse';
  /** 键盘：规范键名（V / F8 / Space / ArrowUp …）；鼠标：Mouse4 / Mouse5 */
  name: string;
  /** 鼠标侧键号 4 / 5 */
  button?: number;
  mods: Mods;
}

export interface TriggerMeta {
  kind: 'key' | 'mouse';
  /** 规范配置串：Alt+V / V / F8 / Ctrl+Shift+K / Mouse4 */
  effectiveKey: string;
  /** 人读键名：Alt+V / F8 / 鼠标侧键 4 */
  holdLabel: string;
  hasMods: boolean;
  /** 输入场景（浏览器 / 聊天框）里也能用，且不抢普通打字 */
  inputSafe: boolean;
  /** 原始配置无效、已回退 Alt+V */
  fallback: boolean;
  /** 按住 V 或 Alt+V */
  holdPhrase: string;
  /** 按住 V 或 Alt+V 呼出转盘 */
  menuLine: string;
  /** 按住 V 或 Alt+V 截图（设置页 / ask 占位） */
  shotPhrase: string;
  /** 按 V 或 Alt+V 截图（给模型的提示词） */
  promptPhrase: string;
  /** VeeDeck —— 按住 V 或 Alt+V 呼出信号转盘 */
  tooltip: string;
  /** VeeDeck —— 已暂停（Ctrl+Alt+P 恢复） */
  pausedTooltip: string;
  /** 设置页输入场景补充说明；不适用时为空串 */
  inputHint: string;
}

const KEY_ALIAS: Record<string, string> = {
  space: 'Space', enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab',
  backspace: 'Backspace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  pageup: 'PageUp', pagedown: 'PageDown',
  ';': 'Semicolon', '=': 'Equal', ',': 'Comma', '-': 'Minus', '.': 'Period', '/': 'Slash',
  '`': 'Backquote', '[': 'BracketLeft', '\\': 'Backslash', ']': 'BracketRight', "'": 'Quote',
};

const NAMED_KEYS = new Set([
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End',
  'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Semicolon', 'Equal', 'Comma', 'Minus', 'Period', 'Slash',
  'Backquote', 'BracketLeft', 'Backslash', 'BracketRight', 'Quote',
]);

function isFnName(name: string): boolean {
  return /^F([1-9]|1[0-9]|2[0-4])$/.test(name);
}

function isKnownKey(name: string): boolean {
  return /^[A-Z]$/.test(name) || /^[0-9]$/.test(name) || isFnName(name) || NAMED_KEYS.has(name);
}

/**
 * 把配置串解析成规范结构；无效返回 null。
 * 规则与设置页录制输出一致：A-Z / 0-9 / F1-F24 / 命名键 / Mouse4|5 + 修饰键。
 * 单键（无修饰、非 V、非 F1-F24）在触发逻辑里永远走不到（swallow=false 且 isPlainV=false），
 * 这里判为无效让上层回退 Alt+V，避免“配了 K 却什么都不发生”。
 */
export function canonicalTrigger(raw: string | null | undefined): CanonicalTrigger | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const parts = s.split('+').map((t) => t.trim()).filter(Boolean);
  if (!parts.length) return null;
  const mods: Mods = { alt: false, ctrl: false, shift: false, meta: false };
  let token = '';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'alt' || l === 'option') mods.alt = true;
    else if (l === 'ctrl' || l === 'control') mods.ctrl = true;
    else if (l === 'shift') mods.shift = true;
    else if (l === 'meta' || l === 'win' || l === 'super' || l === 'cmd') mods.meta = true;
    else token = p;
  }
  if (!token) return null;
  const mouse = /^mouse([45])$/i.exec(token);
  if (mouse) return { kind: 'mouse', name: 'Mouse' + mouse[1], button: Number(mouse[1]), mods };
  let name: string;
  if (/^[a-zA-Z]$/.test(token)) name = token.toUpperCase();
  else if (/^[0-9]$/.test(token)) name = token;
  else if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(token)) name = token.toUpperCase();
  else name = KEY_ALIAS[token.toLowerCase()] || token;
  if (!isKnownKey(name)) return null;
  const hasMod = mods.alt || mods.ctrl || mods.shift || mods.meta;
  if (!hasMod && !isFnName(name) && name !== 'V') return null;
  return { kind: 'key', name, mods };
}

const FALLBACK: CanonicalTrigger = {
  kind: 'key',
  name: 'V',
  mods: { alt: true, ctrl: false, shift: false, meta: false },
};

/** 只有 F1~F24 单键能靠吞键钩子在不带修饰键时工作 */
export function canonicalTriggerFromSpec(spec: {
  kind: 'key' | 'mouse';
  code?: number;
  name?: string;
  alt?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  meta?: boolean;
  swallow?: boolean;
}): CanonicalTrigger | null {
  if (spec.kind === 'mouse') {
    if (spec.code !== 4 && spec.code !== 5) return null;
    return {
      kind: 'mouse',
      name: 'Mouse' + spec.code,
      button: spec.code,
      mods: { alt: !!spec.alt, ctrl: !!spec.ctrl, shift: !!spec.shift, meta: !!spec.meta },
    };
  }
  const name = String(spec.name || '');
  if (!isKnownKey(name)) return null;
  return {
    kind: 'key',
    name,
    mods: { alt: !!spec.alt, ctrl: !!spec.ctrl, shift: !!spec.shift, meta: !!spec.meta },
  };
}

function modNames(m: Mods): string[] {
  const out: string[] = [];
  if (m.ctrl) out.push('Ctrl');
  if (m.alt) out.push('Alt');
  if (m.shift) out.push('Shift');
  if (m.meta) out.push('Win');
  return out;
}

function buildMeta(c: CanonicalTrigger, fallback: boolean, lang: 'zh' | 'en' = 'zh'): TriggerMeta {
  const en = lang === 'en';
  const mods = modNames(c.mods);
  const hasMods = mods.length > 0;
  let effectiveKey: string;
  let holdLabel: string;
  if (c.kind === 'mouse') {
    const side = en ? 'Mouse ' + c.button : '鼠标侧键 ' + c.button;
    effectiveKey = [...mods, 'Mouse' + c.button].join('+');
    holdLabel = hasMods ? mods.join('+') + '+' + side : side;
  } else {
    effectiveKey = [...mods, c.name].join('+');
    holdLabel = [...mods, c.name].join('+');
  }

  // 键盘触发时普通 V 始终有效（onKeyDown 的 isPlainV 不看 triggerKey）：除本身是 V 外都要把 V 写进去
  let holdPhrase: string;
  if (en) {
    holdPhrase = effectiveKey === 'V' ? 'Hold V' : `Hold V or ${holdLabel}`;
  } else if (c.kind === 'mouse') holdPhrase = hasMods ? `按住 ${holdLabel}` : `按住${holdLabel}`;
  else if (effectiveKey === 'V') holdPhrase = '按住 V';
  else holdPhrase = `按住 V 或 ${holdLabel}`;

  const promptPhrase = en
    ? (holdPhrase.startsWith('Hold') ? 'Press' + holdPhrase.slice(4) : holdPhrase) + ' to take a screenshot'
    : (holdPhrase.startsWith('按住') ? '按' + holdPhrase.slice(2) : holdPhrase) + ' 截图';
  const shotPhrase = en ? holdPhrase + ' to take a screenshot' : holdPhrase + ' 截图';
  const menuLine = en ? `${holdPhrase} to open the wheel` : `${holdPhrase} 呼出转盘`;
  const tooltip = en ? `VeeDeck — ${holdPhrase} to open the ping wheel` : `VeeDeck —— ${holdPhrase} 呼出信号转盘`;
  const pausedTooltip = en ? 'VeeDeck — paused (Ctrl+Alt+P to resume)' : 'VeeDeck —— 已暂停（Ctrl+Alt+P 恢复）';

  const inputSafe = c.kind === 'mouse' ? true : hasMods || isFnName(c.name);
  let inputHint = '';
  if (inputSafe) {
    if (en) {
      inputHint = hasMods
        ? 'Also works in browsers / chat inputs (plain V still types normally)'
        : 'Also works in browsers / chat inputs';
    } else {
      inputHint = hasMods
        ? '在浏览器 / 聊天等输入场景里同样可用（普通 V 仍可正常打字）'
        : '在浏览器 / 聊天等输入场景里同样可用';
    }
  }

  return {
    kind: c.kind,
    effectiveKey,
    holdLabel,
    hasMods,
    inputSafe,
    fallback,
    holdPhrase,
    menuLine,
    shotPhrase,
    promptPhrase,
    tooltip,
    pausedTooltip,
    inputHint,
  };
}

/** 配置串 -> 展示串；无效 / 空串回退到默认 Alt+V（fallback=true） */
export function formatTrigger(raw: string | null | undefined, lang: 'zh' | 'en' = 'zh'): TriggerMeta {
  const c = canonicalTrigger(raw);
  return buildMeta(c || FALLBACK, !c, lang);
}

/** 已解析的 CanonicalTrigger -> 展示串（上层 parse 失败时传 null 走回退） */
export function formatCanonical(c: CanonicalTrigger | null | undefined, lang: 'zh' | 'en' = 'zh'): TriggerMeta {
  return c ? buildMeta(c, false, lang) : buildMeta(FALLBACK, true, lang);
}

