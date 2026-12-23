/** 全站主题：设置页与截图助手共用（overlay HUD 保持深色玻璃，不用本模块） */

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentId = 'blue' | 'violet' | 'emerald' | 'amber' | 'rose' | 'graphite';

export interface ThemeState {
  mode?: string;
  accent?: string;
  dark?: boolean;
}

/** 主题色清单（与 theme.css 的 data-accent 一一对应；swatch 供外观页色板使用） */
export const ACCENTS: Array<{ id: AccentId; label: string; swatch: string }> = [
  { id: 'blue', label: '蓝', swatch: '#2563eb' },
  { id: 'violet', label: '紫', swatch: '#7c3aed' },
  { id: 'emerald', label: '翠绿', swatch: '#059669' },
  { id: 'amber', label: '琥珀', swatch: '#d97706' },
  { id: 'rose', label: '玫红', swatch: '#e11d48' },
  { id: 'graphite', label: '石墨', swatch: '#475569' },
];

/** 非法/缺失值回退 'blue'（兼容旧 settings / 旧 preload） */
export function normalizeAccent(v: unknown): AccentId {
  if (v === 'violet' || v === 'emerald' || v === 'amber' || v === 'rose' || v === 'graphite' || v === 'blue') return v;
  return 'blue';
}

/** 旧 settings / 旧 preload 无 themeMode 时回退 'light' */
export function normalizeMode(v: unknown): ThemeMode {
  if (v === 'light' || v === 'dark' || v === 'system') return v;
  return 'light';
}

/** 按主题模式解析实际明暗（system 跟随系统；主进程广播的 dark 优先于本函数） */
export function resolveDark(mode: unknown, mq?: MediaQueryList | null): boolean {
  const m = normalizeMode(mode);
  if (m === 'dark') return true;
  if (m === 'system') {
    const q = mq || (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);
    return Boolean(q && q.matches);
  }
  return false;
}

/** 主题缓存（localStorage）：首次绘制前同步套用上次主题，避免启动闪白/闪黑 */
const THEME_CACHE_KEY = 'pw.theme';

export function cachedTheme(): { dark: boolean; accent: AccentId } | null {
  try {
    const raw = localStorage.getItem(THEME_CACHE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { dark?: unknown; accent?: unknown };
    return { dark: Boolean(o && o.dark), accent: normalizeAccent(o && o.accent) };
  } catch {
    return null;
  }
}

function cacheTheme(dark: boolean, accent: AccentId): void {
  try {
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ dark, accent }));
  } catch {
    /* 无 localStorage 时忽略 */
  }
}

/** 应用主题：写 html[data-theme] / html[data-accent] 与 color-scheme（不重载页面、不闪烁） */
export function applyTheme(t?: { dark?: boolean; accent?: string } | null): void {
  if (typeof document === 'undefined') return;
  const dark = Boolean(t && t.dark);
  const accent = normalizeAccent(t && t.accent);
  const root = document.documentElement;
  if (root.dataset.theme !== (dark ? 'dark' : 'light')) root.dataset.theme = dark ? 'dark' : 'light';
  if (root.dataset.accent !== accent) root.dataset.accent = accent;
  root.style.colorScheme = dark ? 'dark' : 'light';
  cacheTheme(dark, accent);
}

/** 当前已应用的主题（供外观页判断，缺省 light+blue） */
export function currentTheme(): { dark: boolean; accent: AccentId } {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  return {
    dark: root ? root.dataset.theme === 'dark' : false,
    accent: normalizeAccent(root ? root.dataset.accent : 'blue'),
  };
}
