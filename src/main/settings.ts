import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import {
  ALL_PINGS,
  DEFAULT_WHEEL,
  DEFAULT_WHEEL_2,
  LEGACY_DEFAULT_WHEEL_2,
  DEFAULT_CLICK_PING,
  isPingId,
  WHEEL_SLOTS,
  WHEEL_PAGES,
  type PingId,
} from '../shared/pings';
import { actionOfSlot } from '../shared/actions';
import { canonicalTrigger } from './trigger';
import { isKnownPingId } from './pingsRegistry';

/** 独立热键：按一下直接在当前光标发这个信号（不用开轮盘） */
export interface QuickKey {
  ping: PingId;
  key: string;
}

/** 界面语言：简体中文 / English（仅设置窗口与托盘） */
export type Lang = 'zh' | 'en';

/** 主题模式：浅色 / 深色 / 跟随系统（默认 light，保证不再受系统深色影响） */
export type ThemeMode = 'light' | 'dark' | 'system';
/** 主题色（只影响交互强调色，不改明暗） */
export type AccentColor = 'blue' | 'violet' | 'emerald' | 'amber' | 'rose' | 'graphite';

export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];
export const ACCENT_COLORS: readonly AccentColor[] = ['blue', 'violet', 'emerald', 'amber', 'rose', 'graphite'];

export const isThemeMode = (v: unknown): v is ThemeMode => typeof v === 'string' && (THEME_MODES as readonly string[]).includes(v);
export const isAccentColor = (v: unknown): v is AccentColor =>
  typeof v === 'string' && (ACCENT_COLORS as readonly string[]).includes(v);

/** 打开转盘时默认停在哪一页：第 1 页 / 第 2 页 / 上次停留页 */
export type WheelOpenPage = 'first' | 'second' | 'last';
export const WHEEL_OPEN_PAGES: readonly WheelOpenPage[] = ['first', 'second', 'last'];
export const isWheelOpenPage = (v: unknown): v is WheelOpenPage =>
  typeof v === 'string' && (WHEEL_OPEN_PAGES as readonly string[]).includes(v);

export interface Settings {
  /** 多页轮盘：外层 = 页（长度 2），每页 8 槽、页内不重复（两页之间允许重复） */
  wheelPages: PingId[][];
  center: PingId;
  sound: boolean;
  tick: boolean;
  askEnabled: boolean;
  /** 哪些信号会触发自动截屏 + AI 分析 (默认 ['missing']；空数组 = 不自动触发) */
  askSignals: PingId[];
  baseUrl: string;
  model: string;
  apiKey: string;
  pingSizePx: number;
  pingDurationS: number;
  /** 唤出转盘的快捷键, 如 'Alt+V' 'Ctrl+Shift+K' 'F8' 'Mouse4' */
  triggerKey: string;
  /** 信号/滴答音量 0~100 */
  volume: number;
  /** 前台是全屏应用(游戏/播放器)时不弹转盘 */
  pauseFullscreen: boolean;
  /** 开机自启 */
  autoLaunch: boolean;
  /** 吞掉触发键(不把触发组合透传给前台应用) */
  swallowTrigger: boolean;
  /** 独立发信号热键（键盘组合 / 鼠标侧键），最多 12 条 */
  quickKeys: QuickKey[];
  /** 重发上一个信号的快捷键 */
  repeatKey: string;
  /** 在轮盘中心死区松手时：false = 取消不发；true = 发中心信号 */
  deadZoneCenter: boolean;
  /** 是否已看过首次使用引导 */
  onboarded: boolean;
  /** 主题模式：浅色/深色/跟随系统（默认 light） */
  themeMode: ThemeMode;
  /** 主题色（默认 blue） */
  accentColor: AccentColor;
  /** 快捷语（动作 phrase 的子菜单；最多 8 条，每条 1~40 字） */
  quickPhrases: string[];
  /** 轮盘整体尺寸（px，基准 576；300~900） */
  wheelSizePx: number;
  /** 打开转盘时默认页：first 第1页 / second 第2页 / last 上次停留页 */
  wheelOpenPage: WheelOpenPage;
  /** 轮盘布局版本（迁移用：< 2 且第 2 页是旧默认 → 升为工具页；加载后恒为 2） */
  wheelLayoutVersion: number;
  /** 界面语言（zh / en；默认 zh） */
  lang: Lang;
}

export const DEFAULT_REPEAT_KEY = 'Ctrl+Alt+R';
export const MAX_QUICK_KEYS = 12;
export const MAX_QUICK_PHRASES = 8;
export const DEFAULT_QUICK_PHRASES: readonly string[] = [
  'GG', '小心 gank', '打野在哪', '集合打团', '我去做视野', '谢谢',
];
export const DEFAULT_WHEEL_SIZE_PX = 576;
export const WHEEL_SIZE_MIN = 300;
export const WHEEL_SIZE_MAX = 900;
/** 布局版本：2 = 第 2 页默认是工具页（动作槽） */
export const WHEEL_LAYOUT_VERSION = 2;

export const DEFAULT_SETTINGS: Settings = {
  wheelPages: [[...DEFAULT_WHEEL], [...DEFAULT_WHEEL_2]],
  center: DEFAULT_CLICK_PING,
  sound: true,
  tick: true,
  askEnabled: true,
  askSignals: ['missing'],
  // 默认不预置 API 地址、模型与 Key，首次使用在设置界面「模型设置」里选服务商预设（自动带出）或手动填写
  baseUrl: '',
  model: '',
  apiKey: '',
  pingSizePx: 110,
  pingDurationS: 3.2,
  triggerKey: 'Alt+V',
  volume: 100,
  pauseFullscreen: false,
  autoLaunch: false,
  swallowTrigger: true,
  quickKeys: [],
  repeatKey: DEFAULT_REPEAT_KEY,
  deadZoneCenter: false,
  onboarded: false,
  themeMode: 'light',
  accentColor: 'blue',
  quickPhrases: [...DEFAULT_QUICK_PHRASES],
  wheelSizePx: DEFAULT_WHEEL_SIZE_PX,
  wheelOpenPage: 'first',
  wheelLayoutVersion: WHEEL_LAYOUT_VERSION,
  lang: 'zh',
};

/** 打包后在 exe 同级 (便携版用 PORTABLE_EXECUTABLE_DIR); 开发时在项目根 */
export function configPath(): string {
  const portable = process.env.PORTABLE_EXECUTABLE_DIR;
  const base = portable
    ? portable
    : app.isPackaged
      ? path.dirname(app.getPath('exe'))
      : app.getAppPath();
  return path.join(base, 'config.json');
}

/** 归一化「触发 AI 的信号列表」: 数组过滤非法值+去重(空数组合法); 非数组回退默认 ['missing'] */
export function normAskSignals(v: unknown): PingId[] {
  if (!Array.isArray(v)) return [...DEFAULT_SETTINGS.askSignals];
  const out: PingId[] = [];
  for (const x of v) {
    if (isPingId(x) && !out.includes(x)) out.push(x);
  }
  return out;
}

// ---------------------------------------------------------------- 多页轮盘校验
/** 槽位合法值：已知信号（内置/自定义）或动作槽（act:<ActionId>，ActionId 必须在 ACTIONS 里） */
export const isValidWheelSlot = (v: unknown): v is PingId =>
  typeof v === 'string' && (isKnownPingId(v) || actionOfSlot(v) !== null);

/** 单页校验：8 个、都是合法槽位（信号或动作）、页内不重复；不合法返回 null */
function parseWheelPage(v: unknown): PingId[] | null {
  if (!Array.isArray(v) || v.length !== WHEEL_SLOTS) return null;
  const out: PingId[] = [];
  for (const x of v) {
    if (!isValidWheelSlot(x) || out.includes(x)) return null;
    out.push(x);
  }
  return out;
}

/**
 * 归一化轮盘两页：
 * - 有 wheelPages（数组）：逐页校验，不合法该页回退该页默认（页 0 = DEFAULT_WHEEL，页 1 = DEFAULT_WHEEL_2）
 * - 无 wheelPages 但旧配置 wheel 合法（8 个已知 id 不重复）：迁移成 [wheel, DEFAULT_WHEEL_2]
 * - 都没有：两个默认页
 */
export function normWheelPages(v: unknown, legacyWheel?: unknown): PingId[][] {
  const def0 = [...DEFAULT_WHEEL];
  const def1 = [...DEFAULT_WHEEL_2];
  if (Array.isArray(v)) {
    return [parseWheelPage(v[0]) ?? def0, parseWheelPage(v[1]) ?? def1];
  }
  const legacy = parseWheelPage(legacyWheel);
  if (legacy) return [legacy, def1];
  return [def0, def1];
}

const sameSlots = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * 轮盘布局 + 版本迁移：
 * - 旧配置没 wheelLayoutVersion（视为 1）且第 2 页等于旧默认 LEGACY_DEFAULT_WHEEL_2 → 自动升为新默认工具页 DEFAULT_WHEEL_2
 * - 自定义过的第 2 页不动
 * - 返回值 wheelLayoutVersion 恒为 2
 */
export function normWheelLayout(
  pagesRaw: unknown,
  legacyWheel: unknown,
  versionRaw: unknown,
): { wheelPages: PingId[][]; wheelLayoutVersion: number } {
  let pages = normWheelPages(pagesRaw, legacyWheel);
  const rawVer =
    typeof versionRaw === 'number' && Number.isFinite(versionRaw)
      ? Math.floor(versionRaw)
      : Array.isArray(pagesRaw)
        ? 1
        : WHEEL_LAYOUT_VERSION;
  if (rawVer < WHEEL_LAYOUT_VERSION && sameSlots(pages[1] ?? [], LEGACY_DEFAULT_WHEEL_2)) {
    pages = [pages[0], [...DEFAULT_WHEEL_2]];
  }
  return { wheelPages: pages, wheelLayoutVersion: WHEEL_LAYOUT_VERSION };
}

/** 快捷语校验：非数组回默认；每条 trim 后 1~40 字，空丢弃，最多 8 条 */
export function normQuickPhrases(v: unknown): string[] {
  if (!Array.isArray(v)) return [...DEFAULT_QUICK_PHRASES];
  const out: string[] = [];
  for (const item of v) {
    if (out.length >= MAX_QUICK_PHRASES) break;
    if (typeof item !== 'string') continue;
    const t = [...item.trim()].slice(0, 40).join('');
    if (!t) continue;
    out.push(t);
  }
  return out;
}

/** 轮盘尺寸校验：有限数字 → 四舍五入并 clamp 300~900；否则回默认 576 */
export function normWheelSizePx(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_WHEEL_SIZE_PX;
  return Math.max(WHEEL_SIZE_MIN, Math.min(WHEEL_SIZE_MAX, Math.round(n)));
}

// ---------------------------------------------------------------- 独立热键校验
/**
 * 规范化「独立热键 / 重发键」字符串。
 * 规则：canonicalTrigger 必须合法，且不能是「无修饰的普通单键」（无修饰的 V 拒绝；
 * F1~F24 单键、Mouse4/5、带修饰组合都可以）。合法返回规范串（如 'Ctrl+Alt+R' 'F8' 'Mouse4'），否则 null。
 */
export function canonicalQuickKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const c = canonicalTrigger(s);
  if (!c) return null;
  const mods: string[] = [];
  if (c.mods.ctrl) mods.push('Ctrl');
  if (c.mods.alt) mods.push('Alt');
  if (c.mods.shift) mods.push('Shift');
  if (c.mods.meta) mods.push('Win');
  if (c.kind === 'mouse') return [...mods, 'Mouse' + c.button].join('+');
  const isFn = /^F([1-9]|1[0-9]|2[0-4])$/.test(c.name);
  if (!mods.length && !isFn) return null; // 无修饰的普通单键（含 V）不能绑成独立热键
  return [...mods, c.name].join('+');
}

/** quickKeys 校验：取前 12 条；ping 必须已知、key 非空且合法；key 相同的只保留第一条；不合法丢弃 */
export function normQuickKeys(v: unknown): QuickKey[] {
  if (!Array.isArray(v)) return [];
  const out: QuickKey[] = [];
  const seen = new Set<string>();
  for (const item of v.slice(0, MAX_QUICK_KEYS)) {
    if (!item || typeof item !== 'object') continue;
    const ping = (item as any).ping;
    const key = (item as any).key;
    if (typeof ping !== 'string' || !isKnownPingId(ping)) continue;
    const canon = canonicalQuickKey(key);
    if (!canon || seen.has(canon)) continue;
    seen.add(canon);
    out.push({ ping, key: canon });
  }
  return out;
}

/** repeatKey 校验：同独立热键规则，不合法回退 'Ctrl+Alt+R' */
export function normRepeatKey(v: unknown): string {
  return canonicalQuickKey(v) ?? DEFAULT_REPEAT_KEY;
}

/**
 * 清理 settings 中已失效的 ping 引用（自定义信号删除后调用）：
 * - wheelPages 每页里失效 id 换成该页尚未出现的内置 id（优先 generic，再 DEFAULT_WHEEL、ALL_PINGS 顺序）
 * - center 失效 -> 'generic'
 * - askSignals 走 normAskSignals（只接受内置）
 * - quickKeys 去掉 ping 失效的条目
 */
export function cleanupPingRefs(s: Settings): Settings {
  const fillOrder: PingId[] = [];
  for (const id of ['generic', ...DEFAULT_WHEEL, ...ALL_PINGS.map((p) => p.id)]) {
    if (!fillOrder.includes(id)) fillOrder.push(id);
  }
  const repairPage = (page: readonly PingId[] | undefined): PingId[] => {
    const used = new Set<string>();
    // 有效槽位 = 已知信号 或 动作槽（动作不清）
    for (const id of page ?? []) if (isValidWheelSlot(id)) used.add(id);
    const out: PingId[] = [];
    for (const id of page ?? []) {
      if (isValidWheelSlot(id)) {
        out.push(id);
        continue;
      }
      const fill = fillOrder.find((c) => !used.has(c));
      if (fill) {
        out.push(fill);
        used.add(fill);
      }
    }
    while (out.length < WHEEL_SLOTS) {
      const fill = fillOrder.find((c) => !used.has(c));
      if (!fill) break;
      out.push(fill);
      used.add(fill);
    }
    return out.slice(0, WHEEL_SLOTS);
  };
  const pages: PingId[][] = [];
  for (let i = 0; i < WHEEL_PAGES; i++) pages.push(repairPage(s.wheelPages?.[i]));
  return {
    ...s,
    wheelPages: pages,
    center: isKnownPingId(s.center) ? s.center : DEFAULT_CLICK_PING,
    askSignals: normAskSignals(s.askSignals),
    quickKeys: (s.quickKeys ?? []).filter((q) => isKnownPingId(q.ping)),
  };
}

/**
 * 唯一的设置归一化入口：读 config.json（loadSettings）和设置页保存/重置（index 的 settings:save/reset）都走这里，
 * 不要在别处再写一份字段清单。未知/非法字段一律回默认；返回全新对象，不保留调用方多余字段。
 */
export function normalizeSettings(raw: any): Settings {
  const r = raw && typeof raw === 'object' ? raw : {};
  const txt = (v: unknown, d: string): string => (typeof v === 'string' && v.trim() ? v.trim() : d);
  const posNum = (v: unknown, d: number): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
  const layout = normWheelLayout(r.wheelPages, r.wheel, r.wheelLayoutVersion);
  const vol = Number(r.volume);
  return {
    wheelPages: layout.wheelPages,
    wheelLayoutVersion: layout.wheelLayoutVersion,
    center: isKnownPingId(r.center) ? r.center : DEFAULT_SETTINGS.center,
    sound: bool(r.sound, DEFAULT_SETTINGS.sound),
    tick: bool(r.tick, DEFAULT_SETTINGS.tick),
    askEnabled: bool(r.askEnabled, DEFAULT_SETTINGS.askEnabled),
    askSignals: normAskSignals(r.askSignals),
    baseUrl: txt(r.baseUrl, DEFAULT_SETTINGS.baseUrl),
    model: txt(r.model, DEFAULT_SETTINGS.model),
    apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : DEFAULT_SETTINGS.apiKey,
    pingSizePx: posNum(r.pingSizePx, DEFAULT_SETTINGS.pingSizePx),
    pingDurationS: posNum(r.pingDurationS, DEFAULT_SETTINGS.pingDurationS),
    triggerKey: txt(r.triggerKey, DEFAULT_SETTINGS.triggerKey),
    volume: Number.isFinite(vol) ? Math.max(0, Math.min(100, vol)) : DEFAULT_SETTINGS.volume,
    pauseFullscreen: bool(r.pauseFullscreen, DEFAULT_SETTINGS.pauseFullscreen),
    autoLaunch: bool(r.autoLaunch, DEFAULT_SETTINGS.autoLaunch),
    swallowTrigger: bool(r.swallowTrigger, DEFAULT_SETTINGS.swallowTrigger),
    quickKeys: normQuickKeys(r.quickKeys),
    repeatKey: normRepeatKey(r.repeatKey),
    deadZoneCenter: bool(r.deadZoneCenter, DEFAULT_SETTINGS.deadZoneCenter),
    onboarded: bool(r.onboarded, DEFAULT_SETTINGS.onboarded),
    themeMode: isThemeMode(r.themeMode) ? r.themeMode : DEFAULT_SETTINGS.themeMode,
    accentColor: isAccentColor(r.accentColor) ? r.accentColor : DEFAULT_SETTINGS.accentColor,
    quickPhrases: normQuickPhrases(r.quickPhrases),
    wheelSizePx: normWheelSizePx(r.wheelSizePx),
    wheelOpenPage: isWheelOpenPage(r.wheelOpenPage) ? r.wheelOpenPage : DEFAULT_SETTINGS.wheelOpenPage,
    lang: r.lang === 'en' ? 'en' : 'zh',
  };
}

export function loadSettings(): Settings {
  let raw: any = {};
  try {
    raw = JSON.parse(fs.readFileSync(configPath(), 'utf-8'));
  } catch {
    raw = {};
  }
  return normalizeSettings(raw);
}

export interface SaveSettingsResult {
  ok: boolean;
  error?: string;
}

export function saveSettings(s: Settings): SaveSettingsResult {
  try {
    // 不再写出旧字段 wheel
    const { wheel: _legacy, ...clean } = s as Settings & { wheel?: unknown };
    fs.writeFileSync(configPath(), JSON.stringify(clean, null, 2), 'utf-8');
    return { ok: true };
  } catch (e: any) {
    console.error('[settings] 保存失败', e);
    return { ok: false, error: String(e?.code || e?.message || e) };
  }
}
